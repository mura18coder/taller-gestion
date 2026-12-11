export type RepairWorkStatus =
  | "recibido"
  | "en_revision"
  | "esperando_repuesto"
  | "listo_entrega"
  | "entregado";

export type PaymentStatus = "pendiente" | "parcial" | "pagado";

export type SubscriptionStatus =
  | "active"
  | "due_soon"
  | "past_due"
  | "suspended";

export type BillingCycle = "monthly" | "quarterly" | "semiannual" | "annual";

export type PaymentMethod =
  | "efectivo"
  | "transferencia"
  | "pago_movil"
  | "zelle"
  | "tarjeta"
  | "binance"
  | "otro";

export type NotificationChannel =
  | "telegram_bot"
  | "telegram_manual"
  | "google_calendar";

export type NotificationStatus = "sent" | "failed" | "skipped" | "manual_link";

export type EnforcementProvider = "none" | "cloudflare" | "vercel";

export interface IntakeChecklist {
  forro: boolean;
  sim: boolean;
  sd: boolean;
  cargador: boolean;
  cable: boolean;
  enciende: boolean;
  pantalla_danada: boolean;
  rayones: boolean;
  humedad: boolean;
}

export const DEFAULT_INTAKE_CHECKLIST: IntakeChecklist = {
  forro: false,
  sim: false,
  sd: false,
  cargador: false,
  cable: false,
  enciende: false,
  pantalla_danada: false,
  rayones: false,
  humedad: false,
};

export interface Customer {
  id: string;
  full_name: string;
  phone: string;
  telegram_chat_id: string | null;
  telegram_username: string | null;
  email: string | null;
  document_id: string | null;
  address: string | null;
  notes: string | null;
  repair_orders_count: number;
  total_billed: number;
  total_profit: number;
  pending_balance: number;
  created_at: string;
  updated_at: string;
}

export interface RepairOrder {
  id: string;
  order_number: number;
  customer_id: string;
  device_type: string;
  brand: string;
  model: string;
  serial_imei: string | null;
  reported_issue: string;
  diagnosis: string | null;
  intake_checklist: IntakeChecklist;
  intake_notes: string | null;
  precio_cobrado: number;
  costo_repuesto: number;
  ganancia_neta: number;
  monto_pagado: number;
  saldo_pendiente: number;
  work_status: RepairWorkStatus;
  payment_status: PaymentStatus;
  promised_date: string | null;
  delivered_at: string | null;
  google_calendar_event_id: string | null;
  created_at: string;
  updated_at: string;
  customer?: Pick<
    Customer,
    "id" | "full_name" | "phone" | "telegram_chat_id" | "telegram_username" | "email"
  >;
}

export interface SoftwareSubscription {
  id: string;
  customer_id: string;
  system_name: string;
  license_key: string;
  instance_id: string | null;
  start_date: string;
  monthly_amount: number;
  billing_cycle: BillingCycle;
  next_due_date: string;
  grace_days: number;
  periodos_pendientes: number;
  saldo_pendiente: number;
  status: SubscriptionStatus;
  suspended_at: string | null;
  suspension_reason: string | null;
  last_paid_at: string | null;
  last_period_accrued_for: string | null;
  google_calendar_reminder_event_id: string | null;
  google_calendar_due_event_id: string | null;
  enforcement_provider: EnforcementProvider;
  enforcement_target: string | null;
  enforcement_zone_id: string | null;
  enforcement_rule_id: string | null;
  enforcement_last_sync_at: string | null;
  enforcement_last_error: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  customer?: Pick<
    Customer,
    "id" | "full_name" | "phone" | "telegram_chat_id" | "telegram_username" | "email"
  >;
}

export interface Payment {
  id: string;
  customer_id: string;
  repair_order_id: string | null;
  subscription_id: string | null;
  amount: number;
  discount: number;
  periods_covered: number;
  payment_date: string;
  payment_method: PaymentMethod;
  reference: string | null;
  note: string | null;
  created_at: string;
  customer?: Pick<Customer, "id" | "full_name" | "phone" | "document_id">;
  repair_order?: Pick<RepairOrder, "id" | "order_number" | "brand" | "model"> | null;
  subscription?: Pick<SoftwareSubscription, "id" | "system_name" | "license_key"> | null;
}

export interface NotificationLog {
  id: string;
  customer_id: string | null;
  repair_order_id: string | null;
  subscription_id: string | null;
  channel: NotificationChannel;
  event_type: string;
  dedupe_key: string;
  recipient: string;
  message_body: string | null;
  status: NotificationStatus;
  provider_message_id: string | null;
  error_message: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface DebtorSummary {
  customer_id: string;
  full_name: string;
  phone: string;
  telegram_chat_id: string | null;
  telegram_username: string | null;
  email: string | null;
  document_id: string | null;
  repair_orders_count: number;
  repair_debt: number;
  pending_repairs_count: number;
  subscription_debt: number;
  overdue_subscriptions_count: number;
  total_pending_periods: number;
  total_debt: number;
}

export interface LicenseStatusResponse {
  active: boolean;
  status: "active" | "due_soon" | "past_due" | "suspended" | "not_found";
  message: string;
  next_due_date: string | null;
  grace_days?: number;
  periodos_pendientes?: number;
  system_name?: string;
  checked_at: string;
}
