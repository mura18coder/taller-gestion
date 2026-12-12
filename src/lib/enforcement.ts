import type { SupabaseClient } from "@supabase/supabase-js";
import type { EnforcementProvider } from "@/types/database";

export interface EnforcementSubscriptionTarget {
  id: string;
  system_name: string;
  enforcement_provider?: EnforcementProvider | null;
  enforcement_target?: string | null;
  enforcement_zone_id?: string | null;
  enforcement_rule_id?: string | null;
}

export interface EnforcementResult {
  applied: boolean;
  provider: EnforcementProvider;
  action: "suspend" | "reactivate";
  ruleId: string | null;
  message: string;
  error?: string;
}

const FETCH_TIMEOUT_MS = 10_000;
const HOSTNAME_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function getSuspendPageUrl(systemName: string): string {
  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL || "https://taller-gestion-alpha.vercel.app"
  ).replace(/\/+$/, "");
  return `${baseUrl}/suspendido?sistema=${encodeURIComponent(systemName)}`;
}

function makeRuleRef(subscriptionId: string): string {
  return `taller_suspend_${subscriptionId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20)}`;
}

// ============================================================================
// CLOUDFLARE: Dynamic Redirect Rules (http_request_dynamic_redirect)
// Funciona en el plan GRATUITO de Cloudflare y redirige a /suspendido.
// ============================================================================
interface CloudflareRule {
  id?: string;
  ref?: string;
  action: string;
  action_parameters?: Record<string, unknown>;
  expression: string;
  description?: string;
  enabled?: boolean;
}

async function applyCloudflareEnforcement(
  sub: EnforcementSubscriptionTarget,
  action: "suspend" | "reactivate"
): Promise<EnforcementResult> {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const zoneId = sub.enforcement_zone_id?.trim();

  if (!token) {
    return {
      applied: false,
      provider: "cloudflare",
      action,
      ruleId: sub.enforcement_rule_id ?? null,
      message: "CLOUDFLARE_API_TOKEN no configurado.",
      error: "Falta CLOUDFLARE_API_TOKEN en las variables de entorno.",
    };
  }

  if (!zoneId) {
    return {
      applied: false,
      provider: "cloudflare",
      action,
      ruleId: sub.enforcement_rule_id ?? null,
      message: "Falta Cloudflare Zone ID en la suscripción.",
      error: "Debes indicar el Cloudflare Zone ID en la suscripción.",
    };
  }

  const endpoint = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/rulesets/phases/http_request_dynamic_redirect/entrypoint`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const ruleRef = sub.enforcement_rule_id?.trim() || makeRuleRef(sub.id);

  try {
    // 1. Obtener reglas actuales de Dynamic Redirect de la zona
    let existingRules: CloudflareRule[] = [];
    const getRes = await fetch(endpoint, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (getRes.ok) {
      const getData = (await getRes.json()) as {
        success?: boolean;
        result?: { rules?: CloudflareRule[] };
      };
      existingRules = getData.result?.rules ?? [];
    } else if (getRes.status !== 404) {
      const errData = (await getRes.json().catch(() => ({}))) as {
        errors?: Array<{ message?: string }>;
      };
      const errMsg =
        errData.errors?.[0]?.message ?? `Cloudflare GET HTTP ${getRes.status}`;
      return {
        applied: false,
        provider: "cloudflare",
        action,
        ruleId: sub.enforcement_rule_id ?? null,
        message: "Error consultando reglas de Cloudflare.",
        error: errMsg,
      };
    }

    // 2. Filtrar cualquier regla previa de esta misma suscripción
    const otherRules = existingRules.filter(
      (r) => r.ref !== ruleRef && r.id !== sub.enforcement_rule_id
    );

    const nextRules: CloudflareRule[] = [...otherRules];

    if (action === "suspend") {
      const cleanHost = sub.enforcement_target
        ?.trim()
        .replace(/^https?:\/\//i, "")
        .replace(/\/.*$/, "")
        .toLowerCase();

      if (!cleanHost || !HOSTNAME_REGEX.test(cleanHost)) {
        return {
          applied: false,
          provider: "cloudflare",
          action,
          ruleId: sub.enforcement_rule_id ?? null,
          message: "Dominio inválido para Cloudflare.",
          error:
            "Debes indicar un dominio/subdominio válido (ej. pos.cliente.com) para evitar bloquear toda la zona.",
        };
      }

      const expression = `(http.host eq "${cleanHost}")`;

      nextRules.push({
        ref: ruleRef,
        description: `Taller Gestión — Corte temporal: ${sub.system_name}`.slice(
          0,
          120
        ),
        expression,
        action: "redirect",
        action_parameters: {
          from_value: {
            status_code: 302,
            target_url: {
              value: getSuspendPageUrl(sub.system_name),
            },
            preserve_query_string: false,
          },
        },
        enabled: true,
      });
    }

    // 3. Guardar ruleset actualizado en Cloudflare
    const putRes = await fetch(endpoint, {
      method: "PUT",
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      body: JSON.stringify({
        name: "default",
        description: "Reglas de redirección gestionadas por Taller Gestión",
        rules: nextRules,
      }),
    });

    const putData = (await putRes.json().catch(() => ({}))) as {
      success?: boolean;
      errors?: Array<{ message?: string }>;
      result?: { rules?: CloudflareRule[] };
    };

    if (!putRes.ok || !putData.success) {
      const errMsg =
        putData.errors?.[0]?.message ?? `Cloudflare PUT HTTP ${putRes.status}`;
      return {
        applied: false,
        provider: "cloudflare",
        action,
        ruleId: sub.enforcement_rule_id ?? null,
        message: "No se pudo aplicar la regla en Cloudflare.",
        error: errMsg,
      };
    }

    const savedRule =
      action === "suspend"
        ? putData.result?.rules?.find((r) => r.ref === ruleRef)
        : null;

    return {
      applied: true,
      provider: "cloudflare",
      action,
      ruleId: action === "suspend" ? (savedRule?.id ?? ruleRef) : null,
      message:
        action === "suspend"
          ? `Cloudflare activó redirección a /suspendido para ${sub.enforcement_target || "toda la zona"}.`
          : `Cloudflare eliminó el bloqueo de ${sub.enforcement_target || "la zona"} (servicio en línea).`,
    };
  } catch (err) {
    return {
      applied: false,
      provider: "cloudflare",
      action,
      ruleId: sub.enforcement_rule_id ?? null,
      message: "Error de red conectando con Cloudflare.",
      error: err instanceof Error ? err.message : "Error desconocido",
    };
  }
}

// ============================================================================
// VERCEL: Firewall Custom Rules (/v1/security/firewall/config)
// Funciona en TODOS los planes de Vercel (Hobby, Pro, Enterprise) sin redesplegar.
// Intenta redirección a /suspendido y, si el plan solo permite deny, aplica deny.
// ============================================================================
async function applyVercelEnforcement(
  sub: EnforcementSubscriptionTarget,
  action: "suspend" | "reactivate"
): Promise<EnforcementResult> {
  const token = process.env.VERCEL_API_TOKEN?.trim();
  const projectId = sub.enforcement_target?.trim();
  const teamId =
    sub.enforcement_zone_id?.trim() || process.env.VERCEL_TEAM_ID?.trim() || "";

  if (!token) {
    return {
      applied: false,
      provider: "vercel",
      action,
      ruleId: sub.enforcement_rule_id ?? null,
      message: "VERCEL_API_TOKEN no configurado.",
      error: "Falta VERCEL_API_TOKEN en las variables de entorno.",
    };
  }

  if (!projectId) {
    return {
      applied: false,
      provider: "vercel",
      action,
      ruleId: sub.enforcement_rule_id ?? null,
      message: "Falta el Project ID / nombre de Vercel en la suscripción.",
      error: "Debes indicar el Project ID o nombre del proyecto en Vercel.",
    };
  }

  const query = new URLSearchParams({ projectId });
  if (teamId) query.set("teamId", teamId);
  const endpoint = `https://api.vercel.com/v1/security/firewall/config?${query.toString()}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const ruleName = `Taller Corte: ${sub.system_name}`.slice(0, 140);

  try {
    if (action === "reactivate") {
      let ruleIdToRemove = sub.enforcement_rule_id?.trim() || null;

      // Si no teníamos guardado el ID, lo buscamos por nombre en la config actual
      if (!ruleIdToRemove) {
        const getRes = await fetch(endpoint, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (getRes.ok) {
          const getData = (await getRes.json()) as {
            active?: { rules?: Array<{ id: string; name: string }> };
            rules?: Array<{ id: string; name: string }>;
          };
          const rules = getData.active?.rules ?? getData.rules ?? [];
          const found = rules.find((r) => r.name === ruleName);
          if (found) ruleIdToRemove = found.id;
        }
      }

      if (!ruleIdToRemove) {
        return {
          applied: true,
          provider: "vercel",
          action,
          ruleId: null,
          message: "No había regla activa de corte en Vercel Firewall.",
        };
      }

      const delRes = await fetch(endpoint, {
        method: "PATCH",
        headers,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        body: JSON.stringify({
          action: "rules.remove",
          id: ruleIdToRemove,
          value: null,
        }),
      });

      if (!delRes.ok && delRes.status !== 404) {
        const errData = (await delRes.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        return {
          applied: false,
          provider: "vercel",
          action,
          ruleId: ruleIdToRemove,
          message: "No se pudo eliminar la regla en Vercel Firewall.",
          error: errData.error?.message ?? `Vercel HTTP ${delRes.status}`,
        };
      }

      return {
        applied: true,
        provider: "vercel",
        action,
        ruleId: null,
        message: `Vercel Firewall eliminó el bloqueo del proyecto "${projectId}".`,
      };
    }

    // Acción: SUSPEND (primero intentamos redirect a /suspendido; si falla por plan, usamos deny)
    const buildRulePayload = (mitigate: Record<string, unknown>) => ({
      action: sub.enforcement_rule_id ? "rules.update" : "rules.insert",
      id: sub.enforcement_rule_id || null,
      value: {
        name: ruleName,
        description: `Corte automático desde Taller Gestión (${sub.id.slice(0, 8)})`,
        active: true,
        conditionGroup: [
          {
            conditions: [{ type: "path", op: "pre", value: "/" }],
          },
        ],
        action: { mitigate },
      },
    });

    let patchRes = await fetch(endpoint, {
      method: "PATCH",
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      body: JSON.stringify(
        buildRulePayload({
          action: "redirect",
          redirect: {
            location: getSuspendPageUrl(sub.system_name),
            permanent: false,
          },
        })
      ),
    });

    let usedMode: "redirect" | "deny" = "redirect";

    if (!patchRes.ok) {
      // Fallback universal a deny (403) en planes donde redirect en WAF no esté habilitado
      usedMode = "deny";
      patchRes = await fetch(endpoint, {
        method: "PATCH",
        headers,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        body: JSON.stringify(buildRulePayload({ action: "deny" })),
      });
    }

    const patchData = (await patchRes.json().catch(() => ({}))) as {
      active?: { rules?: Array<{ id: string; name: string }> };
      rules?: Array<{ id: string; name: string }>;
      error?: { message?: string };
    };

    if (!patchRes.ok) {
      return {
        applied: false,
        provider: "vercel",
        action,
        ruleId: sub.enforcement_rule_id ?? null,
        message: "No se pudo crear la regla de corte en Vercel Firewall.",
        error: patchData.error?.message ?? `Vercel HTTP ${patchRes.status}`,
      };
    }

    const rules = patchData.active?.rules ?? patchData.rules ?? [];
    const createdRule = rules.find((r) => r.name === ruleName);

    return {
      applied: true,
      provider: "vercel",
      action,
      ruleId: createdRule?.id ?? sub.enforcement_rule_id ?? null,
      message:
        usedMode === "redirect"
          ? `Vercel Firewall redirigió "${projectId}" a /suspendido.`
          : `Vercel Firewall bloqueó temporalmente "${projectId}" (regla deny).`,
    };
  } catch (err) {
    return {
      applied: false,
      provider: "vercel",
      action,
      ruleId: sub.enforcement_rule_id ?? null,
      message: "Error de red conectando con Vercel API.",
      error: err instanceof Error ? err.message : "Error desconocido",
    };
  }
}

/**
 * Ejecuta el corte o reactivación remota según el proveedor configurado en la suscripción
 * y persiste el resultado (`enforcement_rule_id`, `enforcement_last_sync_at`, `enforcement_last_error`).
 */
export async function enforceSubscriptionAccess(
  supabase: SupabaseClient,
  sub: EnforcementSubscriptionTarget,
  action: "suspend" | "reactivate"
): Promise<EnforcementResult> {
  const provider: EnforcementProvider = sub.enforcement_provider ?? "none";

  if (provider === "none") {
    return {
      applied: false,
      provider: "none",
      action,
      ruleId: null,
      message: "Sin proveedor externo (solo /api/license/status).",
    };
  }

  const result =
    provider === "cloudflare"
      ? await applyCloudflareEnforcement(sub, action)
      : await applyVercelEnforcement(sub, action);

  await supabase
    .from("software_subscriptions")
    .update({
      enforcement_rule_id: result.ruleId,
      enforcement_last_sync_at: new Date().toISOString(),
      enforcement_last_error: result.error ?? null,
    })
    .eq("id", sub.id);

  return result;
}
