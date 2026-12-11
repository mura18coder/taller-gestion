import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";

/**
 * DELETE /api/payments/[id]
 * Elimina un pago registrado por error. El trigger `trg_payments_apply_effect`
 * recalcula automáticamente saldos de la orden/suscripción y métricas del cliente.
 */
export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;
  const { error } = await supabase.from("payments").delete().eq("id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
