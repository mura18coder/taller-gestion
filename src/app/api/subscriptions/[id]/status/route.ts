import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import {
  buildAdminTelegramAlert,
  buildTelegramMessage,
  buildTelegramUrl,
  sendTelegramWithDedupe,
} from "@/lib/telegram";
import {
  isGoogleCalendarConfigured,
  syncSubscriptionCalendarEvents,
} from "@/lib/google-calendar";
import { enforceSubscriptionAccess } from "@/lib/enforcement";

interface SubscriptionActionBody {
  action: "suspend" | "reactivate";
  reason?: string;
  notify_telegram?: boolean;
}

/**
 * PATCH /api/subscriptions/[id]/status
 * Permite cortar/suspender o reactivar manualmente un sistema instalado.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;

  let body: SubscriptionActionBody;
  try {
    body = (await req.json()) as SubscriptionActionBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  if (body.action !== "suspend" && body.action !== "reactivate") {
    return NextResponse.json(
      { error: "La acción debe ser 'suspend' o 'reactivate'." },
      { status: 400 }
    );
  }

  const updateFields =
    body.action === "suspend"
      ? {
          status: "suspended",
          suspended_at: new Date().toISOString(),
          suspension_reason:
            body.reason?.trim() || "Corte manual por falta de pago",
        }
      : {
          status: "active",
          suspended_at: null,
          suspension_reason: null,
        };

  const { data: sub, error } = await supabase
    .from("software_subscriptions")
    .update(updateFields)
    .eq("id", id)
    .select("*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username)")
    .single();

  if (error || !sub) {
    return NextResponse.json(
      { error: error?.message ?? "Suscripción no encontrada." },
      { status: error ? 500 : 404 }
    );
  }

  const eventType =
    body.action === "suspend"
      ? "subscription_suspended"
      : "subscription_reactivated";

  let telegramFallbackUrl: string | null = null;

  if (sub.customer) {
    const msgContext = {
      customerName: sub.customer.full_name,
      customerPhone: sub.customer.phone,
      systemName: sub.system_name,
      amount:
        Number(sub.saldo_pendiente) > 0
          ? Number(sub.saldo_pendiente)
          : Number(sub.monthly_amount),
      dueDate: sub.next_due_date,
      pendingPeriods: Math.max(sub.periodos_pendientes, 1),
    };
    const customerMessage = buildTelegramMessage(eventType, msgContext);
    const adminMessage = buildAdminTelegramAlert(eventType, msgContext);

    telegramFallbackUrl = buildTelegramUrl({
      username: sub.customer.telegram_username,
      phone: sub.customer.phone,
      message: customerMessage,
    });

    if (body.notify_telegram) {
      const today = new Date().toISOString().slice(0, 10);
      await sendTelegramWithDedupe({
        supabase,
        customerId: sub.customer.id,
        subscriptionId: sub.id,
        chatId: sub.customer.telegram_chat_id,
        username: sub.customer.telegram_username,
        phone: sub.customer.phone,
        eventType,
        dedupeKey: `telegram_bot:sub:${sub.id}:manual_${body.action}:${today}`,
        message: adminMessage,
        customerMessage,
      });
    }
  }

  if (isGoogleCalendarConfigured() && sub.customer) {
    const cal = await syncSubscriptionCalendarEvents(
      {
        id: sub.id,
        system_name: sub.system_name,
        monthly_amount: Number(sub.monthly_amount),
        next_due_date: sub.next_due_date,
        grace_days: sub.grace_days,
        status: sub.status,
        google_calendar_reminder_event_id: sub.google_calendar_reminder_event_id,
        google_calendar_due_event_id: sub.google_calendar_due_event_id,
      },
      sub.customer
    );

    await supabase
      .from("software_subscriptions")
      .update({
        google_calendar_reminder_event_id: cal.reminderEventId,
        google_calendar_due_event_id: cal.dueEventId,
      })
      .eq("id", sub.id);
  }

  // Ejecutar corte o reactivación remota en Cloudflare / Vercel si está configurado
  const enforcement = await enforceSubscriptionAccess(
    supabase,
    {
      id: sub.id,
      system_name: sub.system_name,
      enforcement_provider: sub.enforcement_provider,
      enforcement_target: sub.enforcement_target,
      enforcement_zone_id: sub.enforcement_zone_id,
      enforcement_rule_id: sub.enforcement_rule_id,
    },
    body.action
  );

  const updatedSub = {
    ...sub,
    enforcement_rule_id: enforcement.ruleId,
    enforcement_last_sync_at:
      sub.enforcement_provider && sub.enforcement_provider !== "none"
        ? new Date().toISOString()
        : sub.enforcement_last_sync_at,
    enforcement_last_error: enforcement.error ?? null,
  };

  return NextResponse.json({
    data: updatedSub,
    telegramFallbackUrl,
    enforcement,
  });
}
