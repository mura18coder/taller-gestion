import { AppShell } from "@/components/AppShell";
import { PaymentsManager } from "@/components/PaymentsManager";
import { createClient } from "@/lib/supabase/server";
import type { Payment } from "@/types/database";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Historial de Pagos — Gestión de Taller",
};

export default async function PagosPage() {
  const supabase = await createClient();

  const { data } = await supabase
    .from("payments")
    .select(
      `
      *,
      customer:customers(id, full_name, phone, document_id),
      repair_order:repair_orders(id, order_number, brand, model),
      subscription:software_subscriptions(id, system_name, license_key)
    `
    )
    .order("payment_date", { ascending: false });

  return (
    <AppShell>
      <PaymentsManager initialPayments={(data ?? []) as unknown as Payment[]} />
    </AppShell>
  );
}
