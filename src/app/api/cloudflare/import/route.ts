import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import { addDaysToIsoDate, getTodayInTimeZone } from "@/lib/date-utils";

const FETCH_TIMEOUT_MS = 10_000;
const SUB_SELECT =
  "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)";

interface CloudflareZone {
  id: string;
  name: string;
  status: string;
}

interface CloudflareZonesResponse {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: CloudflareZone[];
}

export async function POST() {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!token) {
    return NextResponse.json(
      {
        error:
          "CLOUDFLARE_API_TOKEN no está configurado en las variables de entorno.",
      },
      { status: 400 }
    );
  }

  let zones: CloudflareZone[] = [];
  try {
    const res = await fetch(
      "https://api.cloudflare.com/client/v4/zones?per_page=50&status=active",
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }
    );

    const payload = (await res
      .json()
      .catch(() => ({}))) as CloudflareZonesResponse;

    if (!res.ok || !payload.success) {
      const cfMsg =
        payload.errors?.map((e) => e.message).filter(Boolean).join(" | ") ||
        `HTTP ${res.status}`;
      const hint =
        res.status === 401 || res.status === 403
          ? " Asegúrate de que tu CLOUDFLARE_API_TOKEN tenga también el permiso 'Zone → Zone → Read' (además de 'Zone → Workers Routes → Edit')."
          : "";
      return NextResponse.json(
        { error: `No se pudieron leer las zonas de Cloudflare: ${cfMsg}.${hint}` },
        { status: res.status === 401 || res.status === 403 ? 403 : 502 }
      );
    }

    zones = payload.result ?? [];
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Error consultando Cloudflare: ${err.message}`
            : "Error consultando Cloudflare.",
      },
      { status: 502 }
    );
  }

  if (zones.length === 0) {
    return NextResponse.json({
      ok: true,
      importedCount: 0,
      skippedCount: 0,
      totalZones: 0,
      importedSubscriptions: [],
      message: "No se encontraron dominios activos en tu cuenta de Cloudflare.",
    });
  }

  const { data: existingSubs, error: subsErr } = await supabase
    .from("software_subscriptions")
    .select("enforcement_zone_id, enforcement_target, system_name");

  if (subsErr) {
    return NextResponse.json({ error: subsErr.message }, { status: 500 });
  }

  const existingZoneIds = new Set<string>();
  const existingTargets = new Set<string>();
  for (const s of existingSubs ?? []) {
    if (s.enforcement_zone_id) existingZoneIds.add(s.enforcement_zone_id.trim());
    if (s.enforcement_target)
      existingTargets.add(s.enforcement_target.trim().toLowerCase());
    if (s.system_name) existingTargets.add(s.system_name.trim().toLowerCase());
  }

  const { data: existingCustomers } = await supabase
    .from("customers")
    .select("id, full_name");

  const customerByName = new Map<string, string>();
  for (const c of existingCustomers ?? []) {
    customerByName.set(c.full_name.trim().toLowerCase(), c.id);
  }

  const today = getTodayInTimeZone();
  const defaultDueDate = addDaysToIsoDate(today, 30);

  const importedSubscriptions: unknown[] = [];
  let skippedCount = 0;
  const errors: string[] = [];

  for (const zone of zones) {
    const domain = zone.name.trim().toLowerCase();
    if (existingZoneIds.has(zone.id) || existingTargets.has(domain)) {
      skippedCount++;
      continue;
    }

    let customerId = customerByName.get(domain);
    if (!customerId) {
      const { data: createdCustomer, error: custErr } = await supabase
        .from("customers")
        .insert({
          full_name: zone.name.trim(),
          phone: "Pendiente",
          notes: `Importado automáticamente desde Cloudflare (Zone ID: ${zone.id})`,
        })
        .select("id")
        .single();

      if (custErr || !createdCustomer) {
        errors.push(`${zone.name}: ${custErr?.message ?? "Error creando cliente"}`);
        continue;
      }
      const createdId = createdCustomer.id as string;
      customerId = createdId;
      customerByName.set(domain, createdId);
    }

    const { data: createdSub, error: subErr } = await supabase
      .from("software_subscriptions")
      .insert({
        customer_id: customerId,
        system_name: zone.name.trim(),
        start_date: today,
        monthly_amount: 0,
        billing_cycle: "monthly",
        next_due_date: defaultDueDate,
        grace_days: 5,
        periodos_pendientes: 0,
        saldo_pendiente: 0,
        status: "active",
        enforcement_provider: "cloudflare",
        enforcement_target: domain,
        enforcement_zone_id: zone.id,
        notes:
          "Importado desde Cloudflare. Edita el cliente, monto mensual y fecha de vencimiento.",
      })
      .select(SUB_SELECT)
      .single();

    if (subErr || !createdSub) {
      errors.push(`${zone.name}: ${subErr?.message ?? "Error creando suscripción"}`);
      continue;
    }

    existingZoneIds.add(zone.id);
    existingTargets.add(domain);
    importedSubscriptions.push(createdSub);
  }

  return NextResponse.json({
    ok: true,
    importedCount: importedSubscriptions.length,
    skippedCount,
    totalZones: zones.length,
    importedSubscriptions,
    errors,
  });
}
