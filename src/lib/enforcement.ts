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

// ============================================================================
// CLOUDFLARE: Workers Routes (/zones/{zoneId}/workers/routes)
// Mantiene la URL del cliente, devuelve HTTP 503 (amigable con SEO) y es atómico.
// Requiere permiso de token: Zone -> Workers Routes -> Edit
// ============================================================================
interface CloudflareWorkerRoute {
  id: string;
  pattern: string;
  script?: string;
}

function buildWorkerRoutePattern(rawTarget: string): string | null {
  const cleaned = rawTarget
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/\*?$/, "")
    .replace(/\/.*$/, "")
    .toLowerCase();

  // Acepta dominio limpio (cliente.com / pos.cliente.com) o con comodín (*cliente.com)
  const hostWithoutWildcard = cleaned.replace(/^\*\.?/, "");
  if (!hostWithoutWildcard || !HOSTNAME_REGEX.test(hostWithoutWildcard)) {
    return null;
  }

  // Si ya trae '*' lo respetamos; si es dominio raíz (2 etiquetas ej. ejemplo.com) usamos *ejemplo.com/* para cubrir apex + www
  if (cleaned.startsWith("*")) {
    return `${cleaned}/*`;
  }
  const labels = hostWithoutWildcard.split(".");
  return labels.length === 2 ? `*${hostWithoutWildcard}/*` : `${hostWithoutWildcard}/*`;
}

async function applyCloudflareEnforcement(
  sub: EnforcementSubscriptionTarget,
  action: "suspend" | "reactivate"
): Promise<EnforcementResult> {
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const zoneId = sub.enforcement_zone_id?.trim();
  const workerName =
    process.env.CLOUDFLARE_MAINTENANCE_WORKER?.trim() ||
    "mantenimiento-clientes";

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

  const baseEndpoint = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/workers/routes`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  try {
    if (action === "reactivate") {
      let routeIdToDelete = sub.enforcement_rule_id?.trim() || null;

      // Si no había ID guardado, buscamos la ruta por patrón + script
      if (!routeIdToDelete && sub.enforcement_target) {
        const expectedPattern = buildWorkerRoutePattern(sub.enforcement_target);
        if (expectedPattern) {
          const listRes = await fetch(baseEndpoint, {
            method: "GET",
            headers,
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (listRes.ok) {
            const listData = (await listRes.json()) as {
              result?: CloudflareWorkerRoute[];
            };
            const found = (listData.result ?? []).find(
              (r) => r.pattern === expectedPattern && r.script === workerName
            );
            if (found) routeIdToDelete = found.id;
          }
        }
      }

      if (!routeIdToDelete) {
        return {
          applied: true,
          provider: "cloudflare",
          action,
          ruleId: null,
          message: "No había ruta de mantenimiento activa en Cloudflare.",
        };
      }

      const delRes = await fetch(
        `${baseEndpoint}/${encodeURIComponent(routeIdToDelete)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        }
      );

      if (!delRes.ok && delRes.status !== 404) {
        const errData = (await delRes.json().catch(() => ({}))) as {
          errors?: Array<{ message?: string }>;
        };
        return {
          applied: false,
          provider: "cloudflare",
          action,
          ruleId: routeIdToDelete,
          message: "No se pudo eliminar la ruta del Worker en Cloudflare.",
          error:
            errData.errors?.[0]?.message ??
            `Cloudflare DELETE HTTP ${delRes.status}`,
        };
      }

      return {
        applied: true,
        provider: "cloudflare",
        action,
        ruleId: null,
        message: `Cloudflare eliminó la ruta de mantenimiento (${sub.enforcement_target || routeIdToDelete}); sitio activo.`,
      };
    }

    // Acción: SUSPEND -> Crear ruta de Worker (idempotente)
    const pattern = sub.enforcement_target
      ? buildWorkerRoutePattern(sub.enforcement_target)
      : null;

    if (!pattern) {
      return {
        applied: false,
        provider: "cloudflare",
        action,
        ruleId: sub.enforcement_rule_id ?? null,
        message: "Dominio inválido para Cloudflare Worker Route.",
        error:
          "Debes indicar un dominio válido (ej. evpsculptbodyspa.com o pos.cliente.com).",
      };
    }

    // Verificar si ya existe la ruta para evitar duplicados
    const listRes = await fetch(baseEndpoint, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (listRes.ok) {
      const listData = (await listRes.json()) as {
        result?: CloudflareWorkerRoute[];
      };
      const existing = (listData.result ?? []).find(
        (r) => r.pattern === pattern && r.script === workerName
      );
      if (existing) {
        return {
          applied: true,
          provider: "cloudflare",
          action,
          ruleId: existing.id,
          message: `Cloudflare Worker "${workerName}" ya estaba activo en ${pattern} (HTTP 503).`,
        };
      }
    }

    const postRes = await fetch(baseEndpoint, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      body: JSON.stringify({
        pattern,
        script: workerName,
      }),
    });

    const postData = (await postRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: { id?: string };
      errors?: Array<{ message?: string }>;
    };

    if (!postRes.ok || !postData.success || !postData.result?.id) {
      return {
        applied: false,
        provider: "cloudflare",
        action,
        ruleId: sub.enforcement_rule_id ?? null,
        message: "No se pudo crear la ruta del Worker en Cloudflare.",
        error:
          postData.errors?.[0]?.message ??
          `Cloudflare POST HTTP ${postRes.status}`,
      };
    }

    return {
      applied: true,
      provider: "cloudflare",
      action,
      ruleId: postData.result.id,
      message: `Cloudflare Worker "${workerName}" activado en ${pattern} (HTTP 503).`,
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
