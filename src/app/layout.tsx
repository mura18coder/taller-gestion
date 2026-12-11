import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gestión de Taller Técnico, Cuentas por Cobrar y Renovaciones",
  description:
    "Sistema integral de recepción de reparaciones, cuentas por cobrar, licencias de software, Telegram y Google Calendar.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
