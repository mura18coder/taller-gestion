import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { RepairOrderForm } from "@/components/RepairOrderForm";
import { SubscriptionsAndDebtorsPanel } from "@/components/SubscriptionsAndDebtorsPanel";
import { createClient } from "@/lib/supabase/server";
import type {
  Customer,
  DebtorSummary,
  SoftwareSubscription,
} from "@/types/database";

export const dynamic = "force-dynamic";

async function loadDashboardData(): Promise<{
  customers: Pick<
    Customer,
    "id" | "full_name" | "phone" | "repair_orders_count" | "pending_balance"
  >[];
  subscriptions: SoftwareSubscription[];
  debtors: DebtorSummary[];
  stats: {
    activeRepairs: number;
    totalCustomers: number;
    totalRepairProfit: number;
  };
}> {
  const supabase = await createClient();

  const [
    { data: customers },
    { data: subscriptions },
    { data: debtors },
    { data: repairs },
  ] = await Promise.all([
    supabase
      .from("customers")
      .select("id, full_name, phone, repair_orders_count, pending_balance")
      .order("full_name"),
    supabase
      .from("software_subscriptions")
      .select(
        "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
      )
      .order("next_due_date", { ascending: true }),
    supabase.from("v_debtors").select("*"),
    supabase
      .from("repair_orders")
      .select("id, work_status, ganancia_neta"),
  ]);

  const repairsList = repairs ?? [];
  const activeRepairs = repairsList.filter(
    (r) => r.work_status !== "entregado"
  ).length;
  const totalRepairProfit = repairsList.reduce(
    (acc, r) => acc + Number(r.ganancia_neta ?? 0),
    0
  );

  return {
    customers: customers ?? [],
    subscriptions: (subscriptions ?? []) as unknown as SoftwareSubscription[],
    debtors: (debtors ?? []) as unknown as DebtorSummary[],
    stats: {
      activeRepairs,
      totalCustomers: (customers ?? []).length,
      totalRepairProfit,
    },
  };
}

export default async function HomePage() {
  const { customers, subscriptions, debtors, stats } =
    await loadDashboardData();

  return (
    <AppShell>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Panel Integral de Taller & Renovaciones
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Recepción de equipos, ganancia neta, cuentas por cobrar y licencias
            conectadas a Supabase y Telegram.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
          <Link
            href="/clientes"
            className="flex items-center justify-center rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:px-3.5"
          >
            Clientes ({stats.totalCustomers})
          </Link>
          <Link
            href="/reparaciones"
            className="flex items-center justify-center rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:px-3.5"
          >
            Taller ({stats.activeRepairs})
          </Link>
          <Link
            href="/suscripciones"
            className="flex items-center justify-center rounded-xl bg-slate-900 px-2.5 py-2 text-center text-xs font-semibold text-white hover:bg-slate-800 sm:px-3.5"
          >
            Licencias
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:col-span-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Ganancia neta taller
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">
            ${stats.totalRepairProfit.toFixed(2)}
          </p>
          <p className="text-xs text-slate-500">
            Suma de (precio cobrado − repuestos)
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Equipos en taller
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {stats.activeRepairs}
          </p>
          <p className="text-xs text-slate-500">
            Órdenes abiertas
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Clientes
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {stats.totalCustomers}
          </p>
          <p className="text-xs text-slate-500">
            {stats.totalCustomers === 0
              ? "Crea tu primer cliente"
              : "Registrados"}
          </p>
        </div>
      </div>

      <SubscriptionsAndDebtorsPanel
        initialSubscriptions={subscriptions}
        initialDebtors={debtors}
      />

      {customers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            Aún no tienes clientes registrados
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Para registrar tu primera orden de reparación o suscripción de
            software, crea primero un cliente.
          </p>
          <Link
            href="/clientes"
            className="mt-4 inline-flex rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Ir a crear mi primer cliente
          </Link>
        </div>
      ) : (
        <RepairOrderForm customers={customers} />
      )}
    </AppShell>
  );
}
