import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import {
  deleteCalendarEvent,
  isGoogleCalendarConfigured,
  syncSubscriptionCalendarEvents,
} from "@/lib/google-calendar";
import type {
  BillingCycle,
  EnforcementProvider,
  SubscriptionStatus,
} from "@/types/database";

interface UpdateSubscriptionBody {
  customer_id?: string;
  system_name?: string;
  instance_id?: string | null;
  monthly_amount?: number;
  billing_cycle?: BillingCycle;
  next_due_date?: string;
  grace_days?: number;
  periodos_pendientes?: number;
  saldo_pendiente?: number;
  status?: SubscriptionStatus;
  enforcement_provider?: EnforcementProvider;
  enforcement_target?: string | null;
  enforcement_zone_id?: string | null;
  notes?: string | null;
}

const SUB_SELECT =
  "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;
  const { data, error } = await supabase
    .from("software_subscriptions")
    .select(SUB_SELECT)
    .eq("id", id)
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "Suscripción no encontrada." },
      { status: error?.code === "PGRST116" ? 404 : 500 }
    );
  }

  return NextResponse.json({ data });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;

  let body: UpdateSubscriptionBody;
  try {
    body = (await req.json()) as UpdateSubscriptionBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (body.customer_id !== undefined) updates.customer_id = body.customer_id;
  if (body.system_name !== undefined) updates.system_name = body.system_name.trim();
  if (body.instance_id !== undefined)
    updates.instance_id = body.instance_id?.trim() || null;
  if (body.monthly_amount !== undefined)
    updates.monthly_amount = Math.max(Number(body.monthly_amount), 0);
  if (body.billing_cycle !== undefined) updates.billing_cycle = body.billing_cycle;
  if (body.next_due_date !== undefined) updates.next_due_date = body.next_due_date;
  if (body.grace_days !== undefined)
    updates.grace_days = Math.max(Number(body.grace_days), 0);
  if (body.periodos_pendientes !== undefined)
    updates.periodos_pendientes = Math.max(Number(body.periodos_pendientes), 0);
  if (body.saldo_pendiente !== undefined)
    updates.saldo_pendiente = Math.max(Number(body.saldo_pendiente), 0);
  if (body.status !== undefined) updates.status = body.status;
  if (body.enforcement_provider !== undefined)
    updates.enforcement_provider = body.enforcement_provider;
  if (body.enforcement_target !== undefined)
    updates.enforcement_target = body.enforcement_target?.trim() || null;
  if (body.enforcement_zone_id !== undefined)
    updates.enforcement_zone_id = body.enforcement_zone_id?.trim() || null;
  if (body.notes !== undefined) updates.notes = body.notes?.trim() || null;

  const { data: sub, error } = await supabase
    .from("software_subscriptions")
    .update(updates)
    .eq("id", id)
    .select(SUB_SELECT)
    .single();

  if (error || !sub) {
    return NextResponse.json(
      { error: error?.message ?? "No se pudo actualizar la suscripción." },
      { status: error?.code === "PGRST116" ? 404 : 500 }
    );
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

  return NextResponse.json({ data: sub });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;

  const { data: existing } = await supabase
    .from("software_subscriptions")
    .select("google_calendar_reminder_event_id, google_calendar_due_event_id")
    .eq("id", id)
    .maybeSingle();

  const { error } = await supabase
    .from("software_subscriptions")
    .delete()
    .eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (existing && isGoogleCalendarConfigured()) {
    await Promise.all([
      deleteCalendarEvent(existing.google_calendar_reminder_event_id),
      deleteCalendarEvent(existing.google_calendar_due_event_id),
    ]);
  }

  return NextResponse.json({ ok: true });
}
