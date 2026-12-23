import React from "react";

export const metadata = {
  title: "Servicio Temporalmente Suspendido",
};

export default async function SuspendidoPage({
  searchParams,
}: {
  searchParams: Promise<{ sistema?: string }>;
}) {
  const { sistema } = await searchParams;
  const businessName =
    process.env.NEXT_PUBLIC_BUSINESS_NAME || "Taller Técnico & Soporte";
  const botUsername =
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "ReporteTallerGestionBot";

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-12 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-slate-900 p-7 text-center shadow-2xl sm:p-8">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 text-2xl">
          🔒
        </div>

        <span className="inline-block rounded-full border border-rose-500/40 bg-rose-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-rose-300">
          Servicio Suspendido
        </span>

        <h1 className="mt-4 text-xl font-bold text-white sm:text-2xl">
          {sistema
            ? `"${sistema}" se encuentra suspendido temporalmente`
            : "Este sistema se encuentra suspendido temporalmente"}
        </h1>

        <p className="mt-3 text-sm leading-relaxed text-slate-300">
          El acceso ha sido pausado por vencimiento de mensualidad o soporte
          técnico. Una vez regularizado el pago, el servicio se reactiva de
          forma inmediata.
        </p>

        <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
          <p className="font-semibold text-slate-200">{businessName}</p>
          <p className="mt-1">
            Comunícate con soporte técnico enviando tu comprobante de pago para
            restablecer el acceso.
          </p>
          <div className="mt-3 space-y-1.5 border-t border-slate-800 pt-3 text-left text-xs">
            <p className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Correo:</span>
              <a
                href="mailto:info@deploycoders.com?cc=deploy.coders@gmail.com&subject=Reactivaci%C3%B3n%20de%20servicio"
                className="font-semibold text-sky-400 hover:underline"
              >
                info@deploycoders.com
              </a>
            </p>
            <p className="flex items-center justify-between gap-2">
              <span className="text-slate-500">WhatsApp:</span>
              <a
                href="https://wa.me/584124811591?text=Hola%2C%20necesito%20informaci%C3%B3n%20para%20reactivar%20mi%20servicio."
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-emerald-400 hover:underline"
              >
                04124811591
              </a>
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          <a
            href="https://wa.me/584124811591?text=Hola%2C%20necesito%20informaci%C3%B3n%20para%20reactivar%20mi%20servicio."
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-full items-center justify-center rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500"
          >
            Contactar por WhatsApp
          </a>
          <div className="grid grid-cols-2 gap-2">
            <a
              href="mailto:info@deploycoders.com?cc=deploy.coders@gmail.com&subject=Reactivaci%C3%B3n%20de%20servicio"
              className="inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              Enviar correo
            </a>
            <a
              href={`https://t.me/${botUsername}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              Telegram
            </a>
          </div>
        </div>
      </div>
    </main>
  );
}
