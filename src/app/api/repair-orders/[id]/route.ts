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
  syncRepairOrderCalendarEvent,
} from "@/lib/google-calendar";
import type { IntakeChecklist, RepairWorkStatus } from "@/types/database";

interface UpdateRepairOrderBody {
  device_type?: string;
  brand?: string;
  model?: string;
  serial_imei?: string | null;
  reported_issue?: string;
  diagnosis?: string | null;
  intake_checklist?: IntakeChecklist;
  intake_notes?: string | null;
  precio_cobrado?: number;
  costo_repuesto?: number;
  work_status?: RepairWorkStatus;
  promised_date?: string | null;
  notify_telegram_ready?: boolean;
}

const CUSTOMER_SELECT =
  "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;
  const { data, error } = await supabase
    .from("repair_orders")
    .select(CUSTOMER_SELECT)
    .eq("id", id)
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "Orden de reparación no encontrada." },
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

  let body: UpdateRepairOrderBody;
  try {
    body = (await req.json()) as UpdateRepairOrderBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (body.device_type !== undefined) updates.device_type = body.device_type.trim();
  if (body.brand !== undefined) updates.brand = body.brand.trim();
  if (body.model !== undefined) updates.model = body.model.trim();
  if (body.serial_imei !== undefined)
    updates.serial_imei = body.serial_imei?.trim() || null;
  if (body.reported_issue !== undefined)
    updates.reported_issue = body.reported_issue.trim();
  if (body.diagnosis !== undefined)
    updates.diagnosis = body.diagnosis?.trim() || null;
  if (body.intake_checklist !== undefined)
    updates.intake_checklist = body.intake_checklist;
  if (body.intake_notes !== undefined)
    updates.intake_notes = body.intake_notes?.trim() || null;
  if (body.precio_cobrado !== undefined)
    updates.precio_cobrado = Math.max(Number(body.precio_cobrado), 0);
  if (body.costo_repuesto !== undefined)
    updates.costo_repuesto = Math.max(Number(body.costo_repuesto), 0);
  if (body.work_status !== undefined) updates.work_status = body.work_status;
  if (body.promised_date !== undefined)
    updates.promised_date = body.promised_date || null;

  const { data: order, error } = await supabase
    .from("repair_orders")
    .update(updates)
    .eq("id", id)
    .select(CUSTOMER_SELECT)
    .single();

  if (error || !order) {
    return NextResponse.json(
      { error: error?.message ?? "No se pudo actualizar la orden." },
      { status: error?.code === "PGRST116" ? 404 : 500 }
    );
  }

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
    if (cal.eventId && cal.eventId !== order.google_calendar_event_id) {
      await supabase
        .from("repair_orders")
        .update({ google_calendar_event_id: cal.eventId })
        .eq("id", order.id);
    }
  }

  let telegramFallbackUrl: string | null = null;
  let telegramStatus: "sent" | "skipped" | "failed" | null = null;

  if (body.notify_telegram_ready && order.customer) {
    const msgContext = {
      customerName: order.customer.full_name,
      customerPhone: order.customer.phone,
      orderNumber: order.order_number,
      deviceLabel: `${order.brand} ${order.model}`,
      amount: Number(order.saldo_pendiente),
    };
    const customerMessage = buildTelegramMessage("repair_ready", msgContext);
    const adminMessage = buildAdminTelegramAlert("repair_ready", msgContext);

    telegramFallbackUrl = buildTelegramUrl({
      username: order.customer.telegram_username,
      phone: order.customer.phone,
      message: customerMessage,
    });

    const today = new Date().toISOString().slice(0, 10);
    const tgRes = await sendTelegramWithDedupe({
      supabase,
      customerId: order.customer.id,
      repairOrderId: order.id,
      chatId: order.customer.telegram_chat_id,
      username: order.customer.telegram_username,
      phone: order.customer.phone,
      eventType: "repair_ready",
      dedupeKey: `telegram_bot:repair:${order.id}:ready:${today}`,
      message: adminMessage,
      customerMessage,
    });
    telegramStatus = tgRes.status;
  }

  return NextResponse.json({
    data: order,
    telegramStatus,
    telegramFallbackUrl,
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;
  const { error } = await supabase.from("repair_orders").delete().eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
