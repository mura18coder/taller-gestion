import type { SupabaseClient } from "@supabase/supabase-js";

export type TelegramEventType =
  | "repair_ready"
  | "payment_reminder"
  | "subscription_due_soon"
  | "subscription_past_due"
  | "subscription_suspended"
  | "subscription_reactivated";

export interface TelegramMessageContext {
  customerName: string;
  businessName?: string;
  currency?: string;
  // Para reparaciones
  orderNumber?: number;
  deviceLabel?: string;
  // Para deudas / suscripciones
  amount?: number;
  systemName?: string;
  dueDate?: string;
  cutoffDate?: string;
  pendingPeriods?: number;
}

export interface SendTelegramBotParams {
  chatId: string;
  message: string;
  parseMode?: "HTML" | "MarkdownV2";
}

export interface SendTelegramBotResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
  raw?: unknown;
}

export interface NotifyTelegramAndLogParams {
  supabase: SupabaseClient;
  customerId: string;
  chatId?: string | null;
  username?: string | null;
  phone?: string | null;
  eventType: TelegramEventType;
  dedupeKey: string;
  message: string;
  repairOrderId?: string | null;
  subscriptionId?: string | null;
  parseMode?: "HTML" | "MarkdownV2";
  metadata?: Record<string, unknown>;
}

/**
 * Normaliza un nombre de usuario de Telegram quitando '@' y espacios.
 */
export function normalizeTelegramUsername(raw?: string | null): string {
  if (!raw) return "";
  return raw.trim().replace(/^@+/, "").replace(/\s+/g, "");
}

/**
 * Normaliza un número telefónico a solo dígitos con código de país (sin '+')
 * compatible con enlaces https://t.me/+<numero>.
 */
export function normalizeTelegramPhone(
  rawPhone: string,
  defaultCountryCode =
    process.env.NEXT_PUBLIC_TELEGRAM_DEFAULT_COUNTRY_CODE ??
    process.env.TELEGRAM_DEFAULT_COUNTRY_CODE ??
    "58"
): string {
  const digits = rawPhone.replace(/[^\d]/g, "");
  if (!digits) return "";

  const cleaned = digits.startsWith("00") ? digits.slice(2) : digits;

  if (cleaned.startsWith("0") && defaultCountryCode) {
    return `${defaultCountryCode}${cleaned.slice(1)}`;
  }

  if (
    cleaned.length <= 10 &&
    defaultCountryCode &&
    !cleaned.startsWith(defaultCountryCode)
  ) {
    return `${defaultCountryCode}${cleaned}`;
  }

  return cleaned;
}

function formatMoney(amount = 0, currency = "USD"): string {
  return `${currency} ${amount.toFixed(2)}`;
}

/**
 * Construye mensajes dinámicos en español para notificaciones automáticas o enlace t.me.
 */
export function buildTelegramMessage(
  eventType: TelegramEventType,
  ctx: TelegramMessageContext
): string {
  const business =
    ctx.businessName ??
    process.env.NEXT_PUBLIC_BUSINESS_NAME ??
    "Taller Técnico & Soporte";
  const currency =
    ctx.currency ??
    process.env.NEXT_PUBLIC_DEFAULT_CURRENCY ??
    process.env.DEFAULT_CURRENCY ??
    "USD";

  switch (eventType) {
    case "repair_ready": {
      const saldoText =
        ctx.amount && ctx.amount > 0
          ? ` Saldo pendiente al retirar: ${formatMoney(ctx.amount, currency)}.`
          : " Su orden se encuentra totalmente cancelada.";
      return `Hola ${ctx.customerName}, le escribimos de ${business}. Su equipo ${ctx.deviceLabel ?? ""} (Orden #${ctx.orderNumber ?? ""}) ya está listo para entrega.${saldoText} ¡Le esperamos!`;
    }

    case "payment_reminder":
      return `Hola ${ctx.customerName}, le saludamos de ${business}. Le recordamos amablemente que mantiene un saldo pendiente de ${formatMoney(ctx.amount, currency)}. Agradecemos nos indique cuándo podrá realizar el pago o abono. ¡Gracias!`;

    case "subscription_due_soon":
      return `Hola ${ctx.customerName}, le saludamos de ${business}. Le recordamos que la mensualidad de su sistema "${ctx.systemName ?? "Software"}" por ${formatMoney(ctx.amount, currency)} vence el ${ctx.dueDate ?? "próximamente"}. Por favor envíe su comprobante al realizar el pago para mantener su servicio activo sin interrupciones.`;

    case "subscription_past_due":
      return `Hola ${ctx.customerName}, le informamos de ${business} que la renovación de "${ctx.systemName ?? "Software"}" (${ctx.pendingPeriods ?? 1} periodo(s) pendiente(s), saldo ${formatMoney(ctx.amount, currency)}) venció el ${ctx.dueDate ?? ""}. Su fecha límite de gracia antes del corte automático es el ${ctx.cutoffDate ?? "próximo día hábil"}.`;

    case "subscription_suspended":
      return `Hola ${ctx.customerName}, le notificamos de ${business} que el servicio "${ctx.systemName ?? "Software"}" ha sido SUSPENDIDO temporalmente por falta de pago (${ctx.pendingPeriods ?? 1} periodo(s), saldo ${formatMoney(ctx.amount, currency)}). Al registrar su pago reactivaremos el acceso de inmediato.`;

    case "subscription_reactivated":
      return `Hola ${ctx.customerName}, confirmamos la recepción de su pago en ${business}. Su sistema "${ctx.systemName ?? "Software"}" ha sido REACTIVADO exitosamente. Próxima fecha de vencimiento: ${ctx.dueDate ?? ""}. ¡Gracias por su preferencia!`;
  }
}

/**
 * Genera el enlace de respaldo manual https://t.me/... con mensaje prearmado.
 * Prioriza @usuario de Telegram y, si no existe, usa el teléfono internacional (+codigo).
 */
export function buildTelegramUrl(params: {
  username?: string | null;
  phone?: string | null;
  message: string;
  defaultCountryCode?: string;
}): string {
  const cleanUser = normalizeTelegramUsername(params.username);
  if (cleanUser) {
    return `https://t.me/${cleanUser}?text=${encodeURIComponent(params.message)}`;
  }

  if (params.phone) {
    const normalizedPhone = normalizeTelegramPhone(
      params.phone,
      params.defaultCountryCode
    );
    if (normalizedPhone) {
      return `https://t.me/+${normalizedPhone}?text=${encodeURIComponent(params.message)}`;
    }
  }

  return `https://t.me/share/url?text=${encodeURIComponent(params.message)}`;
}

/**
 * Verifica si el token del Bot de Telegram está configurado.
 */
export function isTelegramBotConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

/**
 * Envía un mensaje vía Telegram Bot API (`sendMessage`).
 */
export async function sendTelegramBotMessage(
  params: SendTelegramBotParams
): Promise<SendTelegramBotResult> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;

  if (!botToken) {
    return {
      ok: false,
      error: "Telegram Bot API no configurada (falta TELEGRAM_BOT_TOKEN).",
    };
  }

  const chatId = params.chatId.trim();
  if (!chatId) {
    return {
      ok: false,
      error: "El cliente no tiene telegram_chat_id configurado.",
    };
  }

  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;

  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text: params.message,
    disable_web_page_preview: true,
  };

  if (params.parseMode) {
    payload.parse_mode = params.parseMode;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const data = (await response.json()) as {
      ok?: boolean;
      result?: { message_id?: number };
      description?: string;
      error_code?: number;
    };

    if (!response.ok || !data.ok) {
      return {
        ok: false,
        error: data.description ?? `HTTP ${response.status}`,
        raw: data,
      };
    }

    return {
      ok: true,
      providerMessageId:
        data.result?.message_id !== undefined
          ? String(data.result.message_id)
          : undefined,
      raw: data,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Error de red en Telegram Bot API",
    };
  }
}

/**
 * Envía una notificación por Telegram Bot API con protección anti-duplicados en `notification_logs`.
 * Si el cliente aún no tiene `telegram_chat_id`, opcionalmente usa `TELEGRAM_DEFAULT_CHAT_ID`
 * (ej. chat/grupo interno del taller) o deja registrado el enlace manual `https://t.me/...`.
 */
export async function sendTelegramWithDedupe(
  params: NotifyTelegramAndLogParams
): Promise<{
  status: "sent" | "skipped" | "failed";
  providerMessageId?: string;
  fallbackUrl: string;
  error?: string;
}> {
  const fallbackUrl = buildTelegramUrl({
    username: params.username,
    phone: params.phone,
    message: params.message,
  });

  const targetChatId =
    params.chatId?.trim() || process.env.TELEGRAM_DEFAULT_CHAT_ID?.trim() || "";
  const routedToDefaultChat =
    !params.chatId?.trim() && Boolean(process.env.TELEGRAM_DEFAULT_CHAT_ID?.trim());

  // 1. Verificar si ya fue enviado para el mismo evento/día
  const { data: existing } = await params.supabase
    .from("notification_logs")
    .select("id")
    .eq("dedupe_key", params.dedupeKey)
    .in("status", ["sent", "skipped"])
    .maybeSingle();

  if (existing) {
    return { status: "skipped", fallbackUrl };
  }

  // 2. Enviar por Telegram Bot API
  const textToSend = routedToDefaultChat
    ? `[Aviso automático · Sin chat_id directo]\n${params.message}\n\nContacto directo: ${fallbackUrl}`
    : params.message;

  const result = await sendTelegramBotMessage({
    chatId: targetChatId,
    message: textToSend,
    parseMode: params.parseMode,
  });

  // 3. Registrar resultado en notification_logs
  await params.supabase.from("notification_logs").insert({
    customer_id: params.customerId,
    repair_order_id: params.repairOrderId ?? null,
    subscription_id: params.subscriptionId ?? null,
    channel: "telegram_bot",
    event_type: params.eventType,
    dedupe_key: params.dedupeKey,
    recipient:
      targetChatId ||
      normalizeTelegramUsername(params.username) ||
      params.phone ||
      "sin_destino",
    message_body: textToSend,
    status: result.ok ? "sent" : "failed",
    provider_message_id: result.providerMessageId ?? null,
    error_message: result.error ?? null,
    metadata: {
      ...(params.metadata ?? {}),
      routed_to_default_chat: routedToDefaultChat,
      fallback_telegram_url: fallbackUrl,
    },
  });

  return {
    status: result.ok ? "sent" : "failed",
    providerMessageId: result.providerMessageId,
    fallbackUrl,
    error: result.error,
  };
}
