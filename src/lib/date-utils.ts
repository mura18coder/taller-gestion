import type { BillingCycle } from "@/types/database";

const CYCLE_MONTHS: Record<BillingCycle, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  annual: 12,
};

/**
 * Devuelve la fecha actual (YYYY-MM-DD) en la zona horaria del taller
 * (por defecto America/Caracas) en lugar de UTC.
 */
export function getTodayInTimeZone(
  timeZone = process.env.DEFAULT_TIMEZONE ?? "America/Caracas"
): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function diffDaysUtc(fromIsoDate: string, toIsoDate: string): number {
  const [y1, m1, d1] = fromIsoDate.split("-").map(Number);
  const [y2, m2, d2] = toIsoDate.split("-").map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Avanza una fecha ISO (YYYY-MM-DD) por N ciclos de facturación,
 * ajustando fin de mes igual que PostgreSQL (`31-ene + 1 mes = 28/29-feb`).
 */
export function advanceBillingDateIso(
  isoDate: string,
  cycle: BillingCycle,
  periods = 1
): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const totalMonths = CYCLE_MONTHS[cycle] * Math.max(periods, 1);
  const targetZeroMonth = m - 1 + totalMonths;
  const targetYear = y + Math.floor(targetZeroMonth / 12);
  const targetMonth = ((targetZeroMonth % 12) + 12) % 12; // 0..11
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);
  const result = new Date(Date.UTC(targetYear, targetMonth, clampedDay));
  return result.toISOString().slice(0, 10);
}
