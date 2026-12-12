import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import {
  isGoogleCalendarConfigured,
  syncSubscriptionCalendarEvents,
} from "@/lib/google-calendar";
import {
  buildAdminTelegramAlert,
  buildTelegramMessage,
  sendTelegramWithDedupe,
} from "@/lib/telegram";
import { enforceSubscriptionAccess } from "@/lib/enforcement";
import type { PaymentMethod } from "@/types/database";

interface CreatePaymentBody {
  customer_id: string;
  repair_order_id?: string | null;
  subscription_id?: string | null;
  amount: number;
  discount?: number;
  periods_covered?: number;
  payment_method: PaymentMethod;
  payment_date?: string;
  reference?: string;
  note?: string;
  notify_telegram?: boolean;
}

export async function GET(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { searchParams } = new URL(req.url);
  const customerId = searchParams.get("customer_id");
  const repairOrderId = searchParams.get("repair_order_id");
  const subscriptionId = searchParams.get("subscription_id");
  const paymentMethod = searchParams.get("payment_method");
  const from = searchParams.get("from");
  const to = searchParams.get("to");

  let query = supabase
    .from("payments")
    .select(
      `
      *,
      customer:customers(id, full_name, phone, document_id),
      repair_order:repair_orders(id, order_number, brand, model),
      subscription:software_subscriptions(id, system_name, license_key)
    `
    )
    .order("payment_date", { ascending: false });

  if (customerId) query = query.eq("customer_id", customerId);
  if (repairOrderId) query = query.eq("repair_order_id", repairOrderId);
  if (subscriptionId) query = query.eq("subscription_id", subscriptionId);
  if (paymentMethod) query = query.eq("payment_method", paymentMethod);
  if (from) query = query.gte("payment_date", `${from}T00:00:00Z`);
  if (to) query = query.lte("payment_date", `${to}T23:59:59Z`);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

/**
 * POST /api/payments
 * Registra un pago o abono sobre una orden de reparación o una suscripción de software.
 * Los triggers en PostgreSQL recalculan saldos, estados y reactivación automáticamente.
 */
export async function POST(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  let body: CreatePaymentBody;
  try {
    body = (await req.json()) as CreatePaymentBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const hasOrder = Boolean(body.repair_order_id);
  const hasSub = Boolean(body.subscription_id);
  const rawAmount = Number(body.amount ?? 0);
  const rawDiscount = Number(body.discount ?? 0);
  const rawPeriods = Number(body.periods_covered ?? 1);

  if (
    !Number.isFinite(rawAmount) ||
    !Number.isFinite(rawDiscount) ||
    !Number.isFinite(rawPeriods)
  ) {
    return NextResponse.json(
      { error: "Los valores numéricos de monto, descuento o periodos no son válidos." },
      { status: 400 }
    );
  }

  const amount = Math.max(rawAmount, 0);
  const discount = Math.max(rawDiscount, 0);
  const periodsCovered = Math.max(Math.floor(rawPeriods), 1);

  if (!body.customer_id || hasOrder === hasSub || !(amount + discount > 0)) {
    return NextResponse.json(
      {
        error:
          "Debe indicar customer_id, un monto o descuento mayor a 0 y exactamente uno de repair_order_id o subscription_id.",
      },
      { status: 400 }
    );
  }

  // Verificar pertenencia al cliente y capturar snapshot previo si es suscripción
  let previousNextDueDate: string | null = null;
  let previousStatus: string | null = null;

  if (body.repair_order_id) {
    const { data: orderOwner } = await supabase
      .from("repair_orders")
      .select("id, customer_id")
      .eq("id", body.repair_order_id)
      .maybeSingle();

    if (!orderOwner || orderOwner.customer_id !== body.customer_id) {
      return NextResponse.json(
        { error: "La orden de reparación no existe o no pertenece al cliente indicado." },
        { status: 400 }
      );
    }
  } else if (body.subscription_id) {
    const { data: subOwner } = await supabase
      .from("software_subscriptions")
      .select("id, customer_id, next_due_date, status")
      .eq("id", body.subscription_id)
      .maybeSingle();

    if (!subOwner || subOwner.customer_id !== body.customer_id) {
      return NextResponse.json(
        { error: "La suscripción no existe o no pertenece al cliente indicado." },
        { status: 400 }
      );
    }
    previousNextDueDate = subOwner.next_due_date;
    previousStatus = subOwner.status;
  }

  const { data: payment, error: insertError } = await supabase
    .from("payments")
    .insert({
      customer_id: body.customer_id,
      repair_order_id: body.repair_order_id ?? null,
      subscription_id: body.subscription_id ?? null,
      amount: Number(amount.toFixed(2)),
      discount: Number(discount.toFixed(2)),
      periods_covered: body.subscription_id ? periodsCovered : 1,
      previous_next_due_date: previousNextDueDate,
      previous_status: previousStatus,
      payment_method: body.payment_method ?? "efectivo",
      payment_date: body.payment_date ?? new Date().toISOString(),
      reference: body.reference?.trim() || null,
      note: body.note?.trim() || null,
    })
    .select("*")
    .single();

  if (insertError || !payment) {
    return NextResponse.json(
      { error: insertError?.message ?? "No se pudo registrar el pago." },
      { status: 500 }
    );
  }

  // Si fue un pago de suscripción, sincronizamos Google Calendar con el nuevo next_due_date
  // y opcionalmente enviamos confirmación de reactivación por Telegram.
  let enforcementResult = null;
  let calendarErrors: string[] = [];

  if (body.subscription_id) {
    const { data: sub } = await supabase
      .from("software_subscriptions")
      .select("*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username)")
      .eq("id", body.subscription_id)
      .single();

    if (sub && sub.customer) {
      // Si el pago liquidó la deuda y la suscripción está activa, reactivamos en Cloudflare/Vercel
      if (
        sub.status === "active" &&
        sub.enforcement_provider &&
        sub.enforcement_provider !== "none" &&
        sub.enforcement_rule_id
      ) {
        enforcementResult = await enforceSubscriptionAccess(
          supabase,
          {
            id: sub.id,
            system_name: sub.system_name,
            enforcement_provider: sub.enforcement_provider,
            enforcement_target: sub.enforcement_target,
            enforcement_zone_id: sub.enforcement_zone_id,
            enforcement_rule_id: sub.enforcement_rule_id,
          },
          "reactivate"
        );
      }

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
        calendarErrors = cal.errors;

        await supabase
          .from("software_subscriptions")
          .update({
            google_calendar_reminder_event_id: cal.reminderEventId,
            google_calendar_due_event_id: cal.dueEventId,
          })
          .eq("id", sub.id);
      }

      if (body.notify_telegram && sub.status === "active") {
        const msgContext = {
          customerName: sub.customer.full_name,
          customerPhone: sub.customer.phone,
          systemName: sub.system_name,
          dueDate: sub.next_due_date,
        };
        const adminMsg = buildAdminTelegramAlert("subscription_reactivated", msgContext);
        const customerMsg = buildTelegramMessage("subscription_reactivated", msgContext);

        await sendTelegramWithDedupe({
          supabase,
          customerId: sub.customer.id,
          subscriptionId: sub.id,
          chatId: sub.customer.telegram_chat_id,
          username: sub.customer.telegram_username,
          phone: sub.customer.phone,
          eventType: "subscription_reactivated",
          dedupeKey: `telegram_bot:payment:${payment.id}:reactivated`,
          message: adminMsg,
          customerMessage: customerMsg,
        });
      }
    }
  }

  return NextResponse.json(
    {
      data: payment,
      enforcement: enforcementResult,
      calendarErrors,
    },
    { status: 201 }
  );
}
