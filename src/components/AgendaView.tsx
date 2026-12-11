"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { SoftwareSubscription } from "@/types/database";

interface AgendaViewProps {
  subscriptions: SoftwareSubscription[];
  embedUrl: string | null;
}

export function AgendaView({ subscriptions, embedUrl }: AgendaViewProps) {
  const [syncing, setSyncing] = useState(false);
  const [sendingTg, setSendingTg] = useState(false);
  const [banner, setBanner] = useState<{
    type: "info" | "error";
    text: string;
  } | null>(null);

  async function handleSyncCalendar(notifyTelegramSummary = false) {
    if (notifyTelegramSummary) setSendingTg(true);
    else setSyncing(true);
    setBanner(null);

    try {
      const res = await fetch("/api/calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notify_telegram_summary: notifyTelegramSummary,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        report?: {
          subscriptionsSynced: number;
          repairsSynced: number;
          telegramSent: boolean;
          errors: string[];
        };
      };

      if (!res.ok) {
        throw new Error(json.error ?? "No se pudo sincronizar.");
      }

      const r = json.report;
      if (r && r.errors.length > 0) {
        setBanner({
          type: "error",
          text: `Sincronizado con avisos: ${r.errors.join(" | ")}`,
        });
      } else {
        setBanner({
          type: "info",
          text: notifyTelegramSummary
            ? `Resumen enviado a tu Telegram y sincronizado con Google Calendar (${r?.subscriptionsSynced ?? 0} suscripciones, ${r?.repairsSynced ?? 0} entregas).`
            : `Google Calendar actualizado: ${r?.subscriptionsSynced ?? 0} suscripción(es) y ${r?.repairsSynced ?? 0} entrega(s) sincronizadas.`,
        });
      }
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error de red.",
      });
    } finally {
      setSyncing(false);
      setSendingTg(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Agenda & Recordatorios
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Vencimientos de soporte, mensualidades y entregas sincronizadas con
            Google Calendar y tu Telegram personal.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:flex">
          <button
            type="button"
            disabled={syncing || sendingTg}
            onClick={() => handleSyncCalendar(false)}
            className="rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50 sm:text-sm"
          >
            {syncing ? "Sincronizando..." : "Sincronizar Google Calendar"}
          </button>

          <button
            type="button"
            disabled={syncing || sendingTg}
            onClick={() => handleSyncCalendar(true)}
            className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-900 transition hover:bg-sky-100 disabled:opacity-50 sm:text-sm"
          >
            {sendingTg ? "Enviando..." : "Enviar resumen a mi Telegram"}
          </button>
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Calendario embebido */}
        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4 lg:col-span-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-800">
              Google Calendar (Recordatorios 3d antes y día de vencimiento)
            </h2>
            {embedUrl && (
              <a
                href={embedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-blue-600 hover:underline"
              >
                Abrir completo ↗
              </a>
            )}
          </div>

          {embedUrl ? (
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <iframe
                src={embedUrl}
                title="Calendario de vencimientos y soporte"
                className="h-[460px] w-full sm:h-[580px]"
                frameBorder={0}
                scrolling="no"
              />
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              Configura <code>NEXT_PUBLIC_GOOGLE_CALENDAR_EMBED_URL</code> para
              ver el calendario integrado aquí.
            </div>
          )}
        </div>

        {/* Próximos vencimientos */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-800">
              Próximos vencimientos ({subscriptions.length})
            </h2>
            <Link
              href="/suscripciones"
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              Ver todos
            </Link>
          </div>

          {subscriptions.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Aún no tienes suscripciones registradas. Cuando crees una en{" "}
              <Link href="/suscripciones" className="text-blue-600 underline">
                Suscripciones
              </Link>
              , se agendará automáticamente en Google Calendar.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {subscriptions.slice(0, 10).map((sub) => (
                <li key={sub.id} className="py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {sub.system_name}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {sub.customer?.full_name ?? "Cliente"}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800">
                      {sub.next_due_date}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                    <span>${Number(sub.monthly_amount).toFixed(2)}</span>
                    <span>
                      {sub.google_calendar_due_event_id
                        ? "✅ En Google Calendar"
                        : "⏳ Pendiente de sincronizar"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
