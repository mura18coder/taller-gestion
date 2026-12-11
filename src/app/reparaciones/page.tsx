import { AppShell } from "@/components/AppShell";
import { RepairsManager } from "@/components/RepairsManager";
import { createClient } from "@/lib/supabase/server";
import type { Customer, RepairOrder } from "@/types/database";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Reparaciones — Gestión de Taller",
};

export default async function ReparacionesPage() {
  const supabase = await createClient();

  const [{ data: orders }, { data: customers }] = await Promise.all([
    supabase
      .from("repair_orders")
      .select(
        "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
      )
      .order("created_at", { ascending: false }),
    supabase
      .from("customers")
      .select("id, full_name, phone, repair_orders_count, pending_balance")
      .order("full_name", { ascending: true }),
  ]);

  return (
    <AppShell>
      <RepairsManager
        initialOrders={(orders ?? []) as unknown as RepairOrder[]}
        customers={
          (customers ?? []) as Pick<
            Customer,
            "id" | "full_name" | "phone" | "repair_orders_count" | "pending_balance"
          >[]
        }
      />
    </AppShell>
  );
}
