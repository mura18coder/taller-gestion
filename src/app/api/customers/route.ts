import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import { normalizeTelegramUsername } from "@/lib/telegram";

interface CustomerBody {
  full_name: string;
  phone: string;
  telegram_chat_id?: string | null;
  telegram_username?: string | null;
  email?: string | null;
  document_id?: string | null;
  address?: string | null;
  notes?: string | null;
}

export async function GET(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const { searchParams } = new URL(req.url);
  const rawQ = searchParams.get("q")?.trim() ?? "";
  // Sanitizar caracteres de control de filtros PostgREST
  const q = rawQ.replace(/[,()*\\"']/g, "").slice(0, 100);

  let query = supabase
    .from("customers")
    .select("*")
    .order("full_name", { ascending: true });

  if (q) {
    query = query.or(
      `full_name.ilike.%${q}%,phone.ilike.%${q}%,document_id.ilike.%${q}%,telegram_username.ilike.%${q}%`
    );
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ data });
}

export async function POST(req: NextRequest) {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  let body: CustomerBody;
  try {
    body = (await req.json()) as CustomerBody;
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  if (!body.full_name?.trim() || !body.phone?.trim()) {
    return NextResponse.json(
      { error: "Nombre completo y teléfono son obligatorios." },
      { status: 400 }
    );
  }

  const cleanUsername = normalizeTelegramUsername(body.telegram_username);

  const { data, error } = await supabase
    .from("customers")
    .insert({
      full_name: body.full_name.trim(),
      phone: body.phone.trim(),
      telegram_chat_id: body.telegram_chat_id?.trim() || null,
      telegram_username: cleanUsername || null,
      email: body.email?.trim() || null,
      document_id: body.document_id?.trim() || null,
      address: body.address?.trim() || null,
      notes: body.notes?.trim() || null,
    })
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "No se pudo crear el cliente." },
      { status: 500 }
    );
  }

  return NextResponse.json({ data }, { status: 201 });
}
