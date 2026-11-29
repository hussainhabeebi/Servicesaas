import { eq } from "drizzle-orm";
import { schema } from "@serviceos/platform";
import type { createDb } from "@serviceos/platform";

type Db = ReturnType<typeof createDb>;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date (YYYY-MM-DD) in the tenant's own timezone — attendance days follow the business's clock, not UTC. */
export async function tenantToday(db: Db, tenantId: string, now = new Date()): Promise<{ date: string; timezone: string }> {
  const [tenant] = await db.select({ timezone: schema.tenants.timezone }).from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
  const timezone = tenant?.timezone || "Asia/Dubai";
  return { date: localDate(now, timezone), timezone };
}

export function localDate(at: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

/** Day of week (0=Sunday) for a YYYY-MM-DD calendar date, independent of server timezone. */
export function dayOfWeek(date: string): number {
  return new Date(date + "T12:00:00Z").getUTCDay();
}

/** Minutes between clock-in and clock-out (or now, if still clocked in). */
export function workedMinutes(clockIn: string, clockOut: string | null, now = new Date()): number {
  const end = clockOut ? new Date(clockOut).getTime() : now.getTime();
  return Math.max(0, Math.round((end - new Date(clockIn).getTime()) / 60000));
}
