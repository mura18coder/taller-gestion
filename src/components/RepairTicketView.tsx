"use client";

import React, { useState } from "react";
import Link from "next/link";
import { buildTelegramUrl } from "@/lib/telegram";
import type {
  IntakeChecklist,
  Payment,
  PaymentMethod,
  RepairOrder,
  RepairWorkStatus,
} from "@/types/database";

interface RepairTicketViewProps {
  order: RepairOrder;
  payments: Payment[];
}

const CHECKLIST_LABELS: Array<{ key: keyof IntakeChecklist; label: string }> = [
  { key: "forro", label: "Forro / Funda" },
  { key: "sim", label: "Tarjeta SIM" },
  { key: "sd", label: "Memoria SD" },
  { key: "cargador", label: "Cargador" },
  { key: "cable", label: "Cable USB" },
  { key: "enciende", label: "Enciende" },
  { key: "pantalla_danada", label: "Pantalla dañada" },
  { key: "rayones", label: "Rayones / Golpes" },
  { key: "humedad", label: "Indicios humedad" },
];

const WORK_STATUS_TEXT: Record<RepairWorkStatus, string> = {
  recibido: "Recibido",
  en_revision: "En revisión",
  esperando_repuesto: "Esperando repuesto",
  listo_entrega: "Listo para entrega",
  entregado: "Entregado",
};

const METHOD_LABELS: Record<PaymentMethod, string> = {
  efectivo: "Efectivo",
  transferencia: "Transferencia",
  pago_movil: "Pago Móvil",
  zelle: "Zelle",
  tarjeta: "Tarjeta",
  binance: "Binance",
  otro: "Otro",
};

function fmtDate(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("es-VE", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

export function RepairTicketView({ order, payments }: RepairTicketViewProps) {
  const [format, setFormat] = useState<"a4" | "thermal">("a4");
  const businessName =
    process.env.NEXT_PUBLIC_BUSINESS_NAME || "Taller Técnico & Soporte";
  const currency = process.env.NEXT_PUBLIC_DEFAULT_CURRENCY || "USD";

  const activeItems = CHECKLIST_LABELS.filter(
    (item) => order.intake_checklist?.[item.key]
  );

  const summaryText = [
    `${businessName} — Orden #${order.order_number}`,
    `Cliente: ${order.customer?.full_name ?? "—"}`,
    `Equipo: ${order.brand} ${order.model}${order.serial_imei ? ` (S/N: ${order.serial_imei})` : ""}`,
    `Falla: ${order.reported_issue}`,
    order.diagnosis ? `Diagnóstico: ${order.diagnosis}` : null,
    `Estado: ${WORK_STATUS_TEXT[order.work_status]}`,
    `Total: ${currency} ${Number(order.precio_cobrado).toFixed(2)} | Abonado: ${currency} ${Number(order.monto_pagado).toFixed(2)} | Saldo: ${currency} ${Number(order.saldo_pendiente).toFixed(2)}`,
  ]
    .filter(Boolean)
    .join("\n");

  const telegramUrl = order.customer
    ? buildTelegramUrl({
        username: order.customer.telegram_username,
        phone: order.customer.phone,
        message: summaryText,
      })
    : null;

  return (
    <div className="min-h-screen bg-slate-100 px-3 py-4 sm:py-6 print:min-h-0 print:bg-white print:p-0">
      {/* Barra de acciones (oculta al imprimir) */}
      <div className="mx-auto mb-4 flex max-w-3xl flex-col gap-2.5 sm:mb-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between print:hidden">
        <Link
          href="/reparaciones"
          className="w-fit rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          ← Volver a Reparaciones
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setFormat("a4")}
              className={`rounded-md px-2.5 py-1 transition ${
                format === "a4"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Carta / A4
            </button>
            <button
              type="button"
              onClick={() => setFormat("thermal")}
              className={`rounded-md px-2.5 py-1 transition ${
                format === "thermal"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Térmico 80mm
            </button>
          </div>

          {telegramUrl && (
            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 rounded-lg bg-sky-600 px-3 py-2 text-center text-xs font-semibold text-white hover:bg-sky-700 sm:flex-none sm:py-1.5"
            >
              Telegram
            </a>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 rounded-lg bg-slate-900 px-4 py-2 text-center text-xs font-semibold text-white hover:bg-slate-800 sm:flex-none sm:py-1.5"
          >
            Imprimir / PDF
          </button>
        </div>
      </div>

      {/* Documento imprimible */}
      <article
        className={`ticket-sheet mx-auto bg-white text-slate-900 shadow-sm print:shadow-none ${
          format === "thermal"
            ? "max-w-[302px] border border-slate-300 p-4 font-mono text-[11px] leading-snug print:max-w-[80mm] print:border-0"
            : "max-w-3xl rounded-2xl border border-slate-200 p-5 text-sm sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-2"
        }`}
      >
        {/* Cabecera */}
        <header
          className={`border-b border-slate-300 pb-4 ${
            format === "thermal"
              ? "text-center"
              : "flex flex-wrap items-start justify-between gap-4"
          }`}
        >
          <div>
            <h1
              className={
                format === "thermal"
                  ? "text-sm font-bold uppercase"
                  : "text-xl font-bold tracking-tight"
              }
            >
              {businessName}
            </h1>
            <p className="text-xs text-slate-500">
              Comprobante de Recepción y Servicio Técnico
            </p>
          </div>

          <div className={format === "thermal" ? "mt-2" : "text-right"}>
            <p className="text-base font-bold">ORDEN #{order.order_number}</p>
            <p className="text-xs text-slate-600">
              Ingreso: {fmtDate(order.created_at)}
            </p>
            {order.promised_date && (
              <p className="text-xs text-slate-600">
                Entrega est.: {order.promised_date.slice(0, 10)}
              </p>
            )}
            <span className="mt-1 inline-block rounded border border-slate-300 px-2 py-0.5 text-[11px] font-semibold uppercase">
              {WORK_STATUS_TEXT[order.work_status]}
            </span>
          </div>
        </header>

        {/* Datos cliente y equipo */}
        <section
          className={`border-b border-slate-200 py-4 ${
            format === "thermal"
              ? "space-y-3"
              : "grid grid-cols-1 gap-6 sm:grid-cols-2"
          }`}
        >
          <div>
            <h2 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Datos del Cliente
            </h2>
            <p className="font-semibold">{order.customer?.full_name ?? "—"}</p>
            <p>Tel: {order.customer?.phone ?? "—"}</p>
            {order.customer?.telegram_username && (
              <p>Telegram: @{order.customer.telegram_username}</p>
            )}
            {order.customer?.email && <p>Email: {order.customer.email}</p>}
          </div>

          <div>
            <h2 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Datos del Equipo
            </h2>
            <p className="font-semibold">
              {order.brand} {order.model} ({order.device_type})
            </p>
            {order.serial_imei && <p>Serial / IMEI: {order.serial_imei}</p>}
            <p>
              <strong>Falla:</strong> {order.reported_issue}
            </p>
            {order.diagnosis && (
              <p>
                <strong>Diagnóstico:</strong> {order.diagnosis}
              </p>
            )}
          </div>
        </section>

        {/* Checklist de recepción */}
        <section className="border-b border-slate-200 py-4">
          <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Checklist de Recepción
          </h2>

          {format === "thermal" ? (
            <p>
              {activeItems.length > 0
                ? activeItems.map((i) => `[x] ${i.label}`).join(" · ")
                : "Sin accesorios ni observaciones marcadas."}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 text-xs sm:grid-cols-3">
              {CHECKLIST_LABELS.map((item) => {
                const checked = Boolean(order.intake_checklist?.[item.key]);
                return (
                  <div
                    key={item.key}
                    className={`flex items-center gap-1.5 rounded border px-2 py-1 ${
                      checked
                        ? "border-slate-400 bg-slate-100 font-semibold"
                        : "border-slate-200 text-slate-400"
                    }`}
                  >
                    <span>{checked ? "☑" : "☐"}</span>
                    <span>{item.label}</span>
                  </div>
                );
              })}
            </div>
          )}

          {order.intake_notes && (
            <p className="mt-2.5 text-xs text-slate-700">
              <strong>Observaciones:</strong> {order.intake_notes}
            </p>
          )}
        </section>

        {/* Resumen financiero */}
        <section className="border-b border-slate-200 py-4">
          <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Resumen Financiero
          </h2>

          <div className="space-y-1">
            <div className="flex justify-between">
              <span>Total del servicio</span>
              <span className="font-semibold">
                {currency} {Number(order.precio_cobrado).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Total abonado</span>
              <span className="font-semibold">
                {currency} {Number(order.monto_pagado).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-300 pt-1.5 text-base font-bold">
              <span>Saldo pendiente</span>
              <span>
                {currency} {Number(order.saldo_pendiente).toFixed(2)}
              </span>
            </div>
          </div>

          {payments.length > 0 && (
            <div className="mt-3 border-t border-dashed border-slate-300 pt-2">
              <p className="mb-1 text-[11px] font-semibold uppercase text-slate-500">
                Detalle de abonos
              </p>
              <ul className="space-y-0.5 text-xs text-slate-700">
                {payments.map((p) => (
                  <li key={p.id} className="flex justify-between gap-2">
                    <span>
                      {fmtDate(p.payment_date)} · {METHOD_LABELS[p.payment_method]}
                      {p.reference ? ` (${p.reference})` : ""}
                    </span>
                    <span className="font-semibold">
                      {currency} {Number(p.amount).toFixed(2)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Condiciones y firmas */}
        <footer className="pt-4 text-[11px] text-slate-600">
          <p>
            Condiciones: Presentar este comprobante para el retiro del equipo.
            El taller no se hace responsable por equipos abandonados después de
            30 días de notificada su entrega, ni por pérdida de información en
            equipos sin respaldo previo.
          </p>

          {format === "a4" ? (
            <div className="mt-10 grid grid-cols-2 gap-10 text-center text-xs text-slate-700">
              <div className="border-t border-slate-400 pt-2">
                Firma del Cliente ({order.customer?.full_name ?? "Cliente"})
              </div>
              <div className="border-t border-slate-400 pt-2">
                Recibido / Entregado por ({businessName})
              </div>
            </div>
          ) : (
            <div className="mt-4 border-t border-dashed border-slate-400 pt-2 text-center">
              <p>¡Gracias por su confianza!</p>
            </div>
          )}
        </footer>
      </article>
    </div>
  );
}
