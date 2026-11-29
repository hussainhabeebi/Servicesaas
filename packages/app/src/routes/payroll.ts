import { Hono } from "hono";
import { z } from "zod";
import { and, asc, desc, eq } from "drizzle-orm";
import { createDb, schema } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";
import { tenantToday, workedMinutes } from "../lib/workforce";

/**
 * Monthly payroll built from the staff app's attendance: days and hours each
 * crew member actually clocked, times their pay terms (monthly salary, day
 * rate or hourly rate). The owner adjusts bonus/deductions on the draft, then
 * marks it paid — which posts one payroll expense per staff member into the
 * accounting ledger.
 */
export const payrollRoute = new Hono<AppContext>();

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const round = (n: number) => Math.round(n * 100) / 100;

function periodBounds(period: string): { from: string; to: string } {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(last).padStart(2, "0")}` };
}

export function computeBasePay(payType: string, rate: number, days: number, minutes: number): number {
  if (payType === "daily") return round(rate * days);
  if (payType === "hourly") return round((rate * minutes) / 60);
  return round(rate); // monthly salary; absences are adjusted via deductions
}

payrollRoute.get("/runs", async (c) => {
  const db = createDb(c.env.DB);
  const runs = await db.select().from(schema.payrollRuns).where(eq(schema.payrollRuns.tenant_id, c.get("tenantId"))).orderBy(desc(schema.payrollRuns.period));
  return c.json({ runs });
});

payrollRoute.get("/runs/:id", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const [run] = await db.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.id, c.req.param("id")), eq(schema.payrollRuns.tenant_id, tenantId))).limit(1);
  if (!run) return c.json({ error: "Not found" }, 404);
  const lines = await db
    .select({ line: schema.payrollLines, staff_name: schema.staff.name })
    .from(schema.payrollLines)
    .innerJoin(schema.staff, eq(schema.staff.id, schema.payrollLines.staff_id))
    .where(and(eq(schema.payrollLines.run_id, run.id), eq(schema.payrollLines.tenant_id, tenantId)))
    .orderBy(asc(schema.staff.name));
  return c.json({ run, lines: lines.map((l) => ({ ...l.line, staff_name: l.staff_name })) });
});

/** Creates (or recalculates, while still a draft) the payroll for a month. */
payrollRoute.post("/runs", async (c) => {
  const parsed = z.object({ period: z.string().regex(PERIOD_RE) }).safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: "period must be YYYY-MM" }, 400);
  const { period } = parsed.data;
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");

  const [existing] = await db.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.tenant_id, tenantId), eq(schema.payrollRuns.period, period))).limit(1);
  if (existing?.status === "paid") return c.json({ error: "Payroll for this month is already paid" }, 409);

  // Keep the owner's manual adjustments when recalculating a draft.
  const previous = existing ? await db.select().from(schema.payrollLines).where(and(eq(schema.payrollLines.run_id, existing.id), eq(schema.payrollLines.tenant_id, tenantId))) : [];
  const prevByStaff = new Map(previous.map((l) => [l.staff_id, l]));

  const { from, to } = periodBounds(period);
  const staff = await db.select().from(schema.staff).where(and(eq(schema.staff.tenant_id, tenantId), eq(schema.staff.active, true)));
  const attendanceRows = await c.env.DB.prepare("SELECT staff_id, clock_in_at, clock_out_at FROM attendance WHERE tenant_id=? AND work_date BETWEEN ? AND ?")
    .bind(tenantId, from, to)
    .all<{ staff_id: string; clock_in_at: string; clock_out_at: string | null }>();
  const worked = new Map<string, { days: number; minutes: number }>();
  for (const a of attendanceRows.results) {
    const w = worked.get(a.staff_id) ?? { days: 0, minutes: 0 };
    w.days += 1;
    if (a.clock_out_at) w.minutes += workedMinutes(a.clock_in_at, a.clock_out_at); // open shifts don't count toward hours
    worked.set(a.staff_id, w);
  }

  const runId = existing?.id ?? crypto.randomUUID();
  const lines = staff.map((s) => {
    const w = worked.get(s.id) ?? { days: 0, minutes: 0 };
    const prev = prevByStaff.get(s.id);
    const base = computeBasePay(s.pay_type, s.pay_rate, w.days, w.minutes);
    const bonus = prev?.bonus ?? 0;
    const deductions = prev?.deductions ?? 0;
    return {
      id: crypto.randomUUID(),
      tenant_id: tenantId,
      run_id: runId,
      staff_id: s.id,
      pay_type: s.pay_type,
      pay_rate: s.pay_rate,
      days_worked: w.days,
      minutes_worked: w.minutes,
      base_amount: base,
      bonus,
      deductions,
      net_amount: round(Math.max(0, base + bonus - deductions)),
      notes: prev?.notes ?? null,
    };
  });
  const total = round(lines.reduce((s, l) => s + l.net_amount, 0));

  const stmts = [];
  if (existing) {
    stmts.push(c.env.DB.prepare("DELETE FROM payroll_lines WHERE run_id=? AND tenant_id=?").bind(runId, tenantId));
    stmts.push(c.env.DB.prepare("UPDATE payroll_runs SET total=?, updated_at=? WHERE id=?").bind(total, new Date().toISOString(), runId));
  } else {
    stmts.push(c.env.DB.prepare("INSERT INTO payroll_runs (id,tenant_id,period,status,total) VALUES (?,?,?,'draft',?)").bind(runId, tenantId, period, total));
  }
  for (const l of lines) {
    stmts.push(
      c.env.DB.prepare("INSERT INTO payroll_lines (id,tenant_id,run_id,staff_id,pay_type,pay_rate,days_worked,minutes_worked,base_amount,bonus,deductions,net_amount,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(l.id, l.tenant_id, l.run_id, l.staff_id, l.pay_type, l.pay_rate, l.days_worked, l.minutes_worked, l.base_amount, l.bonus, l.deductions, l.net_amount, l.notes)
    );
  }
  await c.env.DB.batch(stmts);
  return c.json({ id: runId, total, lines: lines.length }, existing ? 200 : 201);
});

const lineEditSchema = z.object({
  base_amount: z.number().min(0).optional(),
  bonus: z.number().min(0).optional(),
  deductions: z.number().min(0).optional(),
  notes: z.string().max(500).nullable().optional(),
});

payrollRoute.patch("/runs/:id/lines/:lineId", async (c) => {
  const parsed = lineEditSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const [run] = await db.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.id, c.req.param("id")), eq(schema.payrollRuns.tenant_id, tenantId))).limit(1);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (run.status !== "draft") return c.json({ error: "Paid payroll can't be changed" }, 409);
  const [line] = await db.select().from(schema.payrollLines).where(and(eq(schema.payrollLines.id, c.req.param("lineId")), eq(schema.payrollLines.run_id, run.id))).limit(1);
  if (!line) return c.json({ error: "Not found" }, 404);

  const next = { ...line, ...Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)) };
  const net = round(Math.max(0, next.base_amount + next.bonus - next.deductions));
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE payroll_lines SET base_amount=?, bonus=?, deductions=?, net_amount=?, notes=? WHERE id=?").bind(next.base_amount, next.bonus, next.deductions, net, next.notes ?? null, line.id),
    c.env.DB.prepare("UPDATE payroll_runs SET total=(SELECT ROUND(COALESCE(SUM(net_amount),0),2) FROM payroll_lines WHERE run_id=?), updated_at=? WHERE id=?").bind(run.id, new Date().toISOString(), run.id),
  ]);
  return c.json({ ok: true, net_amount: net });
});

/** Marks the run paid and posts each staff member's net pay to the expense ledger as payroll. */
payrollRoute.post("/runs/:id/pay", async (c) => {
  const parsed = z.object({ payment_method: z.enum(["cash", "card", "bank_transfer"]).default("bank_transfer"), paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const [run] = await db.select().from(schema.payrollRuns).where(and(eq(schema.payrollRuns.id, c.req.param("id")), eq(schema.payrollRuns.tenant_id, tenantId))).limit(1);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (run.status === "paid") return c.json({ error: "Already paid" }, 409);
  const lines = await db
    .select({ line: schema.payrollLines, staff_name: schema.staff.name })
    .from(schema.payrollLines)
    .innerJoin(schema.staff, eq(schema.staff.id, schema.payrollLines.staff_id))
    .where(eq(schema.payrollLines.run_id, run.id));
  // Dated the day it's paid — or the period's last day when paying a past month late.
  const { date: today } = await tenantToday(db, tenantId);
  const periodEnd = periodBounds(run.period).to;
  const paidOn = parsed.data.paid_on ?? (today < periodEnd ? today : periodEnd);
  const now = new Date().toISOString();

  const stmts = [
    // Guard against a double-click: only the request that flips draft->paid posts expenses.
    c.env.DB.prepare("UPDATE payroll_runs SET status='paid', payment_method=?, paid_at=?, updated_at=? WHERE id=? AND status='draft'").bind(parsed.data.payment_method, now, now, run.id),
    ...lines
      .filter((l) => l.line.net_amount > 0)
      .map((l) =>
        c.env.DB.prepare(
          "INSERT INTO expenses (id,tenant_id,kind,category,description,amount,vat_amount,expense_date,payment_method,staff_id,payroll_run_id) SELECT ?,?,'wages','payroll',?,?,0,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM expenses WHERE payroll_run_id=? AND staff_id=?)"
        ).bind(crypto.randomUUID(), tenantId, `Salary ${run.period} · ${l.staff_name}`, l.line.net_amount, paidOn, parsed.data.payment_method, l.line.staff_id, run.id, run.id, l.line.staff_id)
      ),
  ];
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

payrollRoute.delete("/runs/:id", async (c) => {
  const tenantId = c.get("tenantId");
  const run = await c.env.DB.prepare("SELECT status FROM payroll_runs WHERE id=? AND tenant_id=?").bind(c.req.param("id"), tenantId).first<{ status: string }>();
  if (!run) return c.json({ error: "Not found" }, 404);
  if (run.status !== "draft") return c.json({ error: "Paid payroll can't be deleted" }, 409);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM payroll_lines WHERE run_id=? AND tenant_id=?").bind(c.req.param("id"), tenantId),
    c.env.DB.prepare("DELETE FROM payroll_runs WHERE id=? AND tenant_id=?").bind(c.req.param("id"), tenantId),
  ]);
  return c.json({ ok: true });
});
