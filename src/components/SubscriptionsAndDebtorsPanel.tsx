"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { buildTelegramMessage, buildTelegramUrl } from "@/lib/telegram";
import type {
  DebtorSummary,
  LicenseStatusResponse,
  PaymentMethod,
  SoftwareSubscription,
  SubscriptionStatus,
} from "@/types/database";

interface SubscriptionsAndDebtorsPanelProps {
  initialSubscriptions: SoftwareSubscription[];
  initialDebtors: DebtorSummary[];
}

const STATUS_STYLES: Record<
  SubscriptionStatus,
  { label: string; badge: string }
> = {
  active: {
    label: "Activo",
    badge: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  due_soon: {
    label: "Por vencer",
    badge: "bg-amber-100 text-amber-800 border-amber-200",
  },
  past_due: {
    label: "Vencido (gracia)",
    badge: "bg-orange-100 text-orange-800 border-orange-200",
  },
  suspended: {
    label: "Suspendido / Corte",
    badge: "bg-rose-100 text-rose-800 border-rose-200",
  },
};

export function SubscriptionsAndDebtorsPanel({
  initialSubscriptions,
  initialDebtors,
}: SubscriptionsAndDebtorsPanelProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"subscriptions" | "debtors">(
    "subscriptions"
  );
  const [subscriptions, setSubscriptions] =
    useState<SoftwareSubscription[]>(initialSubscriptions);
  const [debtors, setDebtors] = useState<DebtorSummary[]>(initialDebtors);
  const [statusFilter, setStatusFilter] = useState<SubscriptionStatus | "all">(
    "all"
  );
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "info" | "error";
    text: string;
    telegramUrl?: string | null;
  } | null>(null);

  // Modal de abono rápido
  const [paymentModal, setPaymentModal] = useState<{
    customerId: string;
    customerName: string;
    subscriptionId?: string;
    suggestedAmount: number;
    label: string;
  } | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("transferencia");
  const [payNote, setPayNote] = useState("");

  const filteredSubscriptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subscriptions.filter((sub) => {
      if (statusFilter !== "all" && sub.status !== statusFilter) return false;
      if (!q) return true;
      return (
        sub.system_name.toLowerCase().includes(q) ||
        sub.license_key.toLowerCase().includes(q) ||
        (sub.customer?.full_name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [subscriptions, statusFilter, search]);

  const filteredDebtors = useMemo(() => {
    const q = search.trim().toLowerCase();
    return debtors.filter((d) => {
      if (!q) return true;
      return (
        d.full_name.toLowerCase().includes(q) ||
        d.phone.toLowerCase().includes(q) ||
        (d.document_id?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [debtors, search]);

  const kpis = useMemo(() => {
    const totalReceivable = debtors.reduce(
      (acc, d) => acc + Number(d.total_debt),
      0
    );
    const suspendedCount = subscriptions.filter(
      (s) => s.status === "suspended"
    ).length;
    const pastDueCount = subscriptions.filter(
      (s) => s.status === "past_due" || s.status === "due_soon"
    ).length;
    return { totalReceivable, suspendedCount, pastDueCount };
  }, [debtors, subscriptions]);

  async function handleToggleService(
    sub: SoftwareSubscription,
    action: "suspend" | "reactivate"
  ) {
    setBusyId(sub.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/subscriptions/${sub.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          notify_telegram: true,
          reason:
            action === "suspend"
              ? "Corte desde panel administrativo por saldo vencido"
              : undefined,
        }),
      });
      const json = (await res.json()) as {
        data?: SoftwareSubscription;
        telegramFallbackUrl?: string | null;
        error?: string;
      };

      if (!res.ok || !json.data) {
        throw new Error(json.error ?? "No se pudo actualizar la suscripción.");
      }

      setSubscriptions((prev) =>
        prev.map((item) => (item.id === sub.id ? json.data! : item))
      );

      setBanner({
        type: "info",
        text:
          action === "suspend"
            ? `Sistema "${sub.system_name}" SUSPENDIDO. El endpoint /api/license/status ya devuelve active: false.`
            : `Sistema "${sub.system_name}" REACTIVADO exitosamente.`,
        telegramUrl: json.telegramFallbackUrl,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error de red.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleVerifyLicense(licenseKey: string) {
    setBanner(null);
    try {
      const res = await fetch(
        `/api/license/status?key=${encodeURIComponent(licenseKey)}`
      );
      const data = (await res.json()) as LicenseStatusResponse;
      setBanner({
        type: data.active ? "info" : "error",
        text: `API Licencia (${licenseKey}): active=${String(data.active)} | status=${data.status} — ${data.message}`,
      });
    } catch {
      setBanner({
        type: "error",
        text: "No se pudo consultar /api/license/status.",
      });
    }
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!paymentModal) return;

    const amount = Number(payAmount);
    if (!(amount > 0)) return;

    setBusyId(paymentModal.subscriptionId ?? paymentModal.customerId);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: paymentModal.customerId,
          subscription_id: paymentModal.subscriptionId ?? null,
          amount,
          payment_method: payMethod,
          note: payNote || undefined,
          notify_telegram: true,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Error registrando pago.");

      // Actualización optimista local mientras refresca el servidor
      if (paymentModal.subscriptionId) {
        setSubscriptions((prev) =>
          prev.map((s) => {
            if (s.id !== paymentModal.subscriptionId) return s;
            const remaining = Math.max(Number(s.saldo_pendiente) - amount, 0);
            return {
              ...s,
              saldo_pendiente: remaining,
              periodos_pendientes:
                s.monthly_amount > 0
                  ? Math.ceil(remaining / s.monthly_amount)
                  : 0,
              status: remaining === 0 ? "active" : s.status,
              suspended_at: remaining === 0 ? null : s.suspended_at,
            };
          })
        );
      }

      setDebtors((prev) =>
        prev
          .map((d) =>
            d.customer_id === paymentModal.customerId
              ? { ...d, total_debt: Math.max(Number(d.total_debt) - amount, 0) }
              : d
          )
          .filter((d) => d.total_debt > 0)
      );

      setBanner({
        type: "info",
        text: `Pago de $${amount.toFixed(2)} registrado para ${paymentModal.customerName}. Saldos y agenda sincronizados.`,
      });
      setPaymentModal(null);
      setPayNote("");
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error registrando pago.",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-5">
      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:col-span-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Cuentas por cobrar
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            ${kpis.totalReceivable.toFixed(2)}
          </p>
          <p className="text-xs text-slate-500">
            {debtors.length} cliente(s) con saldo pendiente
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5 shadow-xs sm:p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 sm:text-xs">
            Por vencer / mora
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-900">
            {kpis.pastDueCount}
          </p>
          <p className="text-[11px] text-amber-700 sm:text-xs">
            Requieren seguimiento
          </p>
        </div>

        <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-3.5 shadow-xs sm:p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-700 sm:text-xs">
            Suspendidos
          </p>
          <p className="mt-1 text-2xl font-bold text-rose-900">
            {kpis.suspendedCount}
          </p>
          <p className="text-[11px] text-rose-700 sm:text-xs">
            Bloqueados en API
          </p>
        </div>
      </div>

      {/* Controles y pestañas */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:p-4">
          <div className="grid w-full grid-cols-2 rounded-xl bg-slate-100 p-1 sm:inline-flex sm:w-auto">
            <button
              type="button"
              onClick={() => setActiveTab("subscriptions")}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition sm:px-4 sm:text-sm ${
                activeTab === "subscriptions"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Sistemas ({subscriptions.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("debtors")}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition sm:px-4 sm:text-sm ${
                activeTab === "debtors"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Deudores ({debtors.length})
            </button>
          </div>

          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente, sistema o licencia..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none sm:w-56 sm:py-1.5"
            />
            {activeTab === "subscriptions" && (
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as SubscriptionStatus | "all")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none sm:w-auto sm:py-1.5"
              >
                <option value="all">Todos los estados</option>
                <option value="active">Activos</option>
                <option value="due_soon">Por vencer</option>
                <option value="past_due">Vencidos</option>
                <option value="suspended">Suspendidos</option>
              </select>
            )}
          </div>
        </div>

        {banner && (
          <div
            className={`mx-4 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-sm ${
              banner.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : "border-blue-200 bg-blue-50 text-blue-900"
            }`}
          >
            <span>{banner.text}</span>
            {banner.telegramUrl && (
              <a
                href={banner.telegramUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-700"
              >
                Abrir respaldo Telegram (t.me)
              </a>
            )}
          </div>
        )}

        {/* Vista 1: Renovaciones y Corte / Reactivación */}
        {activeTab === "subscriptions" ? (
          <>
            {/* Tarjetas móvil */}
            <div className="divide-y divide-slate-100 md:hidden">
              {filteredSubscriptions.map((sub) => {
                const style = STATUS_STYLES[sub.status];
                const tgEvent =
                  sub.status === "suspended"
                    ? "subscription_suspended"
                    : sub.status === "past_due"
                      ? "subscription_past_due"
                      : "subscription_due_soon";
                const tgMessage = buildTelegramMessage(tgEvent, {
                  customerName: sub.customer?.full_name ?? "Cliente",
                  systemName: sub.system_name,
                  amount:
                    sub.saldo_pendiente > 0
                      ? sub.saldo_pendiente
                      : sub.monthly_amount,
                  dueDate: sub.next_due_date,
                  pendingPeriods: Math.max(sub.periodos_pendientes, 1),
                });
                const tgLink =
                  sub.customer?.telegram_username || sub.customer?.phone
                    ? buildTelegramUrl({
                        username: sub.customer?.telegram_username,
                        phone: sub.customer?.phone,
                        message: tgMessage,
                      })
                    : null;

                return (
                  <div key={sub.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {sub.system_name}
                        </p>
                        <p className="text-xs text-slate-600">
                          {sub.customer?.full_name ?? "—"}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${style.badge}`}
                      >
                        {style.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                        {sub.license_key}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleVerifyLicense(sub.license_key)}
                        className="font-medium text-blue-600 underline"
                      >
                        Probar API
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-xs">
                      <div>
                        <span className="text-slate-500">Vence</span>
                        <p className="font-semibold text-slate-800">
                          {sub.next_due_date}
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-500">Saldo ({sub.periodos_pendientes}p)</span>
                        <p
                          className={`font-bold ${
                            sub.saldo_pendiente > 0
                              ? "text-rose-600"
                              : "text-emerald-700"
                          }`}
                        >
                          ${Number(sub.saldo_pendiente).toFixed(2)}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const suggested =
                            sub.saldo_pendiente > 0
                              ? sub.saldo_pendiente
                              : sub.monthly_amount;
                          setPayAmount(String(suggested));
                          setPaymentModal({
                            customerId: sub.customer_id,
                            customerName: sub.customer?.full_name ?? "Cliente",
                            subscriptionId: sub.id,
                            suggestedAmount: suggested,
                            label: `Renovación ${sub.system_name}`,
                          });
                        }}
                        className="rounded-lg bg-emerald-600 px-2 py-2 text-center text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        Cobrar
                      </button>

                      {sub.status !== "suspended" ? (
                        <button
                          type="button"
                          disabled={busyId === sub.id}
                          onClick={() => handleToggleService(sub, "suspend")}
                          className="rounded-lg bg-rose-600 px-2 py-2 text-center text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          Cortar
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === sub.id}
                          onClick={() => handleToggleService(sub, "reactivate")}
                          className="rounded-lg bg-blue-600 px-2 py-2 text-center text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                          Reactivar
                        </button>
                      )}

                      {tgLink && (
                        <a
                          href={tgLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg border border-sky-300 bg-sky-50 px-2 py-2 text-center text-xs font-semibold text-sky-800 hover:bg-sky-100"
                        >
                          Telegram
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
              {filteredSubscriptions.length === 0 && (
                <p className="p-6 text-center text-sm text-slate-500">
                  No hay suscripciones que coincidan con el filtro.
                </p>
              )}
            </div>

            {/* Tabla escritorio */}
            <div className="hidden overflow-x-auto p-4 md:block">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-3 font-semibold">Sistema / Licencia</th>
                  <th className="pb-3 font-semibold">Cliente</th>
                  <th className="pb-3 font-semibold">Vencimiento</th>
                  <th className="pb-3 font-semibold">Deuda / Periodos</th>
                  <th className="pb-3 font-semibold">Estado</th>
                  <th className="pb-3 text-right font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSubscriptions.map((sub) => {
                  const style = STATUS_STYLES[sub.status];
                  const tgEvent =
                    sub.status === "suspended"
                      ? "subscription_suspended"
                      : sub.status === "past_due"
                        ? "subscription_past_due"
                        : "subscription_due_soon";
                  const tgMessage = buildTelegramMessage(tgEvent, {
                    customerName: sub.customer?.full_name ?? "Cliente",
                    systemName: sub.system_name,
                    amount:
                      sub.saldo_pendiente > 0
                        ? sub.saldo_pendiente
                        : sub.monthly_amount,
                    dueDate: sub.next_due_date,
                    pendingPeriods: Math.max(sub.periodos_pendientes, 1),
                  });
                  const tgLink =
                    sub.customer?.telegram_username || sub.customer?.phone
                      ? buildTelegramUrl({
                          username: sub.customer?.telegram_username,
                          phone: sub.customer?.phone,
                          message: tgMessage,
                        })
                      : null;

                  return (
                    <tr key={sub.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 pr-3">
                        <p className="font-semibold text-slate-900">
                          {sub.system_name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2">
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                            {sub.license_key}
                          </code>
                          <button
                            type="button"
                            onClick={() => handleVerifyLicense(sub.license_key)}
                            className="text-xs font-medium text-blue-600 hover:underline"
                          >
                            Probar API
                          </button>
                        </div>
                      </td>

                      <td className="py-3.5 pr-3">
                        <p className="font-medium text-slate-800">
                          {sub.customer?.full_name ?? "—"}
                        </p>
                        <p className="text-xs text-slate-500">
                          {sub.customer?.phone ?? ""}
                        </p>
                      </td>

                      <td className="py-3.5 pr-3">
                        <p className="font-medium text-slate-800">
                          {sub.next_due_date}
                        </p>
                        <p className="text-xs text-slate-500">
                          ${Number(sub.monthly_amount).toFixed(2)}/mes · Gracia:{" "}
                          {sub.grace_days}d
                        </p>
                      </td>

                      <td className="py-3.5 pr-3">
                        <p
                          className={`font-semibold ${
                            sub.saldo_pendiente > 0
                              ? "text-rose-600"
                              : "text-emerald-700"
                          }`}
                        >
                          ${Number(sub.saldo_pendiente).toFixed(2)}
                        </p>
                        <p className="text-xs text-slate-500">
                          {sub.periodos_pendientes} periodo(s) pendiente(s)
                        </p>
                      </td>

                      <td className="py-3.5 pr-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style.badge}`}
                        >
                          {style.label}
                        </span>
                      </td>

                      <td className="py-3.5 text-right">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const suggested =
                                sub.saldo_pendiente > 0
                                  ? sub.saldo_pendiente
                                  : sub.monthly_amount;
                              setPayAmount(String(suggested));
                              setPaymentModal({
                                customerId: sub.customer_id,
                                customerName:
                                  sub.customer?.full_name ?? "Cliente",
                                subscriptionId: sub.id,
                                suggestedAmount: suggested,
                                label: `Renovación ${sub.system_name}`,
                              });
                            }}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Cobrar
                          </button>

                          {sub.status !== "suspended" ? (
                            <button
                              type="button"
                              disabled={busyId === sub.id}
                              onClick={() =>
                                handleToggleService(sub, "suspend")
                              }
                              className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                            >
                              Cortar
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === sub.id}
                              onClick={() =>
                                handleToggleService(sub, "reactivate")
                              }
                              className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              Reactivar
                            </button>
                          )}

                          {tgLink && (
                            <a
                              href={tgLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                            >
                              Telegram
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredSubscriptions.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-8 text-center text-sm text-slate-500"
                    >
                      No hay suscripciones que coincidan con el filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>
        ) : (
          /* Vista 2: Deudores y Cuentas por Cobrar */
          <>
            {/* Tarjetas móvil deudores */}
            <div className="divide-y divide-slate-100 md:hidden">
              {filteredDebtors.map((d) => {
                const reminderMsg = buildTelegramMessage("payment_reminder", {
                  customerName: d.full_name,
                  amount: Number(d.total_debt),
                });
                const tgUrl = buildTelegramUrl({
                  username: d.telegram_username,
                  phone: d.phone,
                  message: reminderMsg,
                });

                return (
                  <div key={d.customer_id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {d.full_name}
                        </p>
                        <p className="text-xs text-slate-500">{d.phone}</p>
                      </div>
                      <span className="shrink-0 rounded-lg bg-rose-50 px-2.5 py-1 text-sm font-bold text-rose-700">
                        ${Number(d.total_debt).toFixed(2)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-xs">
                      <div>
                        <span className="text-slate-500">Deuda Taller</span>
                        <p className="font-semibold text-slate-800">
                          ${Number(d.repair_debt).toFixed(2)} ({d.pending_repairs_count})
                        </p>
                      </div>
                      <div>
                        <span className="text-slate-500">Deuda Software</span>
                        <p className="font-semibold text-slate-800">
                          ${Number(d.subscription_debt).toFixed(2)} ({d.total_pending_periods}p)
                        </p>
                      </div>
                    </div>

                    <a
                      href={tgUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center justify-center rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                    >
                      Cobrar por Telegram
                    </a>
                  </div>
                );
              })}
              {filteredDebtors.length === 0 && (
                <p className="p-6 text-center text-sm text-slate-500">
                  ¡Excelente! No hay clientes con saldo pendiente.
                </p>
              )}
            </div>

            {/* Tabla escritorio deudores */}
            <div className="hidden overflow-x-auto p-4 md:block">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-3 font-semibold">Cliente</th>
                  <th className="pb-3 font-semibold">Trabajos</th>
                  <th className="pb-3 font-semibold">Deuda Taller</th>
                  <th className="pb-3 font-semibold">Deuda Software</th>
                  <th className="pb-3 font-semibold">Total Pendiente</th>
                  <th className="pb-3 text-right font-semibold">Gestión</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDebtors.map((d) => {
                  const reminderMsg = buildTelegramMessage("payment_reminder", {
                    customerName: d.full_name,
                    amount: Number(d.total_debt),
                  });
                  const tgUrl = buildTelegramUrl({
                    username: d.telegram_username,
                    phone: d.phone,
                    message: reminderMsg,
                  });

                  return (
                    <tr key={d.customer_id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 pr-3">
                        <p className="font-semibold text-slate-900">
                          {d.full_name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {d.phone}
                          {d.document_id ? ` · ${d.document_id}` : ""}
                        </p>
                      </td>
                      <td className="py-3.5 pr-3 text-slate-700">
                        {d.repair_orders_count} orden(es)
                      </td>
                      <td className="py-3.5 pr-3">
                        <p className="font-medium text-slate-800">
                          ${Number(d.repair_debt).toFixed(2)}
                        </p>
                        <p className="text-xs text-slate-500">
                          {d.pending_repairs_count} orden(es) con saldo
                        </p>
                      </td>
                      <td className="py-3.5 pr-3">
                        <p className="font-medium text-slate-800">
                          ${Number(d.subscription_debt).toFixed(2)}
                        </p>
                        <p className="text-xs text-slate-500">
                          {d.total_pending_periods} periodo(s) vencido(s)
                        </p>
                      </td>
                      <td className="py-3.5 pr-3">
                        <span className="rounded-lg bg-rose-50 px-2.5 py-1 text-sm font-bold text-rose-700">
                          ${Number(d.total_debt).toFixed(2)}
                        </span>
                      </td>
                      <td className="py-3.5 text-right">
                        <a
                          href={tgUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                        >
                          Cobrar por Telegram
                        </a>
                      </td>
                    </tr>
                  );
                })}
                {filteredDebtors.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-8 text-center text-sm text-slate-500"
                    >
                      ¡Excelente! No hay clientes con saldo pendiente.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Modal de registro de pago / abono */}
      {paymentModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <form
            onSubmit={handleSubmitPayment}
            className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6"
          >
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Registrar Pago / Abono
              </h3>
              <p className="text-xs text-slate-500">
                {paymentModal.customerName} — {paymentModal.label}
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                Monto (USD)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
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

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                Nota / Referencia
              </label>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="Ej. Ref #884920 - Mensualidad diciembre"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPaymentModal(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Confirmar Pago
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
