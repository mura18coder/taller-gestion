"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { buildTelegramMessage, buildTelegramUrl } from "@/lib/telegram";
import type { Customer } from "@/types/database";

interface CustomersManagerProps {
  initialCustomers: Customer[];
}

interface CustomerFormState {
  full_name: string;
  phone: string;
  telegram_username: string;
  telegram_chat_id: string;
  email: string;
  document_id: string;
  address: string;
  notes: string;
}

const EMPTY_FORM: CustomerFormState = {
  full_name: "",
  phone: "",
  telegram_username: "",
  telegram_chat_id: "",
  email: "",
  document_id: "",
  address: "",
  notes: "",
};

export function CustomersManager({ initialCustomers }: CustomersManagerProps) {
  const router = useRouter();
  const [customers, setCustomers] = useState<Customer[]>(initialCustomers);
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState<CustomerFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "info" | "error";
    text: string;
  } | null>(null);

  const botUsername =
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || "ReporteTallerGestionBot";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.document_id?.toLowerCase().includes(q) ?? false) ||
        (c.telegram_username?.toLowerCase().includes(q) ?? false) ||
        (c.email?.toLowerCase().includes(q) ?? false)
    );
  }, [customers, search]);

  function openCreateModal() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setBanner(null);
    setModalOpen(true);
  }

  function openEditModal(customer: Customer) {
    setEditing(customer);
    setForm({
      full_name: customer.full_name,
      phone: customer.phone,
      telegram_username: customer.telegram_username ?? "",
      telegram_chat_id: customer.telegram_chat_id ?? "",
      email: customer.email ?? "",
      document_id: customer.document_id ?? "",
      address: customer.address ?? "",
      notes: customer.notes ?? "",
    });
    setBanner(null);
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setBanner(null);

    try {
      const url = editing ? `/api/customers/${editing.id}` : "/api/customers";
      const method = editing ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });

      const json = (await res.json()) as { data?: Customer; error?: string };
      if (!res.ok || !json.data) {
        throw new Error(json.error ?? "No se pudo guardar el cliente.");
      }

      if (editing) {
        setCustomers((prev) =>
          prev.map((c) => (c.id === editing.id ? json.data! : c))
        );
        setBanner({
          type: "info",
          text: `Cliente "${json.data.full_name}" actualizado.`,
        });
      } else {
        setCustomers((prev) =>
          [...prev, json.data!].sort((a, b) =>
            a.full_name.localeCompare(b.full_name)
          )
        );
        setBanner({
          type: "info",
          text: `Cliente "${json.data.full_name}" registrado exitosamente.`,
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
      setSaving(false);
    }
  }

  async function handleDelete(customer: Customer) {
    if (
      !window.confirm(
        `¿Seguro que deseas eliminar a "${customer.full_name}"? Esta acción no se puede deshacer.`
      )
    ) {
      return;
    }

    setDeletingId(customer.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/customers/${customer.id}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        throw new Error(json.error ?? "No se pudo eliminar el cliente.");
      }

      setCustomers((prev) => prev.filter((c) => c.id !== customer.id));
      setBanner({
        type: "info",
        text: `Cliente "${customer.full_name}" eliminado.`,
      });
      router.refresh();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Error al eliminar.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            Directorio de Clientes
          </h1>
          <p className="text-xs text-slate-500 sm:text-sm">
            Administra contactos, datos de Telegram y métricas acumuladas por
            cliente.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700 sm:w-auto"
        >
          + Nuevo Cliente
        </button>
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

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2.5 border-b border-slate-100 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4">
          <span className="text-sm font-semibold text-slate-700">
            {filtered.length} de {customers.length} cliente(s)
          </span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, teléfono, documento o @telegram..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none sm:max-w-sm sm:py-1.5"
          />
        </div>

        {/* Tarjetas móvil */}
        <div className="divide-y divide-slate-100 md:hidden">
          {filtered.map((c) => {
            const tgMsg =
              Number(c.pending_balance) > 0
                ? buildTelegramMessage("payment_reminder", {
                    customerName: c.full_name,
                    amount: Number(c.pending_balance),
                  })
                : `Hola ${c.full_name}, le saludamos de ${process.env.NEXT_PUBLIC_BUSINESS_NAME || "Taller Técnico & Soporte"}.`;
            const tgUrl = buildTelegramUrl({
              username: c.telegram_username,
              phone: c.phone,
              message: tgMsg,
            });

            return (
              <div key={c.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">
                      {c.full_name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {c.phone}
                      {c.document_id ? ` · ${c.document_id}` : ""}
                    </p>
                    {(c.telegram_username || c.telegram_chat_id) && (
                      <p className="text-[11px] text-sky-700">
                        {c.telegram_username ? `@${c.telegram_username}` : ""}
                        {c.telegram_chat_id ? ` · ID: ${c.telegram_chat_id}` : ""}
                      </p>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-lg px-2 py-1 text-xs font-bold ${
                      Number(c.pending_balance) > 0
                        ? "bg-rose-50 text-rose-700"
                        : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    ${Number(c.pending_balance).toFixed(2)}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-center text-xs">
                  <div>
                    <span className="text-slate-500">Órdenes</span>
                    <p className="font-semibold text-slate-800">
                      {c.repair_orders_count}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Facturado</span>
                    <p className="font-semibold text-slate-800">
                      ${Number(c.total_billed).toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Ganancia</span>
                    <p className="font-semibold text-emerald-700">
                      ${Number(c.total_profit).toFixed(2)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <a
                    href={tgUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-sky-300 bg-sky-50 px-2 py-2 text-center text-xs font-semibold text-sky-800 hover:bg-sky-100"
                  >
                    Telegram
                  </a>
                  <button
                    type="button"
                    onClick={() => openEditModal(c)}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === c.id}
                    onClick={() => handleDelete(c)}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-2 text-center text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <p className="p-6 text-center text-sm text-slate-500">
              No hay clientes registrados. Toca <strong>+ Nuevo Cliente</strong>{" "}
              para comenzar.
            </p>
          )}
        </div>

        {/* Tabla escritorio */}
        <div className="hidden overflow-x-auto p-4 md:block">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="pb-3 font-semibold">Cliente</th>
                <th className="pb-3 font-semibold">Contacto / Telegram</th>
                <th className="pb-3 font-semibold">Trabajos</th>
                <th className="pb-3 font-semibold">Facturado / Ganancia</th>
                <th className="pb-3 font-semibold">Saldo Pendiente</th>
                <th className="pb-3 text-right font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((c) => {
                const tgMsg =
                  Number(c.pending_balance) > 0
                    ? buildTelegramMessage("payment_reminder", {
                        customerName: c.full_name,
                        amount: Number(c.pending_balance),
                      })
                    : `Hola ${c.full_name}, le saludamos de ${process.env.NEXT_PUBLIC_BUSINESS_NAME || "Taller Técnico & Soporte"}.`;
                const tgUrl = buildTelegramUrl({
                  username: c.telegram_username,
                  phone: c.phone,
                  message: tgMsg,
                });

                return (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 pr-3">
                      <p className="font-semibold text-slate-900">
                        {c.full_name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {c.document_id || "Sin documento"}
                        {c.email ? ` · ${c.email}` : ""}
                      </p>
                    </td>

                    <td className="py-3.5 pr-3">
                      <p className="font-medium text-slate-800">{c.phone}</p>
                      <p className="text-xs text-slate-500">
                        {c.telegram_username ? `@${c.telegram_username}` : "Sin @usuario"}
                        {c.telegram_chat_id ? ` · ID: ${c.telegram_chat_id}` : ""}
                      </p>
                    </td>

                    <td className="py-3.5 pr-3 text-slate-700">
                      {c.repair_orders_count} orden(es)
                    </td>

                    <td className="py-3.5 pr-3">
                      <p className="font-medium text-slate-800">
                        ${Number(c.total_billed).toFixed(2)}
                      </p>
                      <p className="text-xs text-emerald-700">
                        Ganancia: ${Number(c.total_profit).toFixed(2)}
                      </p>
                    </td>

                    <td className="py-3.5 pr-3">
                      <span
                        className={`inline-flex rounded-lg px-2.5 py-1 text-xs font-bold ${
                          Number(c.pending_balance) > 0
                            ? "bg-rose-50 text-rose-700"
                            : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        ${Number(c.pending_balance).toFixed(2)}
                      </span>
                    </td>

                    <td className="py-3.5 text-right">
                      <div className="flex justify-end gap-1.5">
                        <a
                          href={tgUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                        >
                          Telegram
                        </a>
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === c.id}
                          onClick={() => handleDelete(c)}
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
                    No hay clientes registrados. Haz clic en{" "}
                    <strong>+ Nuevo Cliente</strong> para comenzar.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Crear / Editar Cliente */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <form
            onSubmit={handleSubmit}
            className="max-h-[92dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {editing ? "Editar Cliente" : "Nuevo Cliente"}
                </h2>
                <p className="text-xs text-slate-500">
                  Para avisos automáticos por bot, el cliente debe iniciar{" "}
                  <a
                    href={`https://t.me/${botUsername}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-sky-600 underline"
                  >
                    @{botUsername}
                  </a>
                  .
                </p>
              </div>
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
                  Nombre completo / Razón social *
                </label>
                <input
                  type="text"
                  required
                  value={form.full_name}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, full_name: e.target.value }))
                  }
                  placeholder="Ej. Carlos Mendoza / Inversiones C.A."
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Teléfono *
                </label>
                <input
                  type="text"
                  required
                  value={form.phone}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, phone: e.target.value }))
                  }
                  placeholder="+584121234567"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Cédula / RIF / Documento
                </label>
                <input
                  type="text"
                  value={form.document_id}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, document_id: e.target.value }))
                  }
                  placeholder="V-12345678"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Usuario de Telegram (opcional)
                </label>
                <input
                  type="text"
                  value={form.telegram_username}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      telegram_username: e.target.value,
                    }))
                  }
                  placeholder="usuario_sin_arroba"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Telegram Chat ID (bot automático)
                </label>
                <input
                  type="text"
                  value={form.telegram_chat_id}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      telegram_chat_id: e.target.value,
                    }))
                  }
                  placeholder="Ej. 123456789"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Correo electrónico
                </label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, email: e.target.value }))
                  }
                  placeholder="cliente@correo.com"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Dirección
                </label>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, address: e.target.value }))
                  }
                  placeholder="Opcional"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold uppercase text-slate-600">
                  Notas
                </label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, notes: e.target.value }))
                  }
                  placeholder="Preferencias, referencias o acuerdos de pago"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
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
                disabled={saving}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving
                  ? "Guardando..."
                  : editing
                    ? "Guardar Cambios"
                    : "Crear Cliente"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
