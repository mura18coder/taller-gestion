/**
 * Cliente ligero de Google Calendar API v3 usando WebCrypto + fetch.
 * Compatible con Cloudflare Workers, Vercel y Node.js sin depender de `googleapis`.
 */

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar";
const FETCH_TIMEOUT_MS = 10_000;

interface GoogleCalendarEventBody {
  summary: string;
  description: string;
  colorId?: string;
  start: { dateTime: string; timeZone: string } | { date: string };
  end: { dateTime: string; timeZone: string } | { date: string };
  reminders: {
    useDefault: boolean;
    overrides: Array<{ method: string; minutes: number }>;
  };
  extendedProperties?: { private: Record<string, string> };
}

interface GoogleCalendarEventResponse {
  id?: string;
  htmlLink?: string;
  error?: { code?: number; message?: string };
}

export interface CalendarEventInput {
  eventId?: string | null;
  summary: string;
  description: string;
  /** Fecha en formato YYYY-MM-DD */
  date: string;
  /** Hora local HH:mm (opcional; si se omite se crea como evento de día completo) */
  startTime?: string;
  endTime?: string;
  timeZone?: string;
  colorId?: string;
  extendedProperties?: Record<string, string>;
}

export interface UpsertCalendarEventResult {
  ok: boolean;
  eventId?: string;
  htmlLink?: string;
  error?: string;
}

export interface SubscriptionCalendarSyncInput {
  id: string;
  system_name: string;
  monthly_amount: number;
  next_due_date: string; // YYYY-MM-DD
  grace_days: number;
  status: string;
  google_calendar_reminder_event_id?: string | null;
  google_calendar_due_event_id?: string | null;
}

export interface SubscriptionCalendarCustomer {
  id: string;
  full_name: string;
  phone: string;
}

let cachedToken: { accessToken: string; expiresAt: number } | null = null;

/**
 * Verifica si hay credenciales de Service Account u OAuth 2.0 configuradas.
 */
export function isGoogleCalendarConfigured(): boolean {
  const hasServiceAccount = Boolean(
    process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
      process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  );
  const hasOAuth = Boolean(
    process.env.GOOGLE_OAUTH_CLIENT_ID &&
      process.env.GOOGLE_OAUTH_CLIENT_SECRET &&
      process.env.GOOGLE_OAUTH_REFRESH_TOKEN
  );
  return hasServiceAccount || hasOAuth;
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function base64UrlEncode(input: string | Uint8Array): string {
  const bytes =
    typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function createServiceAccountJwt(
  email: string,
  privateKeyPem: string
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: email,
      scope: CALENDAR_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })
  );

  const signingInput = `${header}.${payload}`;
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signatureBuffer = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );

  const signature = base64UrlEncode(new Uint8Array(signatureBuffer));
  return `${signingInput}.${signature}`;
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.accessToken;
  }

  const serviceEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const servicePrivateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;

  if (serviceEmail && servicePrivateKey) {
    const assertion = await createServiceAccountJwt(
      serviceEmail,
      servicePrivateKey
    );
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    });

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };

    if (!res.ok || !data.access_token) {
      throw new Error(
        data.error_description ??
          data.error ??
          `Google OAuth token error (${res.status})`
      );
    }

    cachedToken = {
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return cachedToken.accessToken;
  }

  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

  if (clientId && clientSecret && refreshToken) {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });

    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };

    if (!res.ok || !data.access_token) {
      throw new Error(
        data.error_description ??
          data.error ??
          `Google OAuth refresh error (${res.status})`
      );
    }

    cachedToken = {
      accessToken: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return cachedToken.accessToken;
  }

  throw new Error(
    "Google Calendar API no configurada: define Service Account u OAuth 2.0 en .env"
  );
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function buildEventResource(
  input: CalendarEventInput
): GoogleCalendarEventBody {
  const timeZone =
    input.timeZone ?? process.env.DEFAULT_TIMEZONE ?? "America/Caracas";

  const isTimed = Boolean(input.startTime && input.endTime);

  return {
    summary: input.summary,
    description: input.description,
    colorId: input.colorId,
    start: isTimed
      ? { dateTime: `${input.date}T${input.startTime}:00`, timeZone }
      : { date: input.date },
    end: isTimed
      ? { dateTime: `${input.date}T${input.endTime}:00`, timeZone }
      : { date: addDaysToIsoDate(input.date, 1) },
    reminders: {
      useDefault: false,
      overrides: [
        { method: "popup", minutes: 60 },
        { method: "email", minutes: 24 * 60 },
      ],
    },
    extendedProperties: input.extendedProperties
      ? { private: input.extendedProperties }
      : undefined,
  };
}

/**
 * Crea o actualiza un evento en Google Calendar.
 * Si el `eventId` previo fue borrado manualmente (404/410), lo recrea automáticamente.
 */
export async function upsertCalendarEvent(
  input: CalendarEventInput
): Promise<UpsertCalendarEventResult> {
  if (!isGoogleCalendarConfigured()) {
    return { ok: false, error: "Google Calendar no configurado." };
  }

  const calendarId = encodeURIComponent(
    process.env.GOOGLE_CALENDAR_ID ?? "primary"
  );
  const requestBody = buildEventResource(input);

  try {
    const accessToken = await getAccessToken();

    if (input.eventId) {
      const patchRes = await fetch(
        `${GOOGLE_CALENDAR_API}/calendars/${calendarId}/events/${encodeURIComponent(
          input.eventId
        )}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        }
      );

      if (patchRes.ok) {
        const updated = (await patchRes.json()) as GoogleCalendarEventResponse;
        return {
          ok: true,
          eventId: updated.id ?? input.eventId,
          htmlLink: updated.htmlLink ?? undefined,
        };
      }

      if (patchRes.status !== 404 && patchRes.status !== 410) {
        const errBody = (await patchRes.json().catch(() => ({}))) as GoogleCalendarEventResponse;
        throw new Error(
          errBody.error?.message ??
            `Google Calendar PATCH error (${patchRes.status})`
        );
      }
      // Si fue borrado en Google Calendar (404/410), continuamos para crear uno nuevo
    }

    const insertRes = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/${calendarId}/events`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }
    );

    const created = (await insertRes.json().catch(() => ({}))) as GoogleCalendarEventResponse;
    if (!insertRes.ok) {
      throw new Error(
        created.error?.message ??
          `Google Calendar INSERT error (${insertRes.status})`
      );
    }

    return {
      ok: true,
      eventId: created.id ?? undefined,
      htmlLink: created.htmlLink ?? undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Error al sincronizar evento en Google Calendar",
    };
  }
}

/**
 * Elimina un evento de Google Calendar de forma idempotente.
 */
export async function deleteCalendarEvent(
  eventId?: string | null
): Promise<{ ok: boolean; error?: string }> {
  if (!eventId || !isGoogleCalendarConfigured()) {
    return { ok: true };
  }

  const calendarId = encodeURIComponent(
    process.env.GOOGLE_CALENDAR_ID ?? "primary"
  );

  try {
    const accessToken = await getAccessToken();
    const res = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/${calendarId}/events/${encodeURIComponent(
        eventId
      )}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }
    );

    if (res.ok || res.status === 404 || res.status === 410) {
      return { ok: true };
    }

    const errBody = (await res.json().catch(() => ({}))) as GoogleCalendarEventResponse;
    return {
      ok: false,
      error:
        errBody.error?.message ?? `Google Calendar DELETE error (${res.status})`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Error eliminando evento",
    };
  }
}

/**
 * Sincroniza los dos eventos de agenda de una suscripción de software:
 * 1) Recordatorio previo al vencimiento (5 días antes).
 * 2) Día de corte de servicio (next_due_date + grace_days).
 */
export async function syncSubscriptionCalendarEvents(
  subscription: SubscriptionCalendarSyncInput,
  customer: SubscriptionCalendarCustomer,
  reminderDaysBefore = 5
): Promise<{
  reminderEventId: string | null;
  dueEventId: string | null;
  errors: string[];
}> {
  const errors: string[] = [];
  const currency = process.env.DEFAULT_CURRENCY ?? "USD";

  const reminderDate = addDaysToIsoDate(
    subscription.next_due_date,
    -reminderDaysBefore
  );
  const cutoffDate = addDaysToIsoDate(
    subscription.next_due_date,
    subscription.grace_days
  );

  const reminderRes = await upsertCalendarEvent({
    eventId: subscription.google_calendar_reminder_event_id,
    summary: `[Recordatorio ${reminderDaysBefore}d] Soporte/Mensualidad: ${subscription.system_name} - ${customer.full_name}`,
    description: [
      `RECORDATORIO PREVIO DE VENCIMIENTO (${reminderDaysBefore} DÍAS ANTES)`,
      `Cliente: ${customer.full_name}`,
      `Teléfono: ${customer.phone}`,
      `Sistema / Soporte: ${subscription.system_name}`,
      `Monto: ${currency} ${subscription.monthly_amount.toFixed(2)}`,
      `Fecha de vencimiento: ${subscription.next_due_date}`,
      `Día de corte (+${subscription.grace_days}d gracia): ${cutoffDate}`,
      `Estado actual: ${subscription.status}`,
    ].join("\n"),
    date: reminderDate,
    startTime: "09:00",
    endTime: "09:30",
    colorId: "5", // Amarillo (recordatorio)
    extendedProperties: {
      subscriptionId: subscription.id,
      customerId: customer.id,
      kind: "subscription_reminder",
    },
  });

  if (!reminderRes.ok && reminderRes.error) {
    errors.push(`Reminder: ${reminderRes.error}`);
  }

  const dueRes = await upsertCalendarEvent({
    eventId: subscription.google_calendar_due_event_id,
    summary: `[DÍA DE CORTE] Soporte/Mensualidad: ${subscription.system_name} - ${customer.full_name}`,
    description: [
      `DÍA DE CORTE DE SERVICIO / MENSUALIDAD Y SOPORTE`,
      `Cliente: ${customer.full_name}`,
      `Teléfono: ${customer.phone}`,
      `Sistema / Soporte: ${subscription.system_name}`,
      `Vencimiento base: ${subscription.next_due_date}`,
      `Día de corte (+${subscription.grace_days} días de gracia): ${cutoffDate}`,
      `Monto: ${currency} ${subscription.monthly_amount.toFixed(2)}`,
      `Estado actual: ${subscription.status}`,
    ].join("\n"),
    date: cutoffDate,
    startTime: "09:00",
    endTime: "09:30",
    colorId: "11", // Rojo (día de corte)
    extendedProperties: {
      subscriptionId: subscription.id,
      customerId: customer.id,
      kind: "subscription_cutoff",
    },
  });

  if (!dueRes.ok && dueRes.error) {
    errors.push(`Cutoff: ${dueRes.error}`);
  }

  return {
    reminderEventId:
      reminderRes.eventId ??
      subscription.google_calendar_reminder_event_id ??
      null,
    dueEventId:
      dueRes.eventId ?? subscription.google_calendar_due_event_id ?? null,
    errors,
  };
}

/**
 * Sincroniza la fecha estimada de entrega de una orden de reparación en Google Calendar.
 */
export async function syncRepairOrderCalendarEvent(
  order: {
    id: string;
    order_number: number;
    brand: string;
    model: string;
    reported_issue: string;
    promised_date: string;
    saldo_pendiente: number;
    google_calendar_event_id?: string | null;
  },
  customer: SubscriptionCalendarCustomer
): Promise<{ eventId: string | null; error?: string }> {
  const currency = process.env.DEFAULT_CURRENCY ?? "USD";
  const dateOnly = order.promised_date.slice(0, 10);

  const res = await upsertCalendarEvent({
    eventId: order.google_calendar_event_id,
    summary: `[Entrega Taller #${order.order_number}] ${order.brand} ${order.model} - ${customer.full_name}`,
    description: [
      `ENTREGA ESTIMADA DE REPARACIÓN`,
      `Orden: #${order.order_number}`,
      `Cliente: ${customer.full_name}`,
      `Teléfono: ${customer.phone}`,
      `Equipo: ${order.brand} ${order.model}`,
      `Falla: ${order.reported_issue}`,
      `Saldo pendiente: ${currency} ${Number(order.saldo_pendiente).toFixed(2)}`,
    ].join("\n"),
    date: dateOnly,
    startTime: "10:00",
    endTime: "10:30",
    colorId: "9", // Azul (taller)
    extendedProperties: {
      repairOrderId: order.id,
      customerId: customer.id,
      kind: "repair_delivery",
    },
  });

  return {
    eventId: res.eventId ?? order.google_calendar_event_id ?? null,
    error: res.ok ? undefined : res.error,
  };
}
