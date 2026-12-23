import { NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/supabase/auth";
import { addDaysToIsoDate, getTodayInTimeZone } from "@/lib/date-utils";

const FETCH_TIMEOUT_MS = 10_000;
const SUB_SELECT =
  "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)";

interface VercelProject {
  id: string;
  name: string;
  targets?: {
    production?: {
      alias?: string[];
      url?: string;
    };
  };
}

interface VercelProjectsResponse {
  projects?: VercelProject[];
  error?: { code?: string; message?: string };
}

export async function POST() {
  const { supabase, unauthorizedResponse } = await requireApiAuth();
  if (unauthorizedResponse) return unauthorizedResponse;

  const token = process.env.VERCEL_API_TOKEN?.trim();
  const teamId = process.env.VERCEL_TEAM_ID?.trim() || "";

  if (!token) {
    return NextResponse.json(
      {
        error:
          "VERCEL_API_TOKEN no está configurado en las variables de entorno.",
      },
      { status: 400 }
    );
  }

  let projects: VercelProject[] = [];
  try {
    const query = new URLSearchParams({ limit: "50" });
    if (teamId) query.set("teamId", teamId);

    const res = await fetch(
      `https://api.vercel.com/v9/projects?${query.toString()}`,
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
      .catch(() => ({}))) as VercelProjectsResponse;

    if (!res.ok) {
      const msg = payload.error?.message || `HTTP ${res.status}`;
      const hint =
        res.status === 401 || res.status === 403
          ? " Verifica que VERCEL_API_TOKEN (y VERCEL_TEAM_ID si aplica) sean válidos."
          : "";
      return NextResponse.json(
        { error: `No se pudieron leer los proyectos de Vercel: ${msg}.${hint}` },
        { status: res.status === 401 || res.status === 403 ? 403 : 502 }
      );
    }

    projects = payload.projects ?? [];
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Error consultando Vercel: ${err.message}`
            : "Error consultando Vercel.",
      },
      { status: 502 }
    );
  }

  if (projects.length === 0) {
    return NextResponse.json({
      ok: true,
      importedCount: 0,
      skippedCount: 0,
      totalProjects: 0,
      importedSubscriptions: [],
      message: "No se encontraron proyectos en tu cuenta de Vercel.",
    });
  }

  const { data: existingSubs, error: subsErr } = await supabase
    .from("software_subscriptions")
    .select("enforcement_target, system_name");

  if (subsErr) {
    return NextResponse.json({ error: subsErr.message }, { status: 500 });
  }

  const existingTargets = new Set<string>();
  const existingNames = new Set<string>();
  for (const s of existingSubs ?? []) {
    if (s.enforcement_target)
      existingTargets.add(s.enforcement_target.trim().toLowerCase());
    if (s.system_name) existingNames.add(s.system_name.trim().toLowerCase());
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

  for (const project of projects) {
    const projectId = project.id.trim();
    const projectName = project.name.trim();
    const projectKey = projectName.toLowerCase();

    if (
      existingTargets.has(projectId.toLowerCase()) ||
      existingNames.has(projectKey)
    ) {
      skippedCount++;
      continue;
    }

    const primaryAlias =
      project.targets?.production?.alias?.[0] ??
      project.targets?.production?.url ??
      "";

    let customerId = customerByName.get(projectKey);
    if (!customerId) {
      const { data: createdCustomer, error: custErr } = await supabase
        .from("customers")
        .insert({
          full_name: projectName,
          phone: "Pendiente",
          notes: primaryAlias
            ? `Importado automáticamente desde Vercel (${primaryAlias} · ${projectId})`
            : `Importado automáticamente desde Vercel (${projectId})`,
        })
        .select("id")
        .single();

      if (custErr || !createdCustomer) {
        errors.push(
          `${projectName}: ${custErr?.message ?? "Error creando cliente"}`
        );
        continue;
      }
      const createdId = createdCustomer.id as string;
      customerId = createdId;
      customerByName.set(projectKey, createdId);
    }

    const { data: createdSub, error: subErr } = await supabase
      .from("software_subscriptions")
      .insert({
        customer_id: customerId,
        system_name: projectName,
        start_date: today,
        monthly_amount: 0,
        billing_cycle: "monthly",
        next_due_date: defaultDueDate,
        grace_days: 5,
        periodos_pendientes: 0,
        saldo_pendiente: 0,
        status: "active",
        enforcement_provider: "vercel",
        enforcement_target: projectId,
        enforcement_zone_id: teamId || null,
        notes: primaryAlias
          ? `Importado desde Vercel (${primaryAlias}). Edita el cliente, monto mensual y fecha de vencimiento.`
          : "Importado desde Vercel. Edita el cliente, monto mensual y fecha de vencimiento.",
      })
      .select(SUB_SELECT)
      .single();

    if (subErr || !createdSub) {
      errors.push(
        `${projectName}: ${subErr?.message ?? "Error creando suscripción"}`
      );
      continue;
    }

    existingTargets.add(projectId.toLowerCase());
    existingNames.add(projectKey);
    importedSubscriptions.push(createdSub);
  }

  return NextResponse.json({
    ok: true,
    importedCount: importedSubscriptions.length,
    skippedCount,
    totalProjects: projects.length,
    importedSubscriptions,
    errors,
  });
}
