import { google, type calendar_v3 } from "googleapis";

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

function getCalendarClient(): calendar_v3.Calendar {
  const serviceEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const servicePrivateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY;

  if (serviceEmail && servicePrivateKey) {
    const auth = new google.auth.JWT({
      email: serviceEmail,
      key: servicePrivateKey.replace(/\\n/g, "\n"),
      scopes: ["https://www.googleapis.com/auth/calendar"],
    });
    return google.calendar({ version: "v3", auth });
  }

  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

  if (clientId && clientSecret && refreshToken) {
    const oauth2 = new google.auth.OAuth2(clientId, clientSecret);
    oauth2.setCredentials({ refresh_token: refreshToken });
    return google.calendar({ version: "v3", auth: oauth2 });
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
): calendar_v3.Schema$Event {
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

  const calendarId = process.env.GOOGLE_CALENDAR_ID ?? "primary";
  const calendar = getCalendarClient();
  const requestBody = buildEventResource(input);

  try {
    if (input.eventId) {
      try {
        const updated = await calendar.events.patch({
          calendarId,
          eventId: input.eventId,
          requestBody,
        });
        return {
          ok: true,
          eventId: updated.data.id ?? input.eventId,
          htmlLink: updated.data.htmlLink ?? undefined,
        };
      } catch (patchError: unknown) {
        const status = (patchError as { code?: number })?.code;
        if (status !== 404 && status !== 410) {
          throw patchError;
        }
        // Si fue borrado en Google Calendar, continuamos para crear uno nuevo
      }
    }

    const created = await calendar.events.insert({
      calendarId,
      requestBody,
    });

    return {
      ok: true,
      eventId: created.data.id ?? undefined,
      htmlLink: created.data.htmlLink ?? undefined,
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

  const calendarId = process.env.GOOGLE_CALENDAR_ID ?? "primary";
  const calendar = getCalendarClient();

  try {
    await calendar.events.delete({ calendarId, eventId });
    return { ok: true };
  } catch (err: unknown) {
    const status = (err as { code?: number })?.code;
    if (status === 404 || status === 410) {
      return { ok: true };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Error eliminando evento",
    };
  }
}

/**
 * Sincroniza los dos eventos de agenda de una suscripción de software:
 * 1) Recordatorio previo al vencimiento (3 días antes).
 * 2) Fecha límite de vencimiento / posible corte de servicio (next_due_date + grace_days).
 */
export async function syncSubscriptionCalendarEvents(
  subscription: SubscriptionCalendarSyncInput,
  customer: SubscriptionCalendarCustomer,
  reminderDaysBefore = 3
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
    summary: `[Recordatorio Cobro] ${subscription.system_name} - ${customer.full_name}`,
    description: [
      `Cliente: ${customer.full_name}`,
      `Teléfono: ${customer.phone}`,
      `Sistema: ${subscription.system_name}`,
      `Monto mensual: ${currency} ${subscription.monthly_amount.toFixed(2)}`,
      `Fecha de vencimiento: ${subscription.next_due_date}`,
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
    summary: `[Corte / Vencimiento] ${subscription.system_name} - ${customer.full_name}`,
    description: [
      `ALERTA DE VENCIMIENTO / POSIBLE CORTE DE SERVICIO`,
      `Cliente: ${customer.full_name}`,
      `Teléfono: ${customer.phone}`,
      `Sistema: ${subscription.system_name}`,
      `Vencimiento base: ${subscription.next_due_date} (+ ${subscription.grace_days} días de gracia)`,
      `Monto: ${currency} ${subscription.monthly_amount.toFixed(2)}`,
    ].join("\n"),
    date: cutoffDate,
    startTime: "10:00",
    endTime: "10:30",
    colorId: "11", // Rojo (corte/urgente)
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
      reminderRes.eventId ?? subscription.google_calendar_reminder_event_id ?? null,
    dueEventId: dueRes.eventId ?? subscription.google_calendar_due_event_id ?? null,
    errors,
  };
}
