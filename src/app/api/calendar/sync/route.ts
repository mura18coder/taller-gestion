import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import {
  isGoogleCalendarConfigured,
  syncRepairOrderCalendarEvent,
  syncSubscriptionCalendarEvents,
} from "@/lib/google-calendar";
import { sendTelegramBotMessage } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/**
 * POST /api/calendar/sync
 * Sincroniza todas las suscripciones (recordatorio 3 días antes + día de vencimiento)
 * y órdenes de reparación con fecha estimada en Google Calendar.
 * Opcionalmente envía un resumen de próximos vencimientos a tu Telegram personal.
 */
export async function POST(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  let notifyTelegramSummary = false;
  try {
    const body = (await req.json()) as { notify_telegram_summary?: boolean };
    notifyTelegramSummary = Boolean(body.notify_telegram_summary);
  } catch {
    // body opcional
  }

  const [{ data: subs, error: subErr }, { data: repairs, error: repErr }] =
    await Promise.all([
      supabase
        .from("software_subscriptions")
        .select(
          "id, system_name, monthly_amount, next_due_date, grace_days, status, saldo_pendiente, google_calendar_reminder_event_id, google_calendar_due_event_id, customer:customers(id, full_name, phone)"
        )
        .order("next_due_date", { ascending: true }),
      supabase
        .from("repair_orders")
        .select(
          "id, order_number, brand, model, reported_issue, promised_date, saldo_pendiente, work_status, google_calendar_event_id, customer:customers(id, full_name, phone)"
        )
        .not("promised_date", "is", null)
        .neq("work_status", "entregado"),
    ]);

  if (subErr || repErr) {
    return NextResponse.json(
      { error: subErr?.message ?? repErr?.message ?? "Error consultando datos." },
      { status: 500 }
    );
  }

  const report = {
    calendarConfigured: isGoogleCalendarConfigured(),
    subscriptionsSynced: 0,
    repairsSynced: 0,
    telegramSent: false,
    errors: [] as string[],
  };

  if (report.calendarConfigured) {
    for (const rawSub of subs ?? []) {
      const sub = rawSub as unknown as {
        id: string;
        system_name: string;
        monthly_amount: number;
        next_due_date: string;
        grace_days: number;
        status: string;
        google_calendar_reminder_event_id: string | null;
        google_calendar_due_event_id: string | null;
        customer: { id: string; full_name: string; phone: string } | null;
      };
      if (!sub.customer) continue;

      const res = await syncSubscriptionCalendarEvents(
        {
          id: sub.id,
          system_name: sub.system_name,
          monthly_amount: Number(sub.monthly_amount),
          next_due_date: sub.next_due_date,
          grace_days: sub.grace_days,
          status: sub.status,
          google_calendar_reminder_event_id:
            sub.google_calendar_reminder_event_id,
          google_calendar_due_event_id: sub.google_calendar_due_event_id,
        },
        sub.customer
      );

      if (res.errors.length > 0) {
        report.errors.push(`${sub.system_name}: ${res.errors.join("; ")}`);
      } else {
        report.subscriptionsSynced += 1;
        await supabase
          .from("software_subscriptions")
          .update({
            google_calendar_reminder_event_id: res.reminderEventId,
            google_calendar_due_event_id: res.dueEventId,
          })
          .eq("id", sub.id);
      }
    }

    for (const rawOrder of repairs ?? []) {
      const order = rawOrder as unknown as {
        id: string;
        order_number: number;
        brand: string;
        model: string;
        reported_issue: string;
        promised_date: string;
        saldo_pendiente: number;
        google_calendar_event_id: string | null;
        customer: { id: string; full_name: string; phone: string } | null;
      };
      if (!order.customer || !order.promised_date) continue;

      const res = await syncRepairOrderCalendarEvent(
        {
          id: order.id,
          order_number: order.order_number,
          brand: order.brand,
          model: order.model,
          reported_issue: order.reported_issue,
          promised_date: order.promised_date,
          saldo_pendiente: Number(order.saldo_pendiente),
          google_calendar_event_id: order.google_calendar_event_id,
        },
        order.customer
      );

      if (res.error) {
        report.errors.push(`Orden #${order.order_number}: ${res.error}`);
      } else {
        report.repairsSynced += 1;
        if (res.eventId) {
          await supabase
            .from("repair_orders")
            .update({ google_calendar_event_id: res.eventId })
            .eq("id", order.id);
        }
      }
    }
  } else {
    report.errors.push("Google Calendar no está configurado en el servidor.");
  }

  if (notifyTelegramSummary) {
    const adminChatId =
      process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() ||
      process.env.TELEGRAM_DEFAULT_CHAT_ID?.trim() ||
      "";
    const lines: string[] = [
      `📅 RESUMEN DE VENCIMIENTOS (SOPORTE Y MENSUALIDADES)`,
    ];

    const list = (subs ?? []) as unknown as Array<{
      system_name: string;
      monthly_amount: number;
      next_due_date: string;
      status: string;
      customer: { full_name: string } | null;
    }>;

    if (list.length === 0) {
      lines.push("No tienes suscripciones registradas todavía.");
    } else {
      for (const s of list.slice(0, 15)) {
        lines.push(
          `• ${s.next_due_date} — ${s.customer?.full_name ?? "Cliente"} (${s.system_name}) · $${Number(s.monthly_amount).toFixed(2)} [${s.status}]`
        );
      }
    }

    const tgRes = await sendTelegramBotMessage({
      chatId: adminChatId,
      message: lines.join("\n"),
    });
    report.telegramSent = tgRes.ok;
    if (!tgRes.ok && tgRes.error) {
      report.errors.push(`Telegram: ${tgRes.error}`);
    }
  }

  return NextResponse.json({
    ok: report.errors.length === 0,
    report,
  });
}
