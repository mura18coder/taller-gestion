import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import {
  buildAdminTelegramAlert,
  buildTelegramMessage,
  sendTelegramWithDedupe,
  type TelegramEventType,
} from "@/lib/telegram";
import {
  isGoogleCalendarConfigured,
  syncSubscriptionCalendarEvents,
} from "@/lib/google-calendar";
import { enforceSubscriptionAccess } from "@/lib/enforcement";
import type { EnforcementProvider, SubscriptionStatus } from "@/types/database";

export const dynamic = "force-dynamic";

const REMINDER_DAYS_BEFORE = 5;

interface SubscriptionWithCustomer {
  id: string;
  customer_id: string;
  system_name: string;
  monthly_amount: number;
  billing_cycle: string;
  next_due_date: string;
  grace_days: number;
  periodos_pendientes: number;
  saldo_pendiente: number;
  status: SubscriptionStatus;
  suspended_at: string | null;
  last_period_accrued_for: string | null;
  google_calendar_reminder_event_id: string | null;
  google_calendar_due_event_id: string | null;
  enforcement_provider: EnforcementProvider;
  enforcement_target: string | null;
  enforcement_zone_id: string | null;
  enforcement_rule_id: string | null;
  customer: {
    id: string;
    full_name: string;
    phone: string;
    telegram_chat_id: string | null;
    telegram_username: string | null;
  } | null;
}

function isAuthorizedCron(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authHeader = req.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const candidate = bearerToken ?? req.headers.get("x-cron-secret") ?? "";

  const a = Buffer.from(candidate);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function diffDaysUtc(fromIsoDate: string, toIsoDate: string): number {
  const [y1, m1, d1] = fromIsoDate.split("-").map(Number);
  const [y2, m2, d2] = toIsoDate.split("-").map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * GET /api/cron/check-renewals
 * Job diario (Vercel Cron / Supabase pg_cron / GitHub Actions) protegido por CRON_SECRET.
 *
 * Responsabilidades:
 * 1. Acumula periodos pendientes y saldo cuando vence `next_due_date` (idempotente).
 * 2. Actualiza estados: `active` -> `due_soon` -> `past_due` -> `suspended` (al pasar `grace_days`).
 * 3. Dispara alertas por Telegram Bot API con protección anti-duplicados en `notification_logs`.
 * 4. Crea/actualiza eventos de recordatorio y vencimiento/corte en Google Calendar.
 */
export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized cron request" },
      { status: 401 }
    );
  }

  const supabase = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);

  const { data: rows, error } = await supabase
    .from("software_subscriptions")
    .select(
      `
      id,
      customer_id,
      system_name,
      monthly_amount,
      billing_cycle,
      next_due_date,
      grace_days,
      periodos_pendientes,
      saldo_pendiente,
      status,
      suspended_at,
      last_period_accrued_for,
      google_calendar_reminder_event_id,
      google_calendar_due_event_id,
      enforcement_provider,
      enforcement_target,
      enforcement_zone_id,
      enforcement_rule_id,
      customer:customers ( id, full_name, phone, telegram_chat_id, telegram_username )
    `
    );

  if (error) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: 500 }
    );
  }

  const subscriptions = (rows ?? []) as unknown as SubscriptionWithCustomer[];

  const report = {
    date: today,
    processed: 0,
    updated: 0,
    suspendedNow: 0,
    enforcedNow: 0,
    notificationsSent: 0,
    notificationsSkipped: 0,
    notificationsFailed: 0,
    calendarSynced: 0,
    errors: [] as string[],
  };

  for (const sub of subscriptions) {
    report.processed += 1;

    try {
      const daysPastDue = diffDaysUtc(sub.next_due_date, today);
      const daysUntilDue = -daysPastDue;
      const cutoffDate = addDaysToIsoDate(sub.next_due_date, sub.grace_days);

      let nextStatus: SubscriptionStatus = sub.status;
      let nextPeriodos = sub.periodos_pendientes;
      let nextSaldo = Number(sub.saldo_pendiente);
      let nextAccruedFor = sub.last_period_accrued_for;
      let nextSuspendedAt = sub.suspended_at;
      let suspensionReason: string | undefined;

      // 1. Acumular cuota del periodo vencido exactamente una vez por fecha de vencimiento
      if (daysPastDue >= 1 && sub.last_period_accrued_for !== sub.next_due_date) {
        nextPeriodos += 1;
        nextSaldo = Number((nextSaldo + Number(sub.monthly_amount)).toFixed(2));
        nextAccruedFor = sub.next_due_date;
      }

      // 2. Calcular transición de estado
      let alertEvent: TelegramEventType | null = null;
      let dedupeKey: string | null = null;

      if (daysPastDue > sub.grace_days) {
        if (sub.status !== "suspended") {
          nextStatus = "suspended";
          nextSuspendedAt = new Date().toISOString();
          suspensionReason = `Corte automático tras superar ${sub.grace_days} días de gracia (vencimiento ${sub.next_due_date}).`;
          report.suspendedNow += 1;
        }
        alertEvent = "subscription_suspended";
        dedupeKey = `telegram_bot:sub:${sub.id}:suspended:${sub.next_due_date}`;
      } else if (daysPastDue >= 1) {
        if (sub.status !== "suspended") {
          nextStatus = "past_due";
        }
        alertEvent = "subscription_past_due";
        dedupeKey = `telegram_bot:sub:${sub.id}:past_due:${today}`;
      } else if (daysUntilDue >= 0 && daysUntilDue <= REMINDER_DAYS_BEFORE) {
        if (sub.status === "active") {
          nextStatus = "due_soon";
        }
        alertEvent = "subscription_due_soon";
        dedupeKey = `telegram_bot:sub:${sub.id}:due_soon:${sub.next_due_date}`;
      }

      // 3. Sincronizar Google Calendar si está configurado y aún no tiene eventos registrados
      let reminderEventId = sub.google_calendar_reminder_event_id;
      let dueEventId = sub.google_calendar_due_event_id;

      if (
        isGoogleCalendarConfigured() &&
        sub.customer &&
        (!reminderEventId || !dueEventId || nextStatus !== sub.status)
      ) {
        const calRes = await syncSubscriptionCalendarEvents(
          {
            id: sub.id,
            system_name: sub.system_name,
            monthly_amount: Number(sub.monthly_amount),
            next_due_date: sub.next_due_date,
            grace_days: sub.grace_days,
            status: nextStatus,
            google_calendar_reminder_event_id: reminderEventId,
            google_calendar_due_event_id: dueEventId,
          },
          sub.customer,
          REMINDER_DAYS_BEFORE
        );
        reminderEventId = calRes.reminderEventId;
        dueEventId = calRes.dueEventId;
        if (calRes.errors.length === 0) {
          report.calendarSynced += 1;
        } else {
          report.errors.push(`Calendar(${sub.id}): ${calRes.errors.join("; ")}`);
        }
      }

      // 4. Persistir cambios en la suscripción si hubo modificaciones
      const hasChanges =
        nextStatus !== sub.status ||
        nextPeriodos !== sub.periodos_pendientes ||
        nextSaldo !== Number(sub.saldo_pendiente) ||
        nextAccruedFor !== sub.last_period_accrued_for ||
        reminderEventId !== sub.google_calendar_reminder_event_id ||
        dueEventId !== sub.google_calendar_due_event_id;

      if (hasChanges) {
        const updatePayload: Record<string, unknown> = {
          status: nextStatus,
          periodos_pendientes: nextPeriodos,
          saldo_pendiente: nextSaldo,
          last_period_accrued_for: nextAccruedFor,
          suspended_at: nextSuspendedAt,
          google_calendar_reminder_event_id: reminderEventId,
          google_calendar_due_event_id: dueEventId,
        };
        if (suspensionReason) {
          updatePayload.suspension_reason = suspensionReason;
        }

        const { error: updateErr } = await supabase
          .from("software_subscriptions")
          .update(updatePayload)
          .eq("id", sub.id);

        if (updateErr) {
          report.errors.push(`DB update(${sub.id}): ${updateErr.message}`);
          continue;
        }
        report.updated += 1;
      }

      // 4.5 Aplicar corte remoto automático en Cloudflare / Vercel al pasar a suspended
      if (
        nextStatus === "suspended" &&
        sub.enforcement_provider &&
        sub.enforcement_provider !== "none" &&
        !sub.enforcement_rule_id
      ) {
        const enf = await enforceSubscriptionAccess(
          supabase,
          {
            id: sub.id,
            system_name: sub.system_name,
            enforcement_provider: sub.enforcement_provider,
            enforcement_target: sub.enforcement_target,
            enforcement_zone_id: sub.enforcement_zone_id,
            enforcement_rule_id: sub.enforcement_rule_id,
          },
          "suspend"
        );
        if (enf.applied) {
          report.enforcedNow += 1;
        } else if (enf.error) {
          report.errors.push(`Enforcement(${sub.id}): ${enf.error}`);
        }
      }

      // 5. Enviar recordatorio al administrador por Telegram con deduplicación
      if (alertEvent && dedupeKey && sub.customer) {
        const msgContext = {
          customerName: sub.customer.full_name,
          customerPhone: sub.customer.phone,
          systemName: sub.system_name,
          amount: nextSaldo > 0 ? nextSaldo : Number(sub.monthly_amount),
          dueDate: sub.next_due_date,
          cutoffDate,
          pendingPeriods: Math.max(nextPeriodos, 1),
        };
        const adminMessage = buildAdminTelegramAlert(alertEvent, msgContext);
        const customerMessage = buildTelegramMessage(alertEvent, msgContext);

        const tgResult = await sendTelegramWithDedupe({
          supabase,
          customerId: sub.customer.id,
          subscriptionId: sub.id,
          chatId: sub.customer.telegram_chat_id,
          username: sub.customer.telegram_username,
          phone: sub.customer.phone,
          eventType: alertEvent,
          dedupeKey,
          message: adminMessage,
          customerMessage,
          metadata: {
            next_due_date: sub.next_due_date,
            status: nextStatus,
            days_past_due: daysPastDue,
          },
        });

        if (tgResult.status === "sent") report.notificationsSent += 1;
        else if (tgResult.status === "skipped") report.notificationsSkipped += 1;
        else report.notificationsFailed += 1;
      }
    } catch (err) {
      report.errors.push(
        `Sub(${sub.id}): ${err instanceof Error ? err.message : "Error desconocido"}`
      );
    }
  }

  return NextResponse.json({ ok: true, report });
}
