import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import {
  isGoogleCalendarConfigured,
  syncRepairOrderCalendarEvent,
} from "@/lib/google-calendar";
import {
  DEFAULT_INTAKE_CHECKLIST,
  type IntakeChecklist,
  type PaymentMethod,
  type RepairWorkStatus,
} from "@/types/database";

interface CreateRepairOrderBody {
  customer_id: string;
  device_type: string;
  brand: string;
  model: string;
  serial_imei?: string;
  reported_issue: string;
  diagnosis?: string;
  intake_checklist?: Partial<IntakeChecklist>;
  intake_notes?: string;
  precio_cobrado: number;
  costo_repuesto: number;
  abono_inicial?: number;
  payment_method?: PaymentMethod;
  work_status?: RepairWorkStatus;
  promised_date?: string | null;
}

export async function GET(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;
  const { searchParams } = new URL(req.url);
  const customerId = searchParams.get("customer_id");
  const workStatus = searchParams.get("work_status");
  const paymentStatus = searchParams.get("payment_status");

  let query = supabase
    .from("repair_orders")
    .select(
      "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
    )
    .order("created_at", { ascending: false });

  if (customerId) query = query.eq("customer_id", customerId);
  if (workStatus) query = query.eq("work_status", workStatus);
  if (paymentStatus) query = query.eq("payment_status", paymentStatus);

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  let body: CreateRepairOrderBody;
  try {
    body = (await req.json()) as CreateRepairOrderBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  if (
    !body.customer_id ||
    !body.device_type?.trim() ||
    !body.brand?.trim() ||
    !body.model?.trim() ||
    !body.reported_issue?.trim()
  ) {
    return NextResponse.json(
      {
        error:
          "Campos obligatorios faltantes: customer_id, device_type, brand, model y reported_issue.",
      },
      { status: 400 }
    );
  }

  const precioCobrado = Math.max(Number(body.precio_cobrado ?? 0), 0);
  const costoRepuesto = Math.max(Number(body.costo_repuesto ?? 0), 0);
  const abonoInicial = Math.max(Number(body.abono_inicial ?? 0), 0);

  const checklist: IntakeChecklist = {
    ...DEFAULT_INTAKE_CHECKLIST,
    ...(body.intake_checklist ?? {}),
  };

  const { data: order, error: insertError } = await supabase
    .from("repair_orders")
    .insert({
      customer_id: body.customer_id,
      device_type: body.device_type.trim(),
      brand: body.brand.trim(),
      model: body.model.trim(),
      serial_imei: body.serial_imei?.trim() || null,
      reported_issue: body.reported_issue.trim(),
      diagnosis: body.diagnosis?.trim() || null,
      intake_checklist: checklist,
      intake_notes: body.intake_notes?.trim() || null,
      precio_cobrado: precioCobrado,
      costo_repuesto: costoRepuesto,
      work_status: body.work_status ?? "recibido",
      promised_date: body.promised_date ?? null,
    })
    .select(
      "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
    )
    .single();

  if (insertError || !order) {
    return NextResponse.json(
      { error: insertError?.message ?? "No se pudo crear la orden." },
      { status: 500 }
    );
  }

  // Sincronizar fecha estimada de entrega con Google Calendar si fue indicada
  if (isGoogleCalendarConfigured() && order.promised_date && order.customer) {
    const cal = await syncRepairOrderCalendarEvent(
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
    if (cal.eventId) {
      await supabase
        .from("repair_orders")
        .update({ google_calendar_event_id: cal.eventId })
        .eq("id", order.id);
    }
  }

  // Si el cliente dejó un abono inicial al ingresar el equipo, lo registramos en payments;
  // el trigger actualiza monto_pagado, saldo_pendiente, payment_status y métricas del cliente.
  if (abonoInicial > 0) {
    const { error: payError } = await supabase.from("payments").insert({
      customer_id: body.customer_id,
      repair_order_id: order.id,
      amount: abonoInicial,
      payment_method: body.payment_method ?? "efectivo",
      note: `Abono inicial al registrar orden #${order.order_number}`,
    });

    if (payError) {
      return NextResponse.json(
        {
          data: order,
          warning: `Orden creada, pero falló el abono inicial: ${payError.message}`,
        },
        { status: 201 }
      );
    }

    const { data: refreshed } = await supabase
      .from("repair_orders")
      .select(
      "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
    )
      .eq("id", order.id)
      .single();

    return NextResponse.json({ data: refreshed ?? order }, { status: 201 });
  }

  return NextResponse.json({ data: order }, { status: 201 });
}
