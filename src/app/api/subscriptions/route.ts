import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import {
  isGoogleCalendarConfigured,
  syncSubscriptionCalendarEvents,
} from "@/lib/google-calendar";
import type {
  BillingCycle,
  EnforcementProvider,
  SubscriptionStatus,
} from "@/types/database";

interface CreateSubscriptionBody {
  customer_id: string;
  system_name: string;
  instance_id?: string | null;
  start_date?: string;
  monthly_amount: number;
  billing_cycle?: BillingCycle;
  next_due_date: string;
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

export async function GET(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const customerId = searchParams.get("customer_id");

  let query = supabase
    .from("software_subscriptions")
    .select(SUB_SELECT)
    .order("next_due_date", { ascending: true });

  if (status) query = query.eq("status", status);
  if (customerId) query = query.eq("customer_id", customerId);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  let body: CreateSubscriptionBody;
  try {
    body = (await req.json()) as CreateSubscriptionBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  if (
    !body.customer_id ||
    !body.system_name?.trim() ||
    !body.next_due_date
  ) {
    return NextResponse.json(
      {
        error:
          "Campos obligatorios: customer_id, system_name y next_due_date.",
      },
      { status: 400 }
    );
  }

  const { data: sub, error } = await supabase
    .from("software_subscriptions")
    .insert({
      customer_id: body.customer_id,
      system_name: body.system_name.trim(),
      instance_id: body.instance_id?.trim() || null,
      start_date: body.start_date || new Date().toISOString().slice(0, 10),
      monthly_amount: Math.max(Number(body.monthly_amount ?? 0), 0),
      billing_cycle: body.billing_cycle ?? "monthly",
      next_due_date: body.next_due_date,
      grace_days: Math.max(Number(body.grace_days ?? 5), 0),
      periodos_pendientes: Math.max(Number(body.periodos_pendientes ?? 0), 0),
      saldo_pendiente: Math.max(Number(body.saldo_pendiente ?? 0), 0),
      status: body.status ?? "active",
      enforcement_provider: body.enforcement_provider ?? "none",
      enforcement_target: body.enforcement_target?.trim() || null,
      enforcement_zone_id: body.enforcement_zone_id?.trim() || null,
      notes: body.notes?.trim() || null,
    })
    .select(SUB_SELECT)
    .single();

  if (error || !sub) {
    return NextResponse.json(
      { error: error?.message ?? "No se pudo crear la suscripción." },
      { status: 500 }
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

  return NextResponse.json({ data: sub }, { status: 201 });
}
