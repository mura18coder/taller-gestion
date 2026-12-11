"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RepairOrderForm } from "@/components/RepairOrderForm";
import { buildTelegramMessage, buildTelegramUrl } from "@/lib/telegram";
import type {
  Customer,
  PaymentMethod,
  PaymentStatus,
  RepairOrder,
  RepairWorkStatus,
} from "@/types/database";

interface RepairsManagerProps {
  initialOrders: RepairOrder[];
  customers: Pick<
    Customer,
    "id" | "full_name" | "phone" | "repair_orders_count" | "pending_balance"
  >[];
}

const WORK_STATUS_LABELS: Record<RepairWorkStatus, { label: string; badge: string }> = {
  recibido: { label: "Recibido", badge: "bg-slate-100 text-slate-700 border-slate-200" },
  en_revision: { label: "En revisión", badge: "bg-blue-50 text-blue-800 border-blue-200" },
  esperando_repuesto: {
    label: "Esperando repuesto",
    badge: "bg-amber-50 text-amber-800 border-amber-200",
  },
  listo_entrega: {
    label: "Listo para entrega",
    badge: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  entregado: { label: "Entregado", badge: "bg-purple-50 text-purple-800 border-purple-200" },
};

const PAYMENT_STATUS_BADGES: Record<PaymentStatus, string> = {
  pendiente: "bg-rose-50 text-rose-700 border-rose-200",
  parcial: "bg-amber-50 text-amber-800 border-amber-200",
  pagado: "bg-emerald-50 text-emerald-800 border-emerald-200",
};

export function RepairsManager({ initialOrders, customers }: RepairsManagerProps) {
  const router = useRouter();
  const [orders, setOrders] = useState<RepairOrder[]>(initialOrders);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [search, setSearch] = useState("");
  const [workFilter, setWorkFilter] = useState<RepairWorkStatus | "all">("all");
  const [payFilter, setPayFilter] = useState<PaymentStatus | "all">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "info" | "error";
    text: string;
    telegramUrl?: string | null;
  } | null>(null);

  // Modal editar orden
  const [editing, setEditing] = useState<RepairOrder | null>(null);
  const [editBrand, setEditBrand] = useState("");
  const [editModel, setEditModel] = useState("");
  const [editSerial, setEditSerial] = useState("");
  const [editIssue, setEditIssue] = useState("");
  const [editDiagnosis, setEditDiagnosis] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editPrecio, setEditPrecio] = useState("0");
  const [editCosto, setEditCosto] = useState("0");
  const [editStatus, setEditStatus] = useState<RepairWorkStatus>("recibido");
  const [editPromisedDate, setEditPromisedDate] = useState("");
  const [notifyReadyOnSave, setNotifyReadyOnSave] = useState(false);

  // Modal abono / pago
  const [payingOrder, setPayingOrder] = useState<RepairOrder | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payDiscount, setPayDiscount] = useState("0");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("efectivo");
  const [payReference, setPayReference] = useState("");
  const [payNote, setPayNote] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (workFilter !== "all" && o.work_status !== workFilter) return false;
      if (payFilter !== "all" && o.payment_status !== payFilter) return false;
      if (!q) return true;
      return (
        String(o.order_number).includes(q) ||
        o.brand.toLowerCase().includes(q) ||
        o.model.toLowerCase().includes(q) ||
        o.reported_issue.toLowerCase().includes(q) ||
        (o.serial_imei?.toLowerCase().includes(q) ?? false) ||
        (o.customer?.full_name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [orders, workFilter, payFilter, search]);

  const kpis = useMemo(() => {
    const openCount = orders.filter((o) => o.work_status !== "entregado").length;
    const readyCount = orders.filter((o) => o.work_status === "listo_entrega").length;
    const pendingTotal = orders.reduce((acc, o) => acc + Number(o.saldo_pendiente), 0);
    const netProfit = orders.reduce((acc, o) => acc + Number(o.ganancia_neta), 0);
    return { openCount, readyCount, pendingTotal, netProfit };
  }, [orders]);

  function openEditModal(order: RepairOrder) {
    setEditing(order);
    setEditBrand(order.brand);
    setEditModel(order.model);
    setEditSerial(order.serial_imei ?? "");
    setEditIssue(order.reported_issue);
    setEditDiagnosis(order.diagnosis ?? "");
    setEditNotes(order.intake_notes ?? "");
    setEditPrecio(String(order.precio_cobrado));
    setEditCosto(String(order.costo_repuesto));
    setEditStatus(order.work_status);
    setEditPromisedDate(order.promised_date ? order.promised_date.slice(0, 10) : "");
    setNotifyReadyOnSave(false);
    setBanner(null);
  }

  async function handleQuickStatusChange(
    order: RepairOrder,
    nextStatus: RepairWorkStatus
  ) {
    setBusyId(order.id);
    setBanner(null);
    const shouldNotify = nextStatus === "listo_entrega";

    try {
      const res = await fetch(`/api/repair-orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          work_status: nextStatus,
          notify_telegram_ready: shouldNotify,
        }),
      });
      const json = (await res.json()) as {
        data?: RepairOrder;
        telegramStatus?: string | null;
        telegramFallbackUrl?: string | null;
        error?: string;
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error ?? "No se pudo cambiar el estado.");
      }

      setOrders((prev) =>
        prev.map((item) => (item.id === order.id ? json.data! : item))
      );

      setBanner({
        type: "info",
        text: shouldNotify
          ? `Orden #${order.order_number} marcada como Listo para entrega. Notificación Telegram: ${json.telegramStatus ?? "procesada"}.`
          : `Orden #${order.order_number} actualizada a "${WORK_STATUS_LABELS[nextStatus].label}".`,
        telegramUrl: json.telegramFallbackUrl,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error actualizando orden.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEdit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    setBusyId(editing.id);
    setBanner(null);

    try {
      const res = await fetch(`/api/repair-orders/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand: editBrand,
          model: editModel,
          serial_imei: editSerial || null,
          reported_issue: editIssue,
          diagnosis: editDiagnosis || null,
          intake_notes: editNotes || null,
          precio_cobrado: Number(editPrecio) || 0,
          costo_repuesto: Number(editCosto) || 0,
          work_status: editStatus,
          promised_date: editPromisedDate ? `${editPromisedDate}T18:00:00Z` : null,
          notify_telegram_ready: notifyReadyOnSave,
        }),
      });
      const json = (await res.json()) as {
        data?: RepairOrder;
        telegramFallbackUrl?: string | null;
        error?: string;
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error ?? "No se pudo actualizar la orden.");
      }

      setOrders((prev) =>
        prev.map((item) => (item.id === editing.id ? json.data! : item))
      );
      setBanner({
        type: "info",
        text: `Orden #${json.data.order_number} actualizada exitosamente.`,
        telegramUrl: json.telegramFallbackUrl,
      });
      setEditing(null);
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error guardando cambios.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSubmitPayment(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!payingOrder) return;
    const amount = Math.max(Number(payAmount) || 0, 0);
    const discount = Math.max(Number(payDiscount) || 0, 0);
    if (!(amount + discount > 0)) return;

    setBusyId(payingOrder.id);
    setBanner(null);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: payingOrder.customer_id,
          repair_order_id: payingOrder.id,
          amount,
          discount,
          payment_method: payMethod,
          reference: payReference || undefined,
          note: payNote || undefined,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Error registrando pago.");

      // Recargar orden actualizada desde API
      const refreshedRes = await fetch(`/api/repair-orders/${payingOrder.id}`);
      const refreshedJson = (await refreshedRes.json()) as { data?: RepairOrder };
      if (refreshedJson.data) {
        setOrders((prev) =>
          prev.map((o) => (o.id === payingOrder.id ? refreshedJson.data! : o))
        );
      }

      setBanner({
        type: "info",
        text: `Abono de $${amount.toFixed(2)}${discount > 0 ? ` (descuento $${discount.toFixed(2)})` : ""} aplicado a la orden #${payingOrder.order_number}.`,
      });
      setPayingOrder(null);
      setPayDiscount("0");
      setPayReference("");
      setPayNote("");
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error registrando abono.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(order: RepairOrder) {
    if (
      !window.confirm(
        `¿Eliminar la orden #${order.order_number} (${order.brand} ${order.model})? También se eliminarán los pagos asociados a esta orden.`
      )
    ) {
      return;
    }

    setBusyId(order.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/repair-orders/${order.id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "No se pudo eliminar.");

      setOrders((prev) => prev.filter((o) => o.id !== order.id));
      setBanner({
        type: "info",
        text: `Orden #${order.order_number} eliminada.`,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error al eliminar orden.",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Órdenes de Reparación
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Control de taller, estados de trabajo, abonos y avisos automáticos
            por Telegram.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700 sm:w-auto"
        >
          {showCreateForm ? "Ocultar Formulario" : "+ Nueva Orden"}
        </button>
      </div>

      {/* KPIs Taller */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-slate-500">
            Órdenes activas
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{kpis.openCount}</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-emerald-700">
            Listas para entrega
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-900">
            {kpis.readyCount}
          </p>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-rose-700">
            Por cobrar taller
          </p>
          <p className="mt-1 text-2xl font-bold text-rose-900">
            ${kpis.pendingTotal.toFixed(2)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-slate-500">
            Ganancia neta acumulada
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            ${kpis.netProfit.toFixed(2)}
          </p>
        </div>
      </div>

      {showCreateForm &&
        (customers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
            Primero debes crear un cliente en{" "}
            <Link href="/clientes" className="font-semibold text-blue-600 underline">
              Clientes
            </Link>{" "}
            para poder registrar órdenes de reparación.
          </div>
        ) : (
          <RepairOrderForm
            customers={customers}
            onCreated={(newOrder) => {
              setOrders((prev) => [newOrder, ...prev]);
              setShowCreateForm(false);
            }}
          />
        ))}

      {banner && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${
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

      {/* Tabla de órdenes */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2.5 border-b border-slate-100 p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:p-4">
          <span className="text-sm font-semibold text-slate-700">
            {filtered.length} de {orders.length} orden(es)
          </span>

          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar #orden, cliente, marca, modelo..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none sm:w-56 sm:py-1.5"
            />
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <select
                value={workFilter}
                onChange={(e) =>
                  setWorkFilter(e.target.value as RepairWorkStatus | "all")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 sm:w-auto sm:py-1.5"
              >
                <option value="all">Estados</option>
                <option value="recibido">Recibido</option>
                <option value="en_revision">En revisión</option>
                <option value="esperando_repuesto">Esperando repuesto</option>
                <option value="listo_entrega">Listo entrega</option>
                <option value="entregado">Entregado</option>
              </select>
              <select
                value={payFilter}
                onChange={(e) =>
                  setPayFilter(e.target.value as PaymentStatus | "all")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 sm:w-auto sm:py-1.5"
              >
                <option value="all">Pagos</option>
                <option value="pendiente">Pendiente</option>
                <option value="parcial">Parcial</option>
                <option value="pagado">Pagado</option>
              </select>
            </div>
          </div>
        </div>

        {/* Tarjetas móvil */}
        <div className="divide-y divide-slate-100 md:hidden">
          {filtered.map((o) => {
            const readyMsg = buildTelegramMessage("repair_ready", {
              customerName: o.customer?.full_name ?? "Cliente",
              orderNumber: o.order_number,
              deviceLabel: `${o.brand} ${o.model}`,
              amount: Number(o.saldo_pendiente),
            });
            const tgUrl = o.customer
              ? buildTelegramUrl({
                  username: o.customer.telegram_username,
                  phone: o.customer.phone,
                  message: readyMsg,
                })
              : null;

            return (
              <div key={o.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      #{o.order_number} · {o.brand} {o.model}
                    </p>
                    <p className="text-xs text-slate-600">
                      {o.customer?.full_name ?? "—"}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {o.reported_issue}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PAYMENT_STATUS_BADGES[o.payment_status]}`}
                  >
                    {o.payment_status}
                  </span>
                </div>

                <div>
                  <select
                    disabled={busyId === o.id}
                    value={o.work_status}
                    onChange={(e) =>
                      handleQuickStatusChange(
                        o,
                        e.target.value as RepairWorkStatus
                      )
                    }
                    className={`w-full rounded-lg border px-2.5 py-2 text-xs font-semibold ${WORK_STATUS_LABELS[o.work_status].badge}`}
                  >
                    <option value="recibido">Estado: Recibido</option>
                    <option value="en_revision">Estado: En revisión</option>
                    <option value="esperando_repuesto">
                      Estado: Esperando repuesto
                    </option>
                    <option value="listo_entrega">Estado: Listo entrega</option>
                    <option value="entregado">Estado: Entregado</option>
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-center text-xs">
                  <div>
                    <span className="text-slate-500">Cobro</span>
                    <p className="font-semibold text-slate-800">
                      ${Number(o.precio_cobrado).toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Ganancia</span>
                    <p className="font-semibold text-emerald-700">
                      ${Number(o.ganancia_neta).toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Saldo</span>
                    <p
                      className={`font-bold ${
                        Number(o.saldo_pendiente) > 0
                          ? "text-rose-600"
                          : "text-emerald-700"
                      }`}
                    >
                      ${Number(o.saldo_pendiente).toFixed(2)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {Number(o.saldo_pendiente) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayingOrder(o);
                        setPayAmount(String(o.saldo_pendiente));
                      }}
                      className="flex-1 rounded-lg bg-emerald-600 px-2.5 py-2 text-center text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Abonar
                    </button>
                  )}
                  <Link
                    href={`/reparaciones/${o.id}/ticket`}
                    className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Ticket
                  </Link>
                  {tgUrl && (
                    <a
                      href={tgUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-2 text-center text-xs font-semibold text-sky-800 hover:bg-sky-100"
                    >
                      Telegram
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditModal(o)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    disabled={busyId === o.id}
                    onClick={() => handleDelete(o)}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <p className="p-6 text-center text-sm text-slate-500">
              No hay órdenes que coincidan con el filtro.
            </p>
          )}
        </div>

        {/* Tabla escritorio */}
        <div className="hidden overflow-x-auto p-4 md:block">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="pb-3 font-semibold"># / Equipo</th>
                <th className="pb-3 font-semibold">Cliente</th>
                <th className="pb-3 font-semibold">Estado Taller</th>
                <th className="pb-3 font-semibold">Finanzas</th>
                <th className="pb-3 font-semibold">Saldo / Pago</th>
                <th className="pb-3 text-right font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((o) => {
                const readyMsg = buildTelegramMessage("repair_ready", {
                  customerName: o.customer?.full_name ?? "Cliente",
                  orderNumber: o.order_number,
                  deviceLabel: `${o.brand} ${o.model}`,
                  amount: Number(o.saldo_pendiente),
                });
                const tgUrl = o.customer
                  ? buildTelegramUrl({
                      username: o.customer.telegram_username,
                      phone: o.customer.phone,
                      message: readyMsg,
                    })
                  : null;

                return (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 pr-3">
                      <p className="font-semibold text-slate-900">
                        #{o.order_number} · {o.brand} {o.model}
                      </p>
                      <p className="text-xs text-slate-500">
                        {o.reported_issue}
                      </p>
                      {o.diagnosis && (
                        <p className="text-xs text-blue-700">
                          Diag: {o.diagnosis}
                        </p>
                      )}
                    </td>

                    <td className="py-3.5 pr-3">
                      <p className="font-medium text-slate-800">
                        {o.customer?.full_name ?? "—"}
                      </p>
                      <p className="text-xs text-slate-500">
                        {o.customer?.phone ?? ""}
                      </p>
                    </td>

                    <td className="py-3.5 pr-3">
                      <select
                        disabled={busyId === o.id}
                        value={o.work_status}
                        onChange={(e) =>
                          handleQuickStatusChange(
                            o,
                            e.target.value as RepairWorkStatus
                          )
                        }
                        className={`rounded-lg border px-2 py-1 text-xs font-semibold ${WORK_STATUS_LABELS[o.work_status].badge}`}
                      >
                        <option value="recibido">Recibido</option>
                        <option value="en_revision">En revisión</option>
                        <option value="esperando_repuesto">
                          Esperando repuesto
                        </option>
                        <option value="listo_entrega">Listo entrega</option>
                        <option value="entregado">Entregado</option>
                      </select>
                    </td>

                    <td className="py-3.5 pr-3">
                      <p className="font-medium text-slate-800">
                        Cobro: ${Number(o.precio_cobrado).toFixed(2)}
                      </p>
                      <p className="text-xs text-emerald-700">
                        Ganancia: ${Number(o.ganancia_neta).toFixed(2)} (Rep: $
                        {Number(o.costo_repuesto).toFixed(2)})
                      </p>
                    </td>

                    <td className="py-3.5 pr-3">
                      <p
                        className={`font-semibold ${
                          Number(o.saldo_pendiente) > 0
                            ? "text-rose-600"
                            : "text-emerald-700"
                        }`}
                      >
                        ${Number(o.saldo_pendiente).toFixed(2)}
                      </p>
                      <span
                        className={`mt-0.5 inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${PAYMENT_STATUS_BADGES[o.payment_status]}`}
                      >
                        {o.payment_status}
                      </span>
                    </td>

                    <td className="py-3.5 text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {Number(o.saldo_pendiente) > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayingOrder(o);
                              setPayAmount(String(o.saldo_pendiente));
                            }}
                            className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Abonar
                          </button>
                        )}
                        {tgUrl && (
                          <a
                            href={tgUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                          >
                            Telegram
                          </a>
                        )}
                        <Link
                          href={`/reparaciones/${o.id}/ticket`}
                          className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Ticket
                        </Link>
                        <button
                          type="button"
                          onClick={() => openEditModal(o)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={busyId === o.id}
                          onClick={() => handleDelete(o)}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                        >
                          Eliminar
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="py-10 text-center text-sm text-slate-500"
                  >
                    No hay órdenes que coincidan con el filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Editar Orden */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <form
            onSubmit={handleSaveEdit}
            className="max-h-[92dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                Editar Orden #{editing.order_number}
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Marca *
                </label>
                <input
                  type="text"
                  required
                  value={editBrand}
                  onChange={(e) => setEditBrand(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Modelo *
                </label>
                <input
                  type="text"
                  required
                  value={editModel}
                  onChange={(e) => setEditModel(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Serial / IMEI
                </label>
                <input
                  type="text"
                  value={editSerial}
                  onChange={(e) => setEditSerial(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Estado del trabajo
                </label>
                <select
                  value={editStatus}
                  onChange={(e) =>
                    setEditStatus(e.target.value as RepairWorkStatus)
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="recibido">Recibido</option>
                  <option value="en_revision">En revisión</option>
                  <option value="esperando_repuesto">Esperando repuesto</option>
                  <option value="listo_entrega">Listo para entrega</option>
                  <option value="entregado">Entregado</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Falla reportada *
                </label>
                <input
                  type="text"
                  required
                  value={editIssue}
                  onChange={(e) => setEditIssue(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Diagnóstico técnico
                </label>
                <input
                  type="text"
                  value={editDiagnosis}
                  onChange={(e) => setEditDiagnosis(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Precio cobrado (USD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editPrecio}
                  onChange={(e) => setEditPrecio(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Costo repuesto (USD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editCosto}
                  onChange={(e) => setEditCosto(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Fecha estimada de entrega
                </label>
                <input
                  type="date"
                  value={editPromisedDate}
                  onChange={(e) => setEditPromisedDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex items-end">
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-medium text-sky-900">
                  <input
                    type="checkbox"
                    checked={notifyReadyOnSave}
                    onChange={(e) => setNotifyReadyOnSave(e.target.checked)}
                  />
                  Enviar aviso &ldquo;Listo para entrega&rdquo; por Telegram
                </label>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Observaciones de ingreso
                </label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Guardar Cambios
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Abono Reparación */}
      {payingOrder && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <form
            onSubmit={handleSubmitPayment}
            className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6"
          >
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Registrar Abono — Orden #{payingOrder.order_number}
              </h3>
              <p className="text-xs text-slate-500">
                {payingOrder.customer?.full_name} · {payingOrder.brand}{" "}
                {payingOrder.model} (Saldo: $
                {Number(payingOrder.saldo_pendiente).toFixed(2)})
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Monto recibido (USD) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Descuento (USD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={payDiscount}
                  onChange={(e) => {
                    const disc = Math.max(parseFloat(e.target.value) || 0, 0);
                    setPayDiscount(e.target.value);
                    const net = Math.max(
                      Number(payingOrder.saldo_pendiente) - disc,
                      0
                    );
                    setPayAmount(net.toFixed(2));
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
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
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="pago_movil">Pago Móvil</option>
                <option value="zelle">Zelle</option>
                <option value="binance">Binance / USDT</option>
                <option value="tarjeta">Tarjeta</option>
                <option value="otro">Otro</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                Referencia
              </label>
              <input
                type="text"
                value={payReference}
                onChange={(e) => setPayReference(e.target.value)}
                placeholder="Ej. Ref #482910"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                Nota
              </label>
              <input
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="Abono parcial / cancelación final"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingOrder(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Confirmar Abono
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
