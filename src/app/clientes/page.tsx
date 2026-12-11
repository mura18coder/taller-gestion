import { AppShell } from "@/components/AppShell";
import { CustomersManager } from "@/components/CustomersManager";
import { createClient } from "@/lib/supabase/server";
import type { Customer } from "@/types/database";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Clientes — Gestión de Taller",
};

export default async function ClientesPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("customers")
    .select("*")
    .order("full_name", { ascending: true });

  return (
    <AppShell>
      <CustomersManager initialCustomers={(data ?? []) as Customer[]} />
    </AppShell>
  );
}
