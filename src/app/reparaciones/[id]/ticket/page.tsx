import { notFound } from "next/navigation";
import { RepairTicketView } from "@/components/RepairTicketView";
import { createClient } from "@/lib/supabase/server";
import type { Payment, RepairOrder } from "@/types/database";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Comprobante de Orden — Gestión de Taller",
};

export default async function RepairTicketPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const [{ data: order }, { data: payments }] = await Promise.all([
    supabase
      .from("repair_orders")
      .select(
        "*, customer:customers(id, full_name, phone, telegram_chat_id, telegram_username, email)"
      )
      .eq("id", id)
      .single(),
    supabase
      .from("payments")
      .select("*")
      .eq("repair_order_id", id)
      .order("payment_date", { ascending: true }),
  ]);

  if (!order) {
    notFound();
  }

  return (
    <RepairTicketView
      order={order as unknown as RepairOrder}
      payments={(payments ?? []) as Payment[]}
    />
  );
}
