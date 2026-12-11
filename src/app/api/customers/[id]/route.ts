import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import { normalizeTelegramUsername } from "@/lib/telegram";

interface UpdateCustomerBody {
  full_name?: string;
  phone?: string;
  telegram_chat_id?: string | null;
  telegram_username?: string | null;
  email?: string | null;
  document_id?: string | null;
  address?: string | null;
  notes?: string | null;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;
  const { data, error } = await supabase
    .from("customers")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "Cliente no encontrado." },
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

  let body: UpdateCustomerBody;
  try {
    body = (await req.json()) as UpdateCustomerBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (body.full_name !== undefined) {
    if (!body.full_name.trim()) {
      return NextResponse.json(
        { error: "El nombre completo no puede estar vacío." },
        { status: 400 }
      );
    }
    updates.full_name = body.full_name.trim();
  }
  if (body.phone !== undefined) {
    if (!body.phone.trim()) {
      return NextResponse.json(
        { error: "El teléfono no puede estar vacío." },
        { status: 400 }
      );
    }
    updates.phone = body.phone.trim();
  }
  if (body.telegram_chat_id !== undefined) {
    updates.telegram_chat_id = body.telegram_chat_id?.trim() || null;
  }
  if (body.telegram_username !== undefined) {
    const clean = normalizeTelegramUsername(body.telegram_username);
    updates.telegram_username = clean || null;
  }
  if (body.email !== undefined) updates.email = body.email?.trim() || null;
  if (body.document_id !== undefined)
    updates.document_id = body.document_id?.trim() || null;
  if (body.address !== undefined) updates.address = body.address?.trim() || null;
  if (body.notes !== undefined) updates.notes = body.notes?.trim() || null;

  const { data, error } = await supabase
    .from("customers")
    .update(updates)
    .eq("id", id)
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "No se pudo actualizar el cliente." },
      { status: error?.code === "PGRST116" ? 404 : 500 }
    );
  }

  return NextResponse.json({ data });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { id } = await context.params;
  const { error } = await supabase.from("customers").delete().eq("id", id);

  if (error) {
    if (error.code === "23503") {
      return NextResponse.json(
        {
          error:
            "No se puede eliminar este cliente porque tiene órdenes de reparación, suscripciones o pagos asociados.",
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
