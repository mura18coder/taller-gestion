"use client";

import React, { useMemo, useState } from "react";
import type {
  BillingCycle,
  PaymentMethod,
  SoftwareSubscription,
} from "@/types/database";

interface SubscriptionPaymentModalProps {
  subscription: SoftwareSubscription;
  onClose: () => void;
  onSuccess: (result: {
    amount: number;
    discount: number;
    periodsCovered: number;
    updatedSubscription?: SoftwareSubscription;
  }) => void;
  onError: (message: string) => void;
}

const CYCLE_MONTHS: Record<BillingCycle, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

const CYCLE_UNIT_LABEL: Record<BillingCycle, string> = {
  monthly: "mes(es)",
  quarterly: "trimestre(s)",
  semiannual: "semestre(s)",
  annual: "año(s)",
};

const QUICK_PERIODS = [1, 2, 3, 6, 12];

function previewNextDueDate(
  sub: SoftwareSubscription,
  periodsCovered: number
): string {
  const todayIso = new Date().toISOString().slice(0, 10);
  const baseIso =
    sub.periodos_pendientes === 0 && sub.next_due_date < todayIso
      ? todayIso
      : sub.next_due_date;

  const [y, m, d] = baseIso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCMonth(date.getUTCMonth() + CYCLE_MONTHS[sub.billing_cycle] * periodsCovered);
  return date.toISOString().slice(0, 10);
}

export function SubscriptionPaymentModal({
  subscription,
  onClose,
  onSuccess,
  onError,
}: SubscriptionPaymentModalProps) {
  const initialPeriods = Math.max(subscription.periodos_pendientes || 1, 1);
  const [periods, setPeriods] = useState<number>(initialPeriods);
  const [discountMode, setDiscountMode] = useState<"usd" | "pct">("usd");
  const [discountInput, setDiscountInput] = useState("0");
  const [customAmount, setCustomAmount] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>("transferencia");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const calc = useMemo(() => {
    const safePeriods = Math.max(Math.floor(periods) || 1, 1);
    const unitPrice = Number(subscription.monthly_amount);
    const grossSubtotal =
      safePeriods === subscription.periodos_pendientes &&
      Number(subscription.saldo_pendiente) > 0
        ? Number(subscription.saldo_pendiente)
        : Number((unitPrice * safePeriods).toFixed(2));

    const rawDisc = Math.max(parseFloat(discountInput) || 0, 0);
    const discountUsd =
      discountMode === "pct"
        ? Number(Math.min((grossSubtotal * rawDisc) / 100, grossSubtotal).toFixed(2))
        : Number(Math.min(rawDisc, grossSubtotal).toFixed(2));

    const suggestedNet = Number(Math.max(grossSubtotal - discountUsd, 0).toFixed(2));
    const finalAmount =
      customAmount !== null
        ? Math.max(parseFloat(customAmount) || 0, 0)
        : suggestedNet;

    const estimatedNextDue = previewNextDueDate(subscription, safePeriods);

    return {
      safePeriods,
      grossSubtotal,
      discountUsd,
      suggestedNet,
      finalAmount,
      estimatedNextDue,
    };
  }, [subscription, periods, discountMode, discountInput, customAmount]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!(calc.finalAmount + calc.discountUsd > 0)) return;

    setSubmitting(true);
    try {
      const autoNote = [
        note.trim(),
        calc.safePeriods > 1
          ? `Pago de ${calc.safePeriods} ${CYCLE_UNIT_LABEL[subscription.billing_cycle]}`
          : "",
        calc.discountUsd > 0 ? `Descuento $${calc.discountUsd.toFixed(2)}` : "",
      ]
        .filter(Boolean)
        .join(" · ");

      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: subscription.customer_id,
          subscription_id: subscription.id,
          amount: calc.finalAmount,
          discount: calc.discountUsd,
          periods_covered: calc.safePeriods,
          payment_method: payMethod,
          reference: reference.trim() || undefined,
          note: autoNote || undefined,
          notify_telegram: true,
        }),
      });

      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error ?? "Error registrando pago.");
      }

      // Refrescar datos reales desde API (incluyendo next_due_date recalculado por Postgres)
      let updatedSub: SoftwareSubscription | undefined;
      try {
        const subRes = await fetch(`/api/subscriptions/${subscription.id}`);
        const subJson = (await subRes.json()) as {
          data?: SoftwareSubscription;
        };
        if (subJson.data) updatedSub = subJson.data;
      } catch {
        // fallback silencioso
      }

      onSuccess({
        amount: calc.finalAmount,
        discount: calc.discountUsd,
        periodsCovered: calc.safePeriods,
        updatedSubscription: updatedSub,
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Error registrando pago.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Cobrar Renovación
            </h3>
            <p className="text-xs text-slate-500">
              {subscription.customer?.full_name ?? "Cliente"} —{" "}
              {subscription.system_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
          >
            ✕
          </button>
        </div>

        {/* Cantidad de meses / periodos */}
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-600">
            Cantidad de {CYCLE_UNIT_LABEL[subscription.billing_cycle]} a pagar
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_PERIODS.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => {
                  setPeriods(n);
                  setCustomAmount(null);
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  periods === n
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {n}
              </button>
            ))}
            <input
              type="number"
              min="1"
              max="60"
              value={periods}
              onChange={(e) => {
                setPeriods(Math.max(parseInt(e.target.value, 10) || 1, 1));
                setCustomAmount(null);
              }}
              aria-label="Cantidad personalizada de periodos"
              className="w-16 rounded-lg border border-slate-300 px-2.5 py-1.5 text-center text-xs font-semibold text-slate-900"
            />
          </div>
        </div>

        {/* Descuento */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs font-semibold uppercase text-slate-600">
              Descuento (opcional)
            </label>
            <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => {
                  setDiscountMode("usd");
                  setCustomAmount(null);
                }}
                className={`rounded px-2 py-0.5 ${
                  discountMode === "usd"
                    ? "bg-slate-900 text-white"
                    : "text-slate-600"
                }`}
              >
                $ USD
              </button>
              <button
                type="button"
                onClick={() => {
                  setDiscountMode("pct");
                  setCustomAmount(null);
                }}
                className={`rounded px-2 py-0.5 ${
                  discountMode === "pct"
                    ? "bg-slate-900 text-white"
                    : "text-slate-600"
                }`}
              >
                %
              </button>
            </div>
          </div>
          <input
            type="number"
            step="0.01"
            min="0"
            max={discountMode === "pct" ? "100" : undefined}
            value={discountInput}
            onChange={(e) => {
              setDiscountInput(e.target.value);
              setCustomAmount(null);
            }}
            placeholder={discountMode === "pct" ? "Ej. 10 (%)" : "Ej. 15.00"}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
        </div>

        {/* Resumen del cobro */}
        <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-900 p-3.5 text-xs text-slate-200">
          <div className="flex justify-between">
            <span className="text-slate-400">
              Subtotal ({calc.safePeriods} × $
              {Number(subscription.monthly_amount).toFixed(2)})
            </span>
            <span>${calc.grossSubtotal.toFixed(2)}</span>
          </div>
          {calc.discountUsd > 0 && (
            <div className="flex justify-between text-amber-300">
              <span>Descuento aplicado</span>
              <span>−${calc.discountUsd.toFixed(2)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-slate-700 pt-1.5 text-sm font-bold text-white">
            <span>Neto a cobrar</span>
            <span className="text-emerald-400">
              ${calc.finalAmount.toFixed(2)}
            </span>
          </div>
          <p className="pt-1 text-[11px] text-slate-400">
            Nuevo vencimiento estimado:{" "}
            <strong className="text-sky-300">{calc.estimatedNextDue}</strong>
          </p>
        </div>

        {/* Monto editable (por si es abono parcial) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
              Monto recibido (USD) *
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={customAmount ?? String(calc.suggestedNet)}
              onChange={(e) => setCustomAmount(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
              Método de pago
            </label>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="transferencia">Transferencia</option>
              <option value="pago_movil">Pago Móvil</option>
              <option value="efectivo">Efectivo</option>
              <option value="zelle">Zelle</option>
              <option value="binance">Binance / USDT</option>
              <option value="tarjeta">Tarjeta</option>
              <option value="otro">Otro</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
              Referencia
            </label>
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="Ej. Ref #884920"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
              Nota
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Opcional"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting
              ? "Registrando..."
              : `Confirmar ($${calc.finalAmount.toFixed(2)})`}
          </button>
        </div>
      </form>
    </div>
  );
}
