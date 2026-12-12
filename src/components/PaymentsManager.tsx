"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Payment, PaymentMethod } from "@/types/database";

interface PaymentsManagerProps {
  initialPayments: Payment[];
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  efectivo: "Efectivo",
  transferencia: "Transferencia",
  pago_movil: "Pago Móvil",
  zelle: "Zelle",
  tarjeta: "Tarjeta",
  binance: "Binance / USDT",
  otro: "Otro",
};

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("es-VE", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

export function PaymentsManager({ initialPayments }: PaymentsManagerProps) {
  const router = useRouter();
  const [payments, setPayments] = useState<Payment[]>(initialPayments);
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<
    "all" | "repair" | "subscription"
  >("all");
  const [methodFilter, setMethodFilter] = useState<PaymentMethod | "all">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "info" | "error";
    text: string;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (sourceFilter === "repair" && !p.repair_order_id) return false;
      if (sourceFilter === "subscription" && !p.subscription_id) return false;
      if (methodFilter !== "all" && p.payment_method !== methodFilter) {
        return false;
      }

      const day = p.payment_date.slice(0, 10);
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;

      if (!q) return true;
      const concept = p.repair_order
        ? `orden #${p.repair_order.order_number} ${p.repair_order.brand} ${p.repair_order.model}`
        : p.subscription
          ? `${p.subscription.system_name} ${p.subscription.license_key}`
          : "";

      return (
        (p.customer?.full_name.toLowerCase().includes(q) ?? false) ||
        (p.customer?.phone.toLowerCase().includes(q) ?? false) ||
        (p.reference?.toLowerCase().includes(q) ?? false) ||
        (p.note?.toLowerCase().includes(q) ?? false) ||
        concept.toLowerCase().includes(q)
      );
    });
  }, [payments, search, sourceFilter, methodFilter, fromDate, toDate]);

  const summary = useMemo(() => {
    let total = 0;
    let repairTotal = 0;
    let subTotal = 0;
    const byMethod: Partial<Record<PaymentMethod, number>> = {};

    for (const p of filtered) {
      const amt = Number(p.amount);
      total += amt;
      if (p.repair_order_id) repairTotal += amt;
      if (p.subscription_id) subTotal += amt;
      byMethod[p.payment_method] = (byMethod[p.payment_method] ?? 0) + amt;
    }

    return { total, repairTotal, subTotal, byMethod };
  }, [filtered]);

  function handleExportCsv() {
    const headers = [
      "Fecha",
      "Cliente",
      "Tipo",
      "Concepto",
      "Periodos",
      "Metodo",
      "Referencia",
      "Nota",
      "Descuento USD",
      "Monto Cobrado USD",
    ];
    const escape = (val: string | number | null | undefined) => {
      const str = String(val ?? "");
      // Prevenir CSV Formula Injection en Excel/LibreOffice
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const rows = filtered.map((p) => {
      const tipo = p.repair_order_id ? "Reparacion" : "Suscripcion";
      const concepto = p.repair_order
        ? `Orden #${p.repair_order.order_number} - ${p.repair_order.brand} ${p.repair_order.model}`
        : p.subscription
          ? `${p.subscription.system_name} (${p.subscription.license_key})`
          : "";

      return [
        p.payment_date.slice(0, 19).replace("T", " "),
        p.customer?.full_name ?? "",
        tipo,
        concepto,
        p.periods_covered ?? 1,
        METHOD_LABELS[p.payment_method],
        p.reference ?? "",
        p.note ?? "",
        Number(p.discount ?? 0).toFixed(2),
        Number(p.amount).toFixed(2),
      ]
        .map(escape)
        .join(",");
    });

    const csv = "\uFEFF" + [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pagos-taller-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleDelete(payment: Payment) {
    if (
      !window.confirm(
        `¿Anular el pago de $${Number(payment.amount).toFixed(2)} de "${payment.customer?.full_name ?? "este cliente"}"? El saldo de la orden o suscripción se recalculará automáticamente.`
      )
    ) {
      return;
    }

    setDeletingId(payment.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/payments/${payment.id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "No se pudo anular el pago.");

      setPayments((prev) => prev.filter((p) => p.id !== payment.id));
      setBanner({
        type: "info",
        text: `Pago de $${Number(payment.amount).toFixed(2)} anulado y saldos recalculados.`,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error anulando pago.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Historial de Pagos & Caja
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Ingresos recibidos por reparaciones de taller y renovaciones de
            software.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filtered.length === 0}
          className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:py-2"
        >
          Exportar CSV ({filtered.length})
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
            Total ingresado
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-900">
            ${summary.total.toFixed(2)}
          </p>
          <p className="text-xs text-emerald-700">
            {filtered.length} movimiento(s) en filtro
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Ingresos Taller
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            ${summary.repairTotal.toFixed(2)}
          </p>
          <p className="text-xs text-slate-500">Abonos y cierres de órdenes</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Ingresos Software
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            ${summary.subTotal.toFixed(2)}
          </p>
          <p className="text-xs text-slate-500">Renovaciones y licencias</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Por método de pago
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {Object.entries(summary.byMethod).length === 0 ? (
              <span className="text-xs text-slate-400">Sin movimientos</span>
            ) : (
              Object.entries(summary.byMethod).map(([method, amt]) => (
                <span
                  key={method}
                  className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                >
                  {METHOD_LABELS[method as PaymentMethod]}: $
                  {Number(amt).toFixed(2)}
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            banner.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Filtros + Tabla */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2.5 border-b border-slate-100 p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:p-4">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente, #orden, sistema, referencia..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none sm:max-w-xs sm:py-1.5"
          />

          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
            <select
              value={sourceFilter}
              onChange={(e) =>
                setSourceFilter(
                  e.target.value as "all" | "repair" | "subscription"
                )
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 sm:w-auto sm:py-1.5"
            >
              <option value="all">Conceptos</option>
              <option value="repair">Reparaciones</option>
              <option value="subscription">Suscripciones</option>
            </select>

            <select
              value={methodFilter}
              onChange={(e) =>
                setMethodFilter(e.target.value as PaymentMethod | "all")
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 sm:w-auto sm:py-1.5"
            >
              <option value="all">Métodos</option>
              {(Object.keys(METHOD_LABELS) as PaymentMethod[]).map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABELS[m]}
                </option>
              ))}
            </select>

            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              title="Desde"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 sm:w-auto sm:py-1.5"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              title="Hasta"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 sm:w-auto sm:py-1.5"
            />

            {(fromDate || toDate || search || sourceFilter !== "all" || methodFilter !== "all") && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSourceFilter("all");
                  setMethodFilter("all");
                  setFromDate("");
                  setToDate("");
                }}
                className="col-span-2 py-1 text-center text-xs font-semibold text-blue-600 hover:underline sm:col-span-1"
              >
                Limpiar filtros
              </button>
            )}
          </div>
        </div>

        {/* Tarjetas móvil */}
        <div className="divide-y divide-slate-100 md:hidden">
          {filtered.map((p) => (
            <div key={p.id} className="space-y-2.5 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">
                    {p.customer?.full_name ?? "—"}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {formatDateTime(p.payment_date)} · {METHOD_LABELS[p.payment_method]}
                  </p>
                </div>
                <span className="shrink-0 rounded-lg bg-emerald-50 px-2.5 py-1 text-sm font-bold text-emerald-700">
                  ${Number(p.amount).toFixed(2)}
                </span>
              </div>

              {(Number(p.discount ?? 0) > 0 || (p.periods_covered ?? 1) > 1) && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {(p.periods_covered ?? 1) > 1 && (
                    <span className="rounded bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700">
                      {p.periods_covered} periodos
                    </span>
                  )}
                  {Number(p.discount ?? 0) > 0 && (
                    <span className="rounded bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                      Desc: −${Number(p.discount).toFixed(2)}
                    </span>
                  )}
                </div>
              )}

              <div className="text-xs text-slate-700">
                {p.repair_order ? (
                  <div>
                    <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-800">
                      Taller
                    </span>{" "}
                    <Link
                      href={`/reparaciones/${p.repair_order.id}/ticket`}
                      className="font-medium text-blue-700 underline"
                    >
                      Orden #{p.repair_order.order_number} ·{" "}
                      {p.repair_order.brand} {p.repair_order.model}
                    </Link>
                  </div>
                ) : p.subscription ? (
                  <div>
                    <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[11px] font-semibold text-purple-800">
                      Software
                    </span>{" "}
                    <span className="font-medium">
                      {p.subscription.system_name}
                    </span>
                  </div>
                ) : null}
                {(p.reference || p.note) && (
                  <p className="mt-1 text-slate-500">
                    {p.reference ? `Ref: ${p.reference}` : ""}
                    {p.reference && p.note ? " · " : ""}
                    {p.note ?? ""}
                  </p>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={deletingId === p.id}
                  onClick={() => handleDelete(p)}
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  Anular pago
                </button>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <p className="p-6 text-center text-sm text-slate-500">
              No hay pagos registrados que coincidan con el filtro.
            </p>
          )}
        </div>

        {/* Tabla escritorio */}
        <div className="hidden overflow-x-auto p-4 md:block">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="pb-3 font-semibold">Fecha</th>
                <th className="pb-3 font-semibold">Cliente</th>
                <th className="pb-3 font-semibold">Concepto</th>
                <th className="pb-3 font-semibold">Método / Ref</th>
                <th className="pb-3 font-semibold">Monto</th>
                <th className="pb-3 text-right font-semibold">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/70">
                  <td className="py-3 pr-3 whitespace-nowrap text-xs text-slate-600">
                    {formatDateTime(p.payment_date)}
                  </td>

                  <td className="py-3 pr-3">
                    <p className="font-semibold text-slate-900">
                      {p.customer?.full_name ?? "—"}
                    </p>
                    <p className="text-xs text-slate-500">
                      {p.customer?.phone ?? ""}
                    </p>
                  </td>

                  <td className="py-3 pr-3">
                    {p.repair_order ? (
                      <div>
                        <span className="inline-flex rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-800">
                          Taller
                        </span>{" "}
                        <Link
                          href={`/reparaciones/${p.repair_order.id}/ticket`}
                          className="font-medium text-slate-800 hover:text-blue-600 hover:underline"
                        >
                          Orden #{p.repair_order.order_number} ·{" "}
                          {p.repair_order.brand} {p.repair_order.model}
                        </Link>
                      </div>
                    ) : p.subscription ? (
                      <div>
                        <span className="inline-flex rounded bg-purple-50 px-1.5 py-0.5 text-[11px] font-semibold text-purple-800">
                          Software
                        </span>{" "}
                        <span className="font-medium text-slate-800">
                          {p.subscription.system_name}
                        </span>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                    {p.note && (
                      <p className="text-xs text-slate-500">{p.note}</p>
                    )}
                  </td>

                  <td className="py-3 pr-3">
                    <p className="font-medium text-slate-800">
                      {METHOD_LABELS[p.payment_method]}
                    </p>
                    {p.reference && (
                      <p className="text-xs text-slate-500">
                        Ref: {p.reference}
                      </p>
                    )}
                  </td>

                  <td className="py-3 pr-3">
                    <span className="font-bold text-emerald-700">
                      ${Number(p.amount).toFixed(2)}
                    </span>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {(p.periods_covered ?? 1) > 1 && (
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                          {p.periods_covered}p
                        </span>
                      )}
                      {Number(p.discount ?? 0) > 0 && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          −${Number(p.discount).toFixed(2)}
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="py-3 text-right">
                    <button
                      type="button"
                      disabled={deletingId === p.id}
                      onClick={() => handleDelete(p)}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                    >
                      Anular
                    </button>
                  </td>
                </tr>
              ))}

              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="py-10 text-center text-sm text-slate-500"
                  >
                    No hay pagos registrados que coincidan con el filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
