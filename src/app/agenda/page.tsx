import { AppShell } from "@/components/AppShell";
import { AgendaView } from "@/components/AgendaView";
import { createClient } from "@/lib/supabase/server";
import type { SoftwareSubscription } from "@/types/database";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Agenda & Recordatorios — Gestión de Taller",
};

export default async function AgendaPage() {
  const supabase = await createClient();

  const { data } = await supabase
    .from("software_subscriptions")
    .select(
      "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
    )
    .order("next_due_date", { ascending: true });

  return (
    <AppShell>
      <AgendaView
        subscriptions={(data ?? []) as unknown as SoftwareSubscription[]}
        embedUrl={process.env.NEXT_PUBLIC_GOOGLE_CALENDAR_EMBED_URL ?? null}
      />
    </AppShell>
  );
}
