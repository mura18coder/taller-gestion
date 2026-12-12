-- ============================================================================
-- Sistema Integral de Gestión de Taller Técnico, Cuentas por Cobrar
-- y Renovación de Software/Soportes
-- Target: PostgreSQL 15+ / Supabase
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ----------------------------------------------------------------------------
-- 1. TIPOS ENUM
-- ----------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE repair_work_status AS ENUM (
    'recibido',
    'en_revision',
    'esperando_repuesto',
    'listo_entrega',
    'entregado'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_status_type AS ENUM (
    'pendiente',
    'parcial',
    'pagado'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE subscription_status_type AS ENUM (
    'active',
    'due_soon',
    'past_due',
    'suspended'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE billing_cycle_type AS ENUM (
    'monthly',
    'quarterly',
    'semiannual',
    'annual'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE payment_method_type AS ENUM (
    'efectivo',
    'transferencia',
    'pago_movil',
    'zelle',
    'tarjeta',
    'binance',
    'otro'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_channel_type AS ENUM (
    'telegram_bot',
    'telegram_manual',
    'google_calendar'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE notification_status_type AS ENUM (
    'sent',
    'failed',
    'skipped',
    'manual_link'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE enforcement_provider_type AS ENUM (
    'none',
    'cloudflare',
    'vercel'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 2. TABLA: customers
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL, -- Formato internacional recomendado: +584121234567
  telegram_chat_id TEXT, -- Chat ID numérico de Telegram (obtenido cuando el cliente inicia el bot)
  telegram_username TEXT, -- Usuario de Telegram opcional sin @ (para enlace directo https://t.me/usuario)
  email TEXT,
  document_id TEXT, -- Cédula / DNI / RIF / NIT
  address TEXT,
  notes TEXT,

  -- Métricas mantenidas automáticamente por triggers para consultas rápidas
  repair_orders_count INTEGER NOT NULL DEFAULT 0,
  total_billed NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  total_profit NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  pending_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_full_name ON public.customers (full_name);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers (phone);
CREATE INDEX IF NOT EXISTS idx_customers_telegram_chat_id ON public.customers (telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_document_id ON public.customers (document_id);
CREATE INDEX IF NOT EXISTS idx_customers_pending_balance ON public.customers (pending_balance) WHERE pending_balance > 0;
CREATE INDEX IF NOT EXISTS idx_customers_repair_count ON public.customers (repair_orders_count DESC);

-- ----------------------------------------------------------------------------
-- 3. TABLA: repair_orders
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.repair_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number BIGSERIAL UNIQUE NOT NULL,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,

  -- Datos del equipo
  device_type TEXT NOT NULL, -- telefono, pc_laptop, electronico, impresora, etc.
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  serial_imei TEXT,
  reported_issue TEXT NOT NULL,
  diagnosis TEXT,

  -- Recepción del equipo
  intake_checklist JSONB NOT NULL DEFAULT '{
    "forro": false,
    "sim": false,
    "sd": false,
    "cargador": false,
    "cable": false,
    "enciende": false,
    "pantalla_danada": false,
    "rayones": false,
    "humedad": false
  }'::jsonb,
  intake_notes TEXT, -- Textarea de observación de ingreso

  -- Finanzas de la orden
  precio_cobrado NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (precio_cobrado >= 0),
  costo_repuesto NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (costo_repuesto >= 0),
  ganancia_neta NUMERIC(12, 2) GENERATED ALWAYS AS (precio_cobrado - costo_repuesto) STORED,
  monto_pagado NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (monto_pagado >= 0),
  saldo_pendiente NUMERIC(12, 2) GENERATED ALWAYS AS (GREATEST(precio_cobrado - monto_pagado, 0)) STORED,

  -- Estados
  work_status repair_work_status NOT NULL DEFAULT 'recibido',
  payment_status payment_status_type NOT NULL DEFAULT 'pendiente',

  -- Agenda y entrega
  promised_date TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  google_calendar_event_id TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_repair_orders_customer_id ON public.repair_orders (customer_id);
CREATE INDEX IF NOT EXISTS idx_repair_orders_work_status ON public.repair_orders (work_status);
CREATE INDEX IF NOT EXISTS idx_repair_orders_payment_status ON public.repair_orders (payment_status);
CREATE INDEX IF NOT EXISTS idx_repair_orders_saldo ON public.repair_orders (saldo_pendiente) WHERE saldo_pendiente > 0;
CREATE INDEX IF NOT EXISTS idx_repair_orders_checklist_gin ON public.repair_orders USING GIN (intake_checklist);

-- ----------------------------------------------------------------------------
-- 4. TABLA: software_subscriptions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.software_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,

  system_name TEXT NOT NULL,
  license_key TEXT NOT NULL UNIQUE DEFAULT ('LIC-' || UPPER(ENCODE(extensions.gen_random_bytes(12), 'hex'))),
  instance_id TEXT UNIQUE,

  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  monthly_amount NUMERIC(12, 2) NOT NULL CHECK (monthly_amount >= 0),
  billing_cycle billing_cycle_type NOT NULL DEFAULT 'monthly',
  next_due_date DATE NOT NULL,
  grace_days INTEGER NOT NULL DEFAULT 5 CHECK (grace_days >= 0),

  periodos_pendientes INTEGER NOT NULL DEFAULT 0 CHECK (periodos_pendientes >= 0),
  saldo_pendiente NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (saldo_pendiente >= 0),

  status subscription_status_type NOT NULL DEFAULT 'active',
  suspended_at TIMESTAMPTZ,
  suspension_reason TEXT,
  last_paid_at TIMESTAMPTZ,
  last_period_accrued_for DATE, -- Evita duplicar cargos del mismo periodo en el cron

  -- Sincronización con Google Calendar
  google_calendar_reminder_event_id TEXT,
  google_calendar_due_event_id TEXT,

  -- Corte remoto automático (Cloudflare / Vercel)
  enforcement_provider enforcement_provider_type NOT NULL DEFAULT 'none',
  enforcement_target TEXT,
  enforcement_zone_id TEXT,
  enforcement_rule_id TEXT,
  enforcement_last_sync_at TIMESTAMPTZ,
  enforcement_last_error TEXT,

  notes TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_customer_id ON public.software_subscriptions (customer_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_license_key ON public.software_subscriptions (license_key);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON public.software_subscriptions (status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_next_due_date ON public.software_subscriptions (next_due_date);
CREATE INDEX IF NOT EXISTS idx_subscriptions_saldo ON public.software_subscriptions (saldo_pendiente) WHERE saldo_pendiente > 0;

-- ----------------------------------------------------------------------------
-- 5. TABLA: payments (Abonos y pagos totales para reparaciones o suscripciones)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  repair_order_id UUID REFERENCES public.repair_orders(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES public.software_subscriptions(id) ON DELETE CASCADE,

  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (discount >= 0),
  periods_covered INTEGER NOT NULL DEFAULT 1 CHECK (periods_covered >= 1),
  previous_next_due_date DATE,
  previous_status subscription_status_type,
  payment_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payment_method payment_method_type NOT NULL DEFAULT 'efectivo',
  reference TEXT,
  note TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT payments_total_credit_positive CHECK ((amount + discount) > 0),

  -- Un pago debe pertenecer exactamente a una orden de reparación O a una suscripción
  CONSTRAINT chk_payment_single_target CHECK (
    ((repair_order_id IS NOT NULL)::INT + (subscription_id IS NOT NULL)::INT) = 1
  )
);

CREATE INDEX IF NOT EXISTS idx_payments_customer_id ON public.payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_repair_order_id ON public.payments (repair_order_id);
CREATE INDEX IF NOT EXISTS idx_payments_subscription_id ON public.payments (subscription_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON public.payments (payment_date DESC);

-- ----------------------------------------------------------------------------
-- 6. TABLA: notification_logs (Auditoría y anti-duplicado de Telegram / Calendar)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  repair_order_id UUID REFERENCES public.repair_orders(id) ON DELETE SET NULL,
  subscription_id UUID REFERENCES public.software_subscriptions(id) ON DELETE SET NULL,

  channel notification_channel_type NOT NULL,
  event_type TEXT NOT NULL, -- ej: repair_ready, renewal_due_soon, renewal_past_due, service_suspended
  dedupe_key TEXT NOT NULL, -- ej: telegram_bot:sub:<uuid>:past_due:2026-12-10
  recipient TEXT NOT NULL,
  message_body TEXT,

  status notification_status_type NOT NULL DEFAULT 'sent',
  provider_message_id TEXT,
  error_message TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índice único parcial: evita duplicados exitosos o en curso para el mismo evento/día
CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_logs_dedupe_sent
  ON public.notification_logs (dedupe_key)
  WHERE status IN ('sent', 'skipped');

CREATE INDEX IF NOT EXISTS idx_notification_logs_customer_id ON public.notification_logs (customer_id);
CREATE INDEX IF NOT EXISTS idx_notification_logs_repair_order_id ON public.notification_logs (repair_order_id) WHERE repair_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_logs_subscription_id ON public.notification_logs (subscription_id) WHERE subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_logs_created_at ON public.notification_logs (created_at DESC);

-- ----------------------------------------------------------------------------
-- 7. FUNCIONES Y TRIGGERS DE NEGOCIO
-- ----------------------------------------------------------------------------

-- 7.1 Actualización automática de updated_at
CREATE OR REPLACE FUNCTION public.fn_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_repair_orders_updated_at ON public.repair_orders;
CREATE TRIGGER trg_repair_orders_updated_at
  BEFORE UPDATE ON public.repair_orders
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();

DROP TRIGGER IF EXISTS trg_subscriptions_updated_at ON public.software_subscriptions;
CREATE TRIGGER trg_subscriptions_updated_at
  BEFORE UPDATE ON public.software_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();

-- 7.2 Helper para avanzar fecha de vencimiento según ciclo de facturación
CREATE OR REPLACE FUNCTION public.fn_advance_billing_date(
  p_date DATE,
  p_cycle public.billing_cycle_type
)
RETURNS DATE
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  CASE p_cycle
    WHEN 'monthly' THEN RETURN (p_date + INTERVAL '1 month')::DATE;
    WHEN 'quarterly' THEN RETURN (p_date + INTERVAL '3 months')::DATE;
    WHEN 'semiannual' THEN RETURN (p_date + INTERVAL '6 months')::DATE;
    WHEN 'annual' THEN RETURN (p_date + INTERVAL '1 year')::DATE;
    ELSE RETURN (p_date + INTERVAL '1 month')::DATE;
  END CASE;
END;
$$;

-- 7.3 Sincronizar estado de pago y fecha de entrega en repair_orders
CREATE OR REPLACE FUNCTION public.fn_sync_repair_order_statuses()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.precio_cobrado = 0 OR NEW.monto_pagado >= NEW.precio_cobrado THEN
    NEW.payment_status := 'pagado';
  ELSIF NEW.monto_pagado > 0 THEN
    NEW.payment_status := 'parcial';
  ELSE
    NEW.payment_status := 'pendiente';
  END IF;

  IF NEW.work_status = 'entregado' AND NEW.delivered_at IS NULL THEN
    NEW.delivered_at := NOW();
  ELSIF NEW.work_status <> 'entregado' THEN
    NEW.delivered_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_repair_orders_sync_statuses ON public.repair_orders;
CREATE TRIGGER trg_repair_orders_sync_statuses
  BEFORE INSERT OR UPDATE OF precio_cobrado, monto_pagado, work_status
  ON public.repair_orders
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_repair_order_statuses();

-- 7.4 Recalcular métricas del cliente (contador de trabajos, facturado, ganancia, saldo pendiente)
CREATE OR REPLACE FUNCTION public.fn_recalculate_customer_metrics(p_customer_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_repair_count INTEGER;
  v_repair_billed NUMERIC(12, 2);
  v_repair_profit NUMERIC(12, 2);
  v_repair_pending NUMERIC(12, 2);
  v_repair_discounts NUMERIC(12, 2);
  v_sub_paid NUMERIC(12, 2);
  v_sub_pending NUMERIC(12, 2);
BEGIN
  IF p_customer_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    COUNT(*)::INTEGER,
    COALESCE(SUM(precio_cobrado), 0),
    COALESCE(SUM(ganancia_neta), 0),
    COALESCE(SUM(saldo_pendiente), 0)
  INTO v_repair_count, v_repair_billed, v_repair_profit, v_repair_pending
  FROM public.repair_orders
  WHERE customer_id = p_customer_id;

  SELECT COALESCE(SUM(discount), 0)
  INTO v_repair_discounts
  FROM public.payments
  WHERE customer_id = p_customer_id
    AND repair_order_id IS NOT NULL;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_sub_paid
  FROM public.payments
  WHERE customer_id = p_customer_id
    AND subscription_id IS NOT NULL;

  SELECT COALESCE(SUM(saldo_pendiente), 0)
  INTO v_sub_pending
  FROM public.software_subscriptions
  WHERE customer_id = p_customer_id;

  UPDATE public.customers
  SET
    repair_orders_count = v_repair_count,
    total_billed = v_repair_billed + v_sub_paid + v_sub_pending,
    total_profit = (v_repair_profit - v_repair_discounts) + v_sub_paid,
    pending_balance = v_repair_pending + v_sub_pending,
    updated_at = NOW()
  WHERE id = p_customer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_recalculate_customer_metrics(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_trg_refresh_customer_metrics()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.fn_recalculate_customer_metrics(OLD.customer_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.customer_id IS DISTINCT FROM NEW.customer_id THEN
    PERFORM public.fn_recalculate_customer_metrics(OLD.customer_id);
  END IF;

  PERFORM public.fn_recalculate_customer_metrics(NEW.customer_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_trg_refresh_customer_metrics() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_repair_orders_customer_metrics ON public.repair_orders;
CREATE TRIGGER trg_repair_orders_customer_metrics
  AFTER INSERT OR UPDATE OR DELETE ON public.repair_orders
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_refresh_customer_metrics();

DROP TRIGGER IF EXISTS trg_subscriptions_customer_metrics ON public.software_subscriptions;
CREATE TRIGGER trg_subscriptions_customer_metrics
  AFTER INSERT OR UPDATE OR DELETE ON public.software_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_refresh_customer_metrics();

-- 7.5 Aplicar pagos a órdenes de reparación y suscripciones (multimensual, descuentos y reversión)
CREATE OR REPLACE FUNCTION public.fn_apply_payment_effect()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id UUID;
  v_sub_id UUID;
  v_total_credited NUMERIC(12, 2);
  v_credit_delta NUMERIC(12, 2);
  v_sub RECORD;
  v_new_balance NUMERIC(12, 2);
  v_new_periods INTEGER;
  v_next_due DATE;
  v_next_status subscription_status_type;
  v_advance_count INTEGER;
  v_i INTEGER;
BEGIN
  v_order_id := COALESCE(NEW.repair_order_id, OLD.repair_order_id);
  v_sub_id := COALESCE(NEW.subscription_id, OLD.subscription_id);

  IF v_order_id IS NOT NULL THEN
    SELECT COALESCE(SUM(amount + discount), 0)
    INTO v_total_credited
    FROM public.payments
    WHERE repair_order_id = v_order_id;

    UPDATE public.repair_orders
    SET monto_pagado = v_total_credited
    WHERE id = v_order_id;
  END IF;

  IF v_sub_id IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      v_credit_delta := NEW.amount + NEW.discount;
    ELSIF TG_OP = 'UPDATE' THEN
      v_credit_delta := (NEW.amount + NEW.discount) - (OLD.amount + OLD.discount);
    ELSIF TG_OP = 'DELETE' THEN
      v_credit_delta := -(OLD.amount + OLD.discount);
    END IF;

    SELECT * INTO v_sub
    FROM public.software_subscriptions
    WHERE id = v_sub_id
    FOR UPDATE;

    IF FOUND THEN
      v_next_due := v_sub.next_due_date;
      v_next_status := v_sub.status;

      IF TG_OP = 'DELETE' THEN
        IF OLD.previous_next_due_date IS NOT NULL THEN
          v_next_due := OLD.previous_next_due_date;
        END IF;
        IF OLD.previous_status IS NOT NULL THEN
          v_next_status := OLD.previous_status;
        END IF;

        IF OLD.previous_status = 'active' AND v_sub.saldo_pendiente = 0 THEN
          v_new_balance := 0;
        ELSE
          v_new_balance := GREATEST(v_sub.saldo_pendiente + (OLD.amount + OLD.discount), 0);
        END IF;

        v_new_periods := CASE
          WHEN v_sub.monthly_amount > 0 THEN CEIL(v_new_balance / v_sub.monthly_amount)::INTEGER
          ELSE 0
        END;

        UPDATE public.software_subscriptions
        SET
          saldo_pendiente = v_new_balance,
          periodos_pendientes = v_new_periods,
          next_due_date = v_next_due,
          status = v_next_status
        WHERE id = v_sub_id;
      ELSE
        v_new_balance := GREATEST(v_sub.saldo_pendiente - v_credit_delta, 0);
        v_new_periods := CASE
          WHEN v_sub.monthly_amount > 0 THEN CEIL(v_new_balance / v_sub.monthly_amount)::INTEGER
          ELSE 0
        END;

        IF v_credit_delta > 0 AND v_new_balance = 0 THEN
          v_advance_count := GREATEST(COALESCE(NEW.periods_covered, 1), 1);

          IF v_next_due <= CURRENT_DATE OR v_sub.saldo_pendiente = 0 OR v_advance_count > 1 THEN
            IF v_sub.periodos_pendientes = 0 AND v_next_due < CURRENT_DATE THEN
              v_next_due := CURRENT_DATE;
            END IF;

            FOR v_i IN 1..v_advance_count LOOP
              v_next_due := public.fn_advance_billing_date(
                v_next_due,
                v_sub.billing_cycle
              );
            END LOOP;
          END IF;

          v_next_status := 'active'::subscription_status_type;
        END IF;

        UPDATE public.software_subscriptions
        SET
          saldo_pendiente = v_new_balance,
          periodos_pendientes = v_new_periods,
          next_due_date = v_next_due,
          last_paid_at = CASE WHEN v_credit_delta > 0 THEN COALESCE(NEW.payment_date, NOW()) ELSE last_paid_at END,
          status = v_next_status,
          suspended_at = CASE
            WHEN v_credit_delta > 0 AND v_new_balance = 0 THEN NULL
            ELSE suspended_at
          END,
          suspension_reason = CASE
            WHEN v_credit_delta > 0 AND v_new_balance = 0 THEN NULL
            ELSE suspension_reason
          END
        WHERE id = v_sub_id;
      END IF;
    END IF;
  END IF;

  -- Refrescar métricas globales del cliente
  IF TG_OP = 'DELETE' THEN
    PERFORM public.fn_recalculate_customer_metrics(OLD.customer_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.customer_id IS DISTINCT FROM NEW.customer_id THEN
    PERFORM public.fn_recalculate_customer_metrics(OLD.customer_id);
  END IF;

  PERFORM public.fn_recalculate_customer_metrics(NEW.customer_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_apply_payment_effect() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payments_apply_effect ON public.payments;
CREATE TRIGGER trg_payments_apply_effect
  AFTER INSERT OR UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.fn_apply_payment_effect();

-- ----------------------------------------------------------------------------
-- 8. VISTAS DE NEGOCIO (Deudores y Resumen de Clientes)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_debtors
WITH (security_invoker = true) AS
SELECT
  c.id AS customer_id,
  c.full_name,
  c.phone,
  c.telegram_chat_id,
  c.telegram_username,
  c.email,
  c.document_id,
  c.repair_orders_count,
  COALESCE(r.repair_debt, 0) AS repair_debt,
  COALESCE(r.pending_repairs_count, 0) AS pending_repairs_count,
  COALESCE(s.subscription_debt, 0) AS subscription_debt,
  COALESCE(s.overdue_subscriptions_count, 0) AS overdue_subscriptions_count,
  COALESCE(s.total_pending_periods, 0) AS total_pending_periods,
  (COALESCE(r.repair_debt, 0) + COALESCE(s.subscription_debt, 0)) AS total_debt
FROM public.customers c
LEFT JOIN (
  SELECT
    customer_id,
    SUM(saldo_pendiente) AS repair_debt,
    COUNT(*) FILTER (WHERE saldo_pendiente > 0) AS pending_repairs_count
  FROM public.repair_orders
  GROUP BY customer_id
) r ON r.customer_id = c.id
LEFT JOIN (
  SELECT
    customer_id,
    SUM(saldo_pendiente) AS subscription_debt,
    COUNT(*) FILTER (WHERE status IN ('past_due', 'suspended')) AS overdue_subscriptions_count,
    SUM(periodos_pendientes) AS total_pending_periods
  FROM public.software_subscriptions
  GROUP BY customer_id
) s ON s.customer_id = c.id
WHERE (COALESCE(r.repair_debt, 0) + COALESCE(s.subscription_debt, 0)) > 0
   OR COALESCE(s.overdue_subscriptions_count, 0) > 0
ORDER BY total_debt DESC;

-- ----------------------------------------------------------------------------
-- 9. ROW LEVEL SECURITY (RLS) - Restringido a personal autorizado en staff_users
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_users (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.staff_users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_users_read_own" ON public.staff_users;
CREATE POLICY "staff_users_read_own" ON public.staff_users
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.software_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_all_customers" ON public.customers;
CREATE POLICY "staff_all_customers" ON public.customers
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "staff_all_repair_orders" ON public.repair_orders;
CREATE POLICY "staff_all_repair_orders" ON public.repair_orders
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "staff_all_subscriptions" ON public.software_subscriptions;
CREATE POLICY "staff_all_subscriptions" ON public.software_subscriptions
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "staff_all_payments" ON public.payments;
CREATE POLICY "staff_all_payments" ON public.payments
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "staff_all_notification_logs" ON public.notification_logs;
CREATE POLICY "staff_all_notification_logs" ON public.notification_logs
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.staff_users su WHERE su.user_id = (SELECT auth.uid())));
