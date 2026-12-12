import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import {
  isGoogleCalendarConfigured,
  syncSubscriptionCalendarEvents,
} from "@/lib/google-calendar";
import { enforceSubscriptionAccess } from "@/lib/enforcement";

/**
 * DELETE /api/payments/[id]
 * Elimina un pago registrado por error. El trigger `trg_payments_apply_effect`
 * recalcula saldos, revierte next_due_date/status de la suscripción y actualiza métricas.
 * Adicionalmente resincroniza Google Calendar y el corte remoto si corresponde.
 */
export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;

  const { data: existing } = await supabase
    .from("payments")
    .select("id, subscription_id")
    .eq("id", id)
    .maybeSingle();

  const { error } = await supabase.from("payments").delete().eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (existing?.subscription_id) {
    const { data: sub } = await supabase
      .from("software_subscriptions")
      .select("*, customer:customers(id, full_name, phone)")
      .eq("id", existing.subscription_id)
      .maybeSingle();

    if (sub && sub.customer) {
      if (isGoogleCalendarConfigured()) {
        const cal = await syncSubscriptionCalendarEvents(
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

        await supabase
          .from("software_subscriptions")
          .update({
            google_calendar_reminder_event_id: cal.reminderEventId,
            google_calendar_due_event_id: cal.dueEventId,
          })
          .eq("id", sub.id);
      }

      if (
        sub.status === "suspended" &&
        sub.enforcement_provider &&
        sub.enforcement_provider !== "none"
      ) {
        await enforceSubscriptionAccess(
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
      }
    }
  }

  return NextResponse.json({ ok: true });
}
