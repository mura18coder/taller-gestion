import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import type { LicenseStatusResponse, SubscriptionStatus } from "@/types/database";

export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-license-secret",
  "Cache-Control": "no-store, max-age=0",
};

function diffDaysUtc(fromIsoDate: string, toIsoDate: string): number {
  const [y1, m1, d1] = fromIsoDate.split("-").map(Number);
  const [y2, m2, d2] = toIsoDate.split("-").map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

async function resolveLicenseStatus(
  licenseKey: string | null,
  instanceId: string | null
): Promise<{ status: number; body: LicenseStatusResponse }> {
  const checkedAt = new Date().toISOString();

  if (!licenseKey && !instanceId) {
    return {
      status: 400,
      body: {
        active: false,
        status: "not_found",
        message: "Debe proporcionar el parámetro 'key' o 'instance_id'.",
        next_due_date: null,
        checked_at: checkedAt,
      },
    };
  }

  const supabase = createAdminClient();
  let query = supabase
    .from("software_subscriptions")
    .select(
      "id, system_name, license_key, instance_id, status, next_due_date, grace_days, periodos_pendientes, saldo_pendiente, suspended_at"
    );

  if (licenseKey) {
    query = query.eq("license_key", licenseKey.trim());
  } else if (instanceId) {
    query = query.eq("instance_id", instanceId.trim());
  }

  const { data: sub, error } = await query.maybeSingle();

  if (error) {
    return {
      status: 500,
      body: {
        active: false,
        status: "suspended",
        message: "Error interno consultando el estado de la licencia.",
        next_due_date: null,
        checked_at: checkedAt,
      },
    };
  }

  if (!sub) {
    return {
      status: 404,
      body: {
        active: false,
        status: "not_found",
        message: "Licencia o instancia no registrada.",
        next_due_date: null,
        checked_at: checkedAt,
      },
    };
  }

  const today = new Date().toISOString().slice(0, 10);
  const daysPastDue = diffDaysUtc(sub.next_due_date, today);

  // Evaluación efectiva: incluso antes del cron nocturno, respeta suspensión explícita
  // o vencimiento fuera de los días de gracia.
  let effectiveStatus: SubscriptionStatus = sub.status as SubscriptionStatus;
  if (effectiveStatus !== "suspended" && daysPastDue > sub.grace_days) {
    effectiveStatus = "suspended";
  } else if (effectiveStatus === "active" && daysPastDue >= 1) {
    effectiveStatus = "past_due";
  }

  const isActive = effectiveStatus !== "suspended";

  let message = "Licencia activa y al día.";
  if (effectiveStatus === "due_soon") {
    message = `Licencia activa. Su renovación vence el ${sub.next_due_date}.`;
  } else if (effectiveStatus === "past_due") {
    const remainingGrace = Math.max(sub.grace_days - daysPastDue, 0);
    message = `Mensualidad vencida (${sub.periodos_pendientes || 1} periodo(s)). Quedan ${remainingGrace} día(s) de gracia antes del corte automático.`;
  } else if (effectiveStatus === "suspended") {
    message =
      "Servicio SUSPENDIDO por falta de pago. Contacte a soporte técnico para regularizar y reactivar el sistema.";
  }

  return {
    status: 200,
    body: {
      active: isActive,
      status: effectiveStatus,
      message,
      next_due_date: sub.next_due_date,
      grace_days: sub.grace_days,
      periodos_pendientes: sub.periodos_pendientes,
      system_name: sub.system_name,
      checked_at: checkedAt,
    },
  };
}

function validateClientSecret(req: NextRequest): boolean {
  const configuredSecret = process.env.LICENSE_API_CLIENT_SECRET;
  if (!configuredSecret) return true;
  const provided = req.headers.get("x-license-secret");
  return provided === configuredSecret;
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * GET /api/license/status?key=LIC-XXXX
 * Endpoint consumido por los sistemas instalados en clientes para validar acceso o bloquear uso.
 */
export async function GET(req: NextRequest) {
  if (!validateClientSecret(req)) {
    return NextResponse.json(
      { active: false, status: "suspended", message: "No autorizado." },
      { status: 401, headers: CORS_HEADERS }
    );
  }

  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key") ?? searchParams.get("license_key");
  const instanceId = searchParams.get("instance_id");

  const result = await resolveLicenseStatus(key, instanceId);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: CORS_HEADERS,
  });
}

/**
 * POST /api/license/status
 * Alternativa POST con body JSON: { "key": "LIC-XXXX" } o { "instance_id": "..." }
 */
export async function POST(req: NextRequest) {
  if (!validateClientSecret(req)) {
    return NextResponse.json(
      { active: false, status: "suspended", message: "No autorizado." },
      { status: 401, headers: CORS_HEADERS }
    );
  }

  let body: { key?: string; license_key?: string; instance_id?: string } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { active: false, status: "not_found", message: "JSON inválido." },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const result = await resolveLicenseStatus(
    body.key ?? body.license_key ?? null,
    body.instance_id ?? null
  );

  return NextResponse.json(result.body, {
    status: result.status,
    headers: CORS_HEADERS,
  });
}
