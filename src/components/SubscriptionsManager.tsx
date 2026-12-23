"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { buildTelegramMessage, buildTelegramUrl } from "@/lib/telegram";
import { SubscriptionPaymentModal } from "@/components/SubscriptionPaymentModal";
import type {
  BillingCycle,
  Customer,
  EnforcementProvider,
  LicenseStatusResponse,
  SoftwareSubscription,
  SubscriptionStatus,
} from "@/types/database";

interface SubscriptionsManagerProps {
  initialSubscriptions: SoftwareSubscription[];
  customers: Pick<Customer, "id" | "full_name" | "phone">[];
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

const CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: "Mensual",
  quarterly: "Trimestral",
  semiannual: "Semestral",
  annual: "Anual",
};

function defaultNextMonthIso(): string {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return d.toISOString().slice(0, 10);
}

export function SubscriptionsManager({
  initialSubscriptions,
  customers,
}: SubscriptionsManagerProps) {
  const router = useRouter();
  const [subscriptions, setSubscriptions] =
    useState<SoftwareSubscription[]>(initialSubscriptions);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<SubscriptionStatus | "all">(
    "all"
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "info" | "error";
    text: string;
    telegramUrl?: string | null;
  } | null>(null);

  // Modal crear / editar
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SoftwareSubscription | null>(null);
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "");
  const [systemName, setSystemName] = useState("");
  const [instanceId, setInstanceId] = useState("");
  const [monthlyAmount, setMonthlyAmount] = useState("50");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [nextDueDate, setNextDueDate] = useState(defaultNextMonthIso);
  const [graceDays, setGraceDays] = useState("5");
  const [saldoPendiente, setSaldoPendiente] = useState("0");
  const [periodosPendientes, setPeriodosPendientes] = useState("0");
  const [enforcementProvider, setEnforcementProvider] =
    useState<EnforcementProvider>("none");
  const [enforcementTarget, setEnforcementTarget] = useState("");
  const [enforcementZoneId, setEnforcementZoneId] = useState("");
  const [notes, setNotes] = useState("");

  // Modal cobrar
  const [payingSub, setPayingSub] = useState<SoftwareSubscription | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return subscriptions.filter((sub) => {
      if (statusFilter !== "all" && sub.status !== statusFilter) return false;
      if (!q) return true;
      return (
        sub.system_name.toLowerCase().includes(q) ||
        sub.license_key.toLowerCase().includes(q) ||
        (sub.instance_id?.toLowerCase().includes(q) ?? false) ||
        (sub.customer?.full_name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [subscriptions, statusFilter, search]);

  function openCreateModal() {
    setEditing(null);
    setCustomerId(customers[0]?.id ?? "");
    setSystemName("");
    setInstanceId("");
    setMonthlyAmount("50");
    setBillingCycle("monthly");
    setNextDueDate(defaultNextMonthIso());
    setGraceDays("5");
    setSaldoPendiente("0");
    setPeriodosPendientes("0");
    setEnforcementProvider("none");
    setEnforcementTarget("");
    setEnforcementZoneId("");
    setNotes("");
    setBanner(null);
    setModalOpen(true);
  }

  function openEditModal(sub: SoftwareSubscription) {
    setEditing(sub);
    setCustomerId(sub.customer_id);
    setSystemName(sub.system_name);
    setInstanceId(sub.instance_id ?? "");
    setMonthlyAmount(String(sub.monthly_amount));
    setBillingCycle(sub.billing_cycle);
    setNextDueDate(sub.next_due_date);
    setGraceDays(String(sub.grace_days));
    setSaldoPendiente(String(sub.saldo_pendiente));
    setPeriodosPendientes(String(sub.periodos_pendientes));
    setEnforcementProvider(sub.enforcement_provider ?? "none");
    setEnforcementTarget(sub.enforcement_target ?? "");
    setEnforcementZoneId(sub.enforcement_zone_id ?? "");
    setNotes(sub.notes ?? "");
    setBanner(null);
    setModalOpen(true);
  }

  async function handleSaveSubscription(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusyId(editing?.id ?? "new");
    setBanner(null);

    try {
      const url = editing
        ? `/api/subscriptions/${editing.id}`
        : "/api/subscriptions";
      const method = editing ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_id: customerId,
          system_name: systemName,
          instance_id: instanceId || null,
          monthly_amount: Number(monthlyAmount) || 0,
          billing_cycle: billingCycle,
          next_due_date: nextDueDate,
          grace_days: Number(graceDays) || 0,
          saldo_pendiente: Number(saldoPendiente) || 0,
          periodos_pendientes: Number(periodosPendientes) || 0,
          enforcement_provider: enforcementProvider,
          enforcement_target:
            enforcementProvider === "none" ? null : enforcementTarget || null,
          enforcement_zone_id:
            enforcementProvider === "none" ? null : enforcementZoneId || null,
          notes: notes || null,
        }),
      });

      const json = (await res.json()) as {
        data?: SoftwareSubscription;
        error?: string;
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error ?? "No se pudo guardar la suscripción.");
      }

      if (editing) {
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === editing.id ? json.data! : s))
        );
        setBanner({
          type: "info",
          text: `Suscripción "${json.data.system_name}" actualizada.`,
        });
      } else {
        setSubscriptions((prev) =>
          [...prev, json.data!].sort((a, b) =>
            a.next_due_date.localeCompare(b.next_due_date)
          )
        );
        setBanner({
          type: "info",
          text: `Licencia ${json.data.license_key} creada para "${json.data.system_name}".`,
        });
      }

      setModalOpen(false);
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error inesperado.",
      });
    } finally {
      setBusyId(null);
    }
  }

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
              ? "Corte desde panel administrativo"
              : undefined,
        }),
      });
      const json = (await res.json()) as {
        data?: SoftwareSubscription;
        telegramFallbackUrl?: string | null;
        enforcement?: {
          applied: boolean;
          provider: EnforcementProvider;
          message: string;
          error?: string;
        };
        error?: string;
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error ?? "No se pudo actualizar el servicio.");
      }

      setSubscriptions((prev) =>
        prev.map((item) => (item.id === sub.id ? json.data! : item))
      );
      const enfNote =
        json.enforcement && json.enforcement.provider !== "none"
          ? json.enforcement.error
            ? ` ⚠️ ${json.enforcement.provider}: ${json.enforcement.error}`
            : ` · ${json.enforcement.message}`
          : "";
      setBanner({
        type: json.enforcement?.error ? "error" : "info",
        text: `${
          action === "suspend"
            ? `Sistema "${sub.system_name}" SUSPENDIDO.`
            : `Sistema "${sub.system_name}" REACTIVADO.`
        }${enfNote}`,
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

  async function handleDelete(sub: SoftwareSubscription) {
    if (
      !window.confirm(
        `¿Eliminar la suscripción "${sub.system_name}" (${sub.license_key})?`
      )
    ) {
      return;
    }

    setBusyId(sub.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/subscriptions/${sub.id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "No se pudo eliminar.");

      setSubscriptions((prev) => prev.filter((s) => s.id !== sub.id));
      setBanner({
        type: "info",
        text: `Suscripción "${sub.system_name}" eliminada.`,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error eliminando.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleImportCloudflare() {
    setBusyId("import-cf");
    setBanner(null);

    try {
      const res = await fetch("/api/cloudflare/import", { method: "POST" });
      const json = (await res.json()) as {
        ok?: boolean;
        importedCount?: number;
        skippedCount?: number;
        totalZones?: number;
        importedSubscriptions?: SoftwareSubscription[];
        errors?: string[];
        message?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(json.error ?? "No se pudieron importar los dominios de Cloudflare.");
      }

      if (json.importedSubscriptions && json.importedSubscriptions.length > 0) {
        setSubscriptions((prev) => [...json.importedSubscriptions!, ...prev]);
      }

      const importedCount = json.importedCount ?? 0;
      const skippedCount = json.skippedCount ?? 0;
      const extraErrors =
        json.errors && json.errors.length > 0
          ? ` Errores: ${json.errors.join("; ")}`
          : "";

      setBanner({
        type: "info",
        text:
          json.message ??
          `Cloudflare sincronizado: ${importedCount} dominio(s) importado(s), ${skippedCount} ya existente(s).${extraErrors}`,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Error importando desde Cloudflare.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleImportVercel() {
    setBusyId("import-vercel");
    setBanner(null);

    try {
      const res = await fetch("/api/vercel/import", { method: "POST" });
      const json = (await res.json()) as {
        ok?: boolean;
        importedCount?: number;
        skippedCount?: number;
        totalProjects?: number;
        importedSubscriptions?: SoftwareSubscription[];
        errors?: string[];
        message?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(
          json.error ?? "No se pudieron importar los proyectos de Vercel."
        );
      }

      if (json.importedSubscriptions && json.importedSubscriptions.length > 0) {
        setSubscriptions((prev) => [...json.importedSubscriptions!, ...prev]);
      }

      const importedCount = json.importedCount ?? 0;
      const skippedCount = json.skippedCount ?? 0;
      const extraErrors =
        json.errors && json.errors.length > 0
          ? ` Errores: ${json.errors.join("; ")}`
          : "";

      setBanner({
        type: "info",
        text:
          json.message ??
          `Vercel sincronizado: ${importedCount} proyecto(s) importado(s), ${skippedCount} ya existente(s).${extraErrors}`,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text:
          err instanceof Error ? err.message : "Error importando desde Vercel.",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Suscripciones & Licencias
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Alta de licencias, renovaciones, corte remoto vía{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">
              /api/license/status
            </code>{" "}
            y alertas por Telegram.
          </p>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
          <button
            type="button"
            onClick={handleImportCloudflare}
            disabled={busyId === "import-cf" || busyId === "import-vercel"}
            className="w-full rounded-xl border border-orange-300 bg-orange-50 px-4 py-2.5 text-sm font-semibold text-orange-800 shadow-xs transition hover:bg-orange-100 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {busyId === "import-cf"
              ? "Importando de Cloudflare..."
              : "Importar de Cloudflare"}
          </button>
          <button
            type="button"
            onClick={handleImportVercel}
            disabled={busyId === "import-vercel" || busyId === "import-cf"}
            className="w-full rounded-xl border border-slate-300 bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {busyId === "import-vercel"
              ? "Importando de Vercel..."
              : "Importar de Vercel"}
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={customers.length === 0}
            className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            + Nueva Suscripción
          </button>
        </div>
      </div>

      {customers.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
          Crea al menos un cliente en{" "}
          <Link href="/clientes" className="font-semibold text-blue-600 underline">
            Clientes
          </Link>{" "}
          antes de emitir licencias de software.
        </div>
      )}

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

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2.5 border-b border-slate-100 p-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:p-4">
          <span className="text-sm font-semibold text-slate-700">
            {filtered.length} de {subscriptions.length} licencia(s)
          </span>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente, sistema, licencia..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none sm:w-56 sm:py-1.5"
            />
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as SubscriptionStatus | "all")
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 sm:w-auto sm:py-1.5"
            >
              <option value="all">Todos los estados</option>
              <option value="active">Activos</option>
              <option value="due_soon">Por vencer</option>
              <option value="past_due">Vencidos</option>
              <option value="suspended">Suspendidos</option>
            </select>
          </div>
        </div>

        {/* Tarjetas móvil */}
        <div className="divide-y divide-slate-100 md:hidden">
          {filtered.map((sub) => {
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
                Number(sub.saldo_pendiente) > 0
                  ? Number(sub.saldo_pendiente)
                  : Number(sub.monthly_amount),
              dueDate: sub.next_due_date,
              pendingPeriods: Math.max(sub.periodos_pendientes, 1),
            });
            const tgUrl = sub.customer
              ? buildTelegramUrl({
                  username: sub.customer.telegram_username,
                  phone: sub.customer.phone,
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
                  {sub.enforcement_provider === "cloudflare" && (
                    <span className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-800">
                      Cloudflare
                    </span>
                  )}
                  {sub.enforcement_provider === "vercel" && (
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      Vercel WAF
                    </span>
                  )}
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
                    <span className="text-slate-500">
                      Vence ({CYCLE_LABELS[sub.billing_cycle]})
                    </span>
                    <p className="font-semibold text-slate-800">
                      {sub.next_due_date}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      Saldo ({sub.periodos_pendientes}p)
                    </span>
                    <p
                      className={`font-bold ${
                        Number(sub.saldo_pendiente) > 0
                          ? "text-rose-600"
                          : "text-emerald-700"
                      }`}
                    >
                      ${Number(sub.saldo_pendiente).toFixed(2)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPayingSub(sub)}
                    className="flex-1 rounded-lg bg-emerald-600 px-2.5 py-2 text-center text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Cobrar
                  </button>

                  {sub.status !== "suspended" ? (
                    <button
                      type="button"
                      disabled={busyId === sub.id}
                      onClick={() => handleToggleService(sub, "suspend")}
                      className="flex-1 rounded-lg bg-rose-600 px-2.5 py-2 text-center text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      Cortar
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === sub.id}
                      onClick={() => handleToggleService(sub, "reactivate")}
                      className="flex-1 rounded-lg bg-blue-600 px-2.5 py-2 text-center text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      Reactivar
                    </button>
                  )}

                  {tgUrl && (
                    <a
                      href={tgUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-2 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                    >
                      Telegram
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditModal(sub)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    disabled={busyId === sub.id}
                    onClick={() => handleDelete(sub)}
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
              No hay suscripciones registradas todavía.
            </p>
          )}
        </div>

        {/* Tabla escritorio */}
        <div className="hidden overflow-x-auto p-4 md:block">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="pb-3 font-semibold">Sistema / Licencia</th>
                <th className="pb-3 font-semibold">Cliente</th>
                <th className="pb-3 font-semibold">Ciclo / Vencimiento</th>
                <th className="pb-3 font-semibold">Saldo / Periodos</th>
                <th className="pb-3 font-semibold">Estado</th>
                <th className="pb-3 text-right font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((sub) => {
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
                    Number(sub.saldo_pendiente) > 0
                      ? Number(sub.saldo_pendiente)
                      : Number(sub.monthly_amount),
                  dueDate: sub.next_due_date,
                  pendingPeriods: Math.max(sub.periodos_pendientes, 1),
                });
                const tgUrl = sub.customer
                  ? buildTelegramUrl({
                      username: sub.customer.telegram_username,
                      phone: sub.customer.phone,
                      message: tgMessage,
                    })
                  : null;

                return (
                  <tr key={sub.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 pr-3">
                      <p className="font-semibold text-slate-900">
                        {sub.system_name}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2">
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                          {sub.license_key}
                        </code>
                        {sub.enforcement_provider === "cloudflare" && (
                          <span className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold text-orange-800">
                            Cloudflare
                          </span>
                        )}
                        {sub.enforcement_provider === "vercel" && (
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            Vercel WAF
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleVerifyLicense(sub.license_key)}
                          className="text-xs font-medium text-blue-600 hover:underline"
                        >
                          Probar API
                        </button>
                      </div>
                      {sub.enforcement_target && (
                        <p className="text-[11px] text-slate-500">
                          Corte en: {sub.enforcement_target}
                        </p>
                      )}
                      {sub.enforcement_last_error && (
                        <p className="text-[11px] text-rose-600">
                          Error corte: {sub.enforcement_last_error}
                        </p>
                      )}
                      {sub.instance_id && (
                        <p className="text-[11px] text-slate-500">
                          Instancia: {sub.instance_id}
                        </p>
                      )}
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
                        ${Number(sub.monthly_amount).toFixed(2)} ·{" "}
                        {CYCLE_LABELS[sub.billing_cycle]} · Gracia:{" "}
                        {sub.grace_days}d
                      </p>
                    </td>

                    <td className="py-3.5 pr-3">
                      <p
                        className={`font-semibold ${
                          Number(sub.saldo_pendiente) > 0
                            ? "text-rose-600"
                            : "text-emerald-700"
                        }`}
                      >
                        ${Number(sub.saldo_pendiente).toFixed(2)}
                      </p>
                      <p className="text-xs text-slate-500">
                        {sub.periodos_pendientes} periodo(s)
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
                          onClick={() => setPayingSub(sub)}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Cobrar
                        </button>

                        {sub.status !== "suspended" ? (
                          <button
                            type="button"
                            disabled={busyId === sub.id}
                            onClick={() => handleToggleService(sub, "suspend")}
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

                        <button
                          type="button"
                          onClick={() => openEditModal(sub)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Editar
                        </button>

                        <button
                          type="button"
                          disabled={busyId === sub.id}
                          onClick={() => handleDelete(sub)}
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
                    No hay suscripciones registradas todavía.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Crear / Editar Suscripción */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <form
            onSubmit={handleSaveSubscription}
            className="max-h-[92dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                {editing ? "Editar Suscripción" : "Nueva Suscripción / Licencia"}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Cliente *
                </label>
                <select
                  required
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="">-- Seleccionar cliente --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Nombre del sistema / servicio *
                </label>
                <input
                  type="text"
                  required
                  value={systemName}
                  onChange={(e) => setSystemName(e.target.value)}
                  placeholder="Ej. POS Facturación & Inventario"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  ID de instancia (opcional)
                </label>
                <input
                  type="text"
                  value={instanceId}
                  onChange={(e) => setInstanceId(e.target.value)}
                  placeholder="Ej. pos-cliente-01"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Ciclo de facturación
                </label>
                <select
                  value={billingCycle}
                  onChange={(e) =>
                    setBillingCycle(e.target.value as BillingCycle)
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="monthly">Mensual</option>
                  <option value="quarterly">Trimestral</option>
                  <option value="semiannual">Semestral</option>
                  <option value="annual">Anual</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Monto por periodo (USD) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={monthlyAmount}
                  onChange={(e) => setMonthlyAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Próximo vencimiento *
                </label>
                <input
                  type="date"
                  required
                  value={nextDueDate}
                  onChange={(e) => setNextDueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Días de gracia antes de corte
                </label>
                <input
                  type="number"
                  min="0"
                  value={graceDays}
                  onChange={(e) => setGraceDays(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Saldo pendiente actual (USD)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={saldoPendiente}
                  onChange={(e) => setSaldoPendiente(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              {editing && (
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                    Periodos pendientes
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={periodosPendientes}
                    onChange={(e) => setPeriodosPendientes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              )}

              {/* Corte Remoto Automático (Cloudflare / Vercel) */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:col-span-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-700">
                    Corte remoto automático (Cloudflare / Vercel)
                  </label>
                  <select
                    value={enforcementProvider}
                    onChange={(e) =>
                      setEnforcementProvider(
                        e.target.value as EnforcementProvider
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="none">
                      Solo API de licencia (/api/license/status)
                    </option>
                    <option value="cloudflare">
                      Cloudflare Worker (Pantalla 503 sin cambiar URL)
                    </option>
                    <option value="vercel">
                      Vercel (Regla Firewall WAF automática)
                    </option>
                  </select>
                </div>

                {enforcementProvider === "cloudflare" && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                        Dominio / Subdominio a cortar *
                      </label>
                      <input
                        type="text"
                        required
                        value={enforcementTarget}
                        onChange={(e) => setEnforcementTarget(e.target.value)}
                        placeholder="Ej. pos.cliente.com"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                        Cloudflare Zone ID *
                      </label>
                      <input
                        type="text"
                        required
                        value={enforcementZoneId}
                        onChange={(e) => setEnforcementZoneId(e.target.value)}
                        placeholder="Ej. 023e105f4ecef8ad9ca31a8372d0c353"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                  </div>
                )}

                {enforcementProvider === "vercel" && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                        Vercel Project ID o Nombre *
                      </label>
                      <input
                        type="text"
                        required
                        value={enforcementTarget}
                        onChange={(e) => setEnforcementTarget(e.target.value)}
                        placeholder="prj_xxxx o nombre-proyecto"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                        Vercel Team ID (opcional)
                      </label>
                      <input
                        type="text"
                        value={enforcementZoneId}
                        onChange={(e) => setEnforcementZoneId(e.target.value)}
                        placeholder="Usa VERCEL_TEAM_ID por defecto"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Notas
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Detalles del servidor, sucursales o condiciones de soporte"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {editing ? "Guardar Cambios" : "Crear Licencia"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Cobrar Suscripción (Multimensual + Descuento) */}
      {payingSub && (
        <SubscriptionPaymentModal
          subscription={payingSub}
          onClose={() => setPayingSub(null)}
          onSuccess={({ amount, discount, periodsCovered, updatedSubscription }) => {
            if (updatedSubscription) {
              setSubscriptions((prev) =>
                prev.map((s) => (s.id === payingSub.id ? updatedSubscription : s))
              );
            }
            const discText =
              discount > 0 ? ` (descuento $${discount.toFixed(2)})` : "";
            const perText =
              periodsCovered > 1 ? ` · ${periodsCovered} periodos` : "";
            setBanner({
              type: "info",
              text: `Pago de $${amount.toFixed(2)}${discText}${perText} registrado para "${payingSub.system_name}".`,
            });
            setPayingSub(null);
            router.refresh();
          }}
          onError={(msg) => {
            setBanner({ type: "error", text: msg });
          }}
        />
      )}
    </section>
  );
}
