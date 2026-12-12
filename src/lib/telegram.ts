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
  customerPhone?: string;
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
  /** Mensaje dirigido al administrador (se envía a tu bot de Telegram) */
  message: string;
  /** Mensaje opcional prearmado para el cliente al abrir el enlace manual t.me */
  customerMessage?: string;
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
 * Construye alertas internas en español dirigidas AL ADMINISTRADOR del taller
 * (enviadas directamente a tu chat de Telegram mediante @ReporteTallerGestionBot).
 */
export function buildAdminTelegramAlert(
  eventType: TelegramEventType,
  ctx: TelegramMessageContext
): string {
  const currency =
    ctx.currency ??
    process.env.NEXT_PUBLIC_DEFAULT_CURRENCY ??
    process.env.DEFAULT_CURRENCY ??
    "USD";
  const phoneLine = ctx.customerPhone ? `\n📞 Tel: ${ctx.customerPhone}` : "";

  switch (eventType) {
    case "repair_ready":
      return [
        `🔧 EQUIPO LISTO PARA ENTREGA`,
        `👤 Cliente: ${ctx.customerName}${phoneLine}`,
        `📱 Equipo: ${ctx.deviceLabel ?? "Equipo"} (Orden #${ctx.orderNumber ?? ""})`,
        ctx.amount && ctx.amount > 0
          ? `💰 Saldo pendiente al retirar: ${formatMoney(ctx.amount, currency)}`
          : `✅ Orden totalmente cancelada.`,
      ].join("\n");

    case "payment_reminder":
      return [
        `💳 RECORDATORIO DE COBRO`,
        `👤 Cliente: ${ctx.customerName}${phoneLine}`,
        `💰 Saldo pendiente: ${formatMoney(ctx.amount, currency)}`,
      ].join("\n");

    case "subscription_due_soon":
      return [
        `🔔 PRÓXIMO VENCIMIENTO (SOPORTE / MENSUALIDAD)`,
        `👤 Cliente: ${ctx.customerName}${phoneLine}`,
        `💻 Sistema: ${ctx.systemName ?? "Software"}`,
        `📅 Vence el: ${ctx.dueDate ?? "próximamente"}`,
        `💰 Monto: ${formatMoney(ctx.amount, currency)}`,
      ].join("\n");

    case "subscription_past_due":
      return [
        `⚠️ MENSUALIDAD / SOPORTE VENCIDO (EN GRACIA)`,
        `👤 Cliente: ${ctx.customerName}${phoneLine}`,
        `💻 Sistema: ${ctx.systemName ?? "Software"}`,
        `📅 Venció el: ${ctx.dueDate ?? ""}`,
        `⏳ Fecha límite de corte: ${ctx.cutoffDate ?? "pronto"}`,
        `💰 Deuda: ${formatMoney(ctx.amount, currency)} (${ctx.pendingPeriods ?? 1} periodo(s))`,
      ].join("\n");

    case "subscription_suspended":
      return [
        `🔴 SERVICIO SUSPENDIDO POR MORA`,
        `👤 Cliente: ${ctx.customerName}${phoneLine}`,
        `💻 Sistema: ${ctx.systemName ?? "Software"}`,
        `💰 Saldo vencido: ${formatMoney(ctx.amount, currency)} (${ctx.pendingPeriods ?? 1} periodo(s))`,
        `🔒 /api/license/status ya devuelve active: false.`,
      ].join("\n");

    case "subscription_reactivated":
      return [
        `✅ PAGO RECIBIDO / SERVICIO REACTIVADO`,
        `👤 Cliente: ${ctx.customerName}${phoneLine}`,
        `💻 Sistema: ${ctx.systemName ?? "Software"}`,
        `📅 Próximo vencimiento: ${ctx.dueDate ?? ""}`,
      ].join("\n");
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
      signal: AbortSignal.timeout(10_000),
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
 * Envía una notificación automática AL ADMINISTRADOR por Telegram Bot API
 * con protección anti-duplicados en `notification_logs`.
 * Incluye el enlace manual `https://t.me/...` por si deseas escribirle al cliente.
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
    message: params.customerMessage ?? params.message,
  });

  // Los recordatorios automáticos del bot siempre se envían al administrador
  const adminChatId =
    process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() ||
    process.env.TELEGRAM_DEFAULT_CHAT_ID?.trim() ||
    params.chatId?.trim() ||
    "";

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

  // 2. Enviar alerta al administrador por Telegram Bot API
  const textToSend =
    params.phone || params.username
      ? `${params.message}\n\n📲 Escribir al cliente: ${fallbackUrl}`
      : params.message;

  const result = await sendTelegramBotMessage({
    chatId: adminChatId,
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
    recipient: adminChatId || "admin_sin_chat_id",
    message_body: textToSend,
    status: result.ok ? "sent" : "failed",
    provider_message_id: result.providerMessageId ?? null,
    error_message: result.error ?? null,
    metadata: {
      ...(params.metadata ?? {}),
      sent_to_admin: true,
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
