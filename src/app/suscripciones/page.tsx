import { AppShell } from "@/components/AppShell";
import { SubscriptionsManager } from "@/components/SubscriptionsManager";
import { createClient } from "@/lib/supabase/server";
import type { Customer, SoftwareSubscription } from "@/types/database";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Suscripciones — Gestión de Taller",
};

export default async function SuscripcionesPage() {
  const supabase = await createClient();

  const [{ data: subscriptions }, { data: customers }] = await Promise.all([
    supabase
      .from("software_subscriptions")
      .select(
        "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
      )
      .order("next_due_date", { ascending: true }),
    supabase
      .from("customers")
      .select("id, full_name, phone")
      .order("full_name", { ascending: true }),
  ]);

  return (
    <AppShell>
      <SubscriptionsManager
        initialSubscriptions={
          (subscriptions ?? []) as unknown as SoftwareSubscription[]
        }
        customers={
          (customers ?? []) as Pick<Customer, "id" | "full_name" | "phone">[]
        }
      />
    </AppShell>
  );
}
