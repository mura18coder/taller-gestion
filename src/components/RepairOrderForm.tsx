"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DEFAULT_INTAKE_CHECKLIST,
  type Customer,
  type IntakeChecklist,
  type PaymentMethod,
  type RepairOrder,
  type RepairWorkStatus,
} from "@/types/database";

interface RepairOrderFormProps {
  customers: Pick<
    Customer,
    "id" | "full_name" | "phone" | "repair_orders_count" | "pending_balance"
  >[];
  onCreated?: (order: RepairOrder) => void;
}

const CHECKLIST_ITEMS: Array<{
  key: keyof IntakeChecklist;
  label: string;
  group: "accesorios" | "estado";
}> = [
  { key: "forro", label: "Trae forro / funda", group: "accesorios" },
  { key: "sim", label: "Trae tarjeta SIM", group: "accesorios" },
  { key: "sd", label: "Trae memoria SD", group: "accesorios" },
  { key: "cargador", label: "Trae cargador", group: "accesorios" },
  { key: "cable", label: "Trae cable USB", group: "accesorios" },
  { key: "enciende", label: "Equipo enciende", group: "estado" },
  { key: "pantalla_danada", label: "Pantalla dañada / rota", group: "estado" },
  { key: "rayones", label: "Rayones / golpes visibles", group: "estado" },
  { key: "humedad", label: "Indicios de humedad", group: "estado" },
];

const WORK_STATUS_OPTIONS: Array<{ value: RepairWorkStatus; label: string }> = [
  { value: "recibido", label: "Recibido" },
  { value: "en_revision", label: "En revisión" },
  { value: "esperando_repuesto", label: "Esperando repuesto" },
  { value: "listo_entrega", label: "Listo para entrega" },
  { value: "entregado", label: "Entregado" },
];

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: "efectivo", label: "Efectivo" },
  { value: "transferencia", label: "Transferencia" },
  { value: "pago_movil", label: "Pago Móvil" },
  { value: "zelle", label: "Zelle" },
  { value: "tarjeta", label: "Tarjeta" },
  { value: "binance", label: "Binance / USDT" },
  { value: "otro", label: "Otro" },
];

export function RepairOrderForm({ customers, onCreated }: RepairOrderFormProps) {
  const router = useRouter();
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "");
  const [deviceType, setDeviceType] = useState("telefono");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [serialImei, setSerialImei] = useState("");
  const [reportedIssue, setReportedIssue] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [checklist, setChecklist] = useState<IntakeChecklist>({
    ...DEFAULT_INTAKE_CHECKLIST,
  });
  const [intakeNotes, setIntakeNotes] = useState("");
  const [workStatus, setWorkStatus] = useState<RepairWorkStatus>("recibido");
  const [promisedDate, setPromisedDate] = useState("");

  // Campos financieros controlados como string para mejor UX al escribir decimales
  const [precioInput, setPrecioInput] = useState("0");
  const [costoInput, setCostoInput] = useState("0");
  const [abonoInput, setAbonoInput] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("efectivo");

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
    createdOrderId?: string;
  } | null>(null);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId),
    [customers, customerId]
  );

  // Cálculo financiero en vivo
  const financials = useMemo(() => {
    const precio = Math.max(parseFloat(precioInput) || 0, 0);
    const costo = Math.max(parseFloat(costoInput) || 0, 0);
    const abono = Math.max(parseFloat(abonoInput) || 0, 0);
    const gananciaNeta = precio - costo;
    const margenPct = precio > 0 ? (gananciaNeta / precio) * 100 : 0;
    const saldoPendiente = Math.max(precio - abono, 0);

    let paymentStatus: "pagado" | "parcial" | "pendiente" = "pendiente";
    if (precio === 0 || abono >= precio) paymentStatus = "pagado";
    else if (abono > 0) paymentStatus = "parcial";

    return {
      precio,
      costo,
      abono,
      gananciaNeta,
      margenPct,
      saldoPendiente,
      paymentStatus,
    };
  }, [precioInput, costoInput, abonoInput]);

  const toggleChecklistItem = (key: keyof IntakeChecklist) => {
    setChecklist((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);

    if (!customerId) {
      setFeedback({ type: "error", text: "Selecciona un cliente." });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/repair-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: customerId,
          device_type: deviceType,
          brand,
          model,
          serial_imei: serialImei || undefined,
          reported_issue: reportedIssue,
          diagnosis: diagnosis || undefined,
          intake_checklist: checklist,
          intake_notes: intakeNotes || undefined,
          precio_cobrado: financials.precio,
          costo_repuesto: financials.costo,
          abono_inicial: financials.abono,
          payment_method: paymentMethod,
          work_status: workStatus,
          promised_date: promisedDate ? `${promisedDate}T18:00:00Z` : null,
        }),
      });

      const payload = (await response.json()) as {
        data?: RepairOrder;
        error?: string;
        warning?: string;
      };

      if (!response.ok || !payload.data) {
        throw new Error(payload.error ?? "No se pudo registrar la orden.");
      }

      setFeedback({
        type: "success",
        text:
          payload.warning ??
          `Orden #${payload.data.order_number} registrada con éxito.`,
        createdOrderId: payload.data.id,
      });

      // Reset de campos del equipo
      setBrand("");
      setModel("");
      setSerialImei("");
      setReportedIssue("");
      setDiagnosis("");
      setChecklist({ ...DEFAULT_INTAKE_CHECKLIST });
      setIntakeNotes("");
      setPrecioInput("0");
      setCostoInput("0");
      setAbonoInput("0");
      setPromisedDate("");

      onCreated?.(payload.data);
      router.refresh();
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Error inesperado.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:space-y-6 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Nueva Orden de Reparación
          </h2>
          <p className="text-sm text-slate-500">
            Registra la recepción física, observaciones de ingreso y finanzas del
            trabajo.
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">
          Ganancia automática en vivo
        </span>
      </div>

      {/* Sección 1: Cliente y datos del equipo */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className="md:col-span-2 lg:col-span-1">
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Cliente *
          </label>
          <select
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="">-- Seleccionar cliente --</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name} ({c.repair_orders_count} trabajos)
              </option>
            ))}
          </select>
          {selectedCustomer && (
            <p className="mt-1 text-xs text-slate-500">
              Tel: {selectedCustomer.phone} · Trabajos:{" "}
              <strong className="text-slate-700">
                {selectedCustomer.repair_orders_count}
              </strong>{" "}
              · Saldo actual:{" "}
              <strong
                className={
                  selectedCustomer.pending_balance > 0
                    ? "text-rose-600"
                    : "text-emerald-600"
                }
              >
                ${selectedCustomer.pending_balance.toFixed(2)}
              </strong>
            </p>
          )}
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Tipo de equipo *
          </label>
          <select
            value={deviceType}
            onChange={(e) => setDeviceType(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            <option value="telefono">Teléfono / Celular</option>
            <option value="pc_laptop">PC / Laptop</option>
            <option value="tablet">Tablet</option>
            <option value="electronico">Equipo electrónico</option>
            <option value="impresora">Impresora / Punto de venta</option>
            <option value="otro">Otro</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Estado del trabajo
          </label>
          <select
            value={workStatus}
            onChange={(e) => setWorkStatus(e.target.value as RepairWorkStatus)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            {WORK_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Marca *
          </label>
          <input
            type="text"
            required
            placeholder="Ej. Samsung, Apple, HP"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Modelo *
          </label>
          <input
            type="text"
            required
            placeholder="Ej. Galaxy A54, MacBook Air M2"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Serial / IMEI
          </label>
          <input
            type="text"
            placeholder="Opcional"
            value={serialImei}
            onChange={(e) => setSerialImei(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="md:col-span-2">
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Falla reportada por el cliente *
          </label>
          <input
            type="text"
            required
            placeholder="Ej. No carga, pantalla negra tras caída, no conecta a Wi-Fi"
            value={reportedIssue}
            onChange={(e) => setReportedIssue(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Diagnóstico inicial
          </label>
          <input
            type="text"
            placeholder="Opcional"
            value={diagnosis}
            onChange={(e) => setDiagnosis(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Fecha estimada de entrega
          </label>
          <input
            type="date"
            value={promisedDate}
            onChange={(e) => setPromisedDate(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
      </div>

      {/* Sección 2: Checklist de recepción (JSONB) + Textarea de observación de ingreso */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">
            Checklist de Recepción del Equipo
          </h3>
          <span className="text-xs text-slate-500">
            Marca lo que trae y las condiciones físicas al ingresar
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {CHECKLIST_ITEMS.map((item) => {
            const active = checklist[item.key];
            const isDamageFlag =
              item.key === "pantalla_danada" ||
              item.key === "rayones" ||
              item.key === "humedad";

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleChecklistItem(item.key)}
                aria-pressed={active}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition ${
                  active
                    ? isDamageFlag
                      ? "border-amber-400 bg-amber-50 text-amber-900 shadow-xs"
                      : "border-blue-500 bg-blue-50 text-blue-900 shadow-xs"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                }`}
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${
                    active
                      ? isDamageFlag
                        ? "border-amber-500 bg-amber-500 text-white"
                        : "border-blue-600 bg-blue-600 text-white"
                      : "border-slate-300 bg-white"
                  }`}
                >
                  {active ? "✓" : ""}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div>
          <label
            htmlFor="intake-notes"
            className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600"
          >
            Observación de ingreso (accesorios adicionales, daños previos,
            contraseña/patrón)
          </label>
          <textarea
            id="intake-notes"
            rows={3}
            value={intakeNotes}
            onChange={(e) => setIntakeNotes(e.target.value)}
            placeholder="Ej. Llega con tapa trasera levantada, sin tornillos inferiores, borde derecho golpeado. Cliente entrega estuche negro y deja clave de desbloqueo."
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
      </div>

      {/* Sección 3: Finanzas de la orden y cálculo en vivo */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Precio cobrado (USD) *
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={precioInput}
              onChange={(e) => setPrecioInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Costo de repuesto (USD)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={costoInput}
              onChange={(e) => setCostoInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Abono inicial (USD)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={abonoInput}
              onChange={(e) => setAbonoInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Método de pago (si abona)
            </label>
            <select
              value={paymentMethod}
              onChange={(e) =>
                setPaymentMethod(e.target.value as PaymentMethod)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Resumen financiero en vivo */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-900 p-4 text-white lg:col-span-5">
          <div className="flex items-center justify-between text-xs uppercase tracking-wider text-slate-400">
            <span>Resumen financiero en vivo</span>
            <span
              className={`rounded-full px-2 py-0.5 font-semibold ${
                financials.paymentStatus === "pagado"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : financials.paymentStatus === "parcial"
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-rose-500/20 text-rose-300"
              }`}
            >
              {financials.paymentStatus}
            </span>
          </div>

          <div className="my-3 grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs text-slate-400">Ganancia neta</p>
              <p
                className={`text-2xl font-bold ${
                  financials.gananciaNeta >= 0
                    ? "text-emerald-400"
                    : "text-rose-400"
                }`}
              >
                ${financials.gananciaNeta.toFixed(2)}
              </p>
              <p className="text-[11px] text-slate-400">
                Margen: {financials.margenPct.toFixed(1)}%
              </p>
            </div>

            <div>
              <p className="text-xs text-slate-400">Saldo pendiente</p>
              <p
                className={`text-2xl font-bold ${
                  financials.saldoPendiente > 0
                    ? "text-amber-300"
                    : "text-slate-200"
                }`}
              >
                ${financials.saldoPendiente.toFixed(2)}
              </p>
              <p className="text-[11px] text-slate-400">
                Cobrado: ${financials.precio.toFixed(2)}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-400">
            Fórmula: precio cobrado (${financials.precio.toFixed(2)}) − repuesto
            (${financials.costo.toFixed(2)})
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <span>{feedback.text}</span>
          {feedback.createdOrderId && (
            <Link
              href={`/reparaciones/${feedback.createdOrderId}/ticket`}
              className="rounded-md bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Imprimir Ticket
            </Link>
          )}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:py-2.5"
        >
          {submitting ? "Guardando orden..." : "Registrar Orden de Reparación"}
        </button>
      </div>
    </form>
  );
}
