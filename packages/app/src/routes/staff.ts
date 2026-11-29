import { Hono } from "hono";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { createDb, schema } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";

export const staffRoute = new Hono<AppContext>();

const staffSchema = z.object({
  name: z.string().min(1),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  role: z.string().default("technician"),
  color: z.string().default("#4F46E5"),
  active: z.boolean().default(true),
  // Neighbourhoods/zones this staff member covers — empty/omitted means
  // they cover every area (see lib/staff-matching.ts). Free text, same
  // convention as leads.area / customer_addresses.area.
  service_areas: z.array(z.string().min(1)).default([]),
  pay_type: z.enum(["monthly", "daily", "hourly"]).default("monthly"),
  pay_rate: z.number().min(0).max(1_000_000).default(0),
  joined_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

const availabilitySchema = z.object({
  day_of_week: z.number().int().min(0).max(6),
  start_time: z.string().regex(/^\d{2}:\d{2}$/),
  end_time: z.string().regex(/^\d{2}:\d{2}$/),
});

staffRoute.get("/", async (c) => {
  const db = createDb(c.env.DB);
  const rows = await db.select().from(schema.staff).where(eq(schema.staff.tenant_id, c.get("tenantId")));
  return c.json({ staff: rows });
});

staffRoute.post("/", async (c) => {
  const parsed = staffSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const id = crypto.randomUUID();
  await db.insert(schema.staff).values({ id, tenant_id: c.get("tenantId"), ...parsed.data });
  return c.json({ id }, 201);
});

staffRoute.patch("/:id", async (c) => {
  const parsed = staffSchema.partial().safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  await db
    .update(schema.staff)
    .set({ ...parsed.data, updated_at: new Date().toISOString() })
    .where(and(eq(schema.staff.id, c.req.param("id")), eq(schema.staff.tenant_id, c.get("tenantId"))));
  return c.json({ ok: true });
});

staffRoute.post("/:id/availability", async (c) => {
  const parsed = availabilitySchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const id = crypto.randomUUID();
  await db
    .insert(schema.staffAvailability)
    .values({ id, tenant_id: c.get("tenantId"), staff_id: c.req.param("id"), ...parsed.data });
  return c.json({ id }, 201);
});

staffRoute.get("/:id/availability", async (c) => {
  const db = createDb(c.env.DB);
  const rows = await db
    .select()
    .from(schema.staffAvailability)
    .where(
      and(eq(schema.staffAvailability.staff_id, c.req.param("id")), eq(schema.staffAvailability.tenant_id, c.get("tenantId")))
    );
  return c.json({ availability: rows });
});

staffRoute.delete("/:id/availability/:availabilityId", async (c) => {
  const db = createDb(c.env.DB);
  await db
    .delete(schema.staffAvailability)
    .where(
      and(
        eq(schema.staffAvailability.id, c.req.param("availabilityId")),
        eq(schema.staffAvailability.staff_id, c.req.param("id")),
        eq(schema.staffAvailability.tenant_id, c.get("tenantId"))
      )
    );
  return c.json({ ok: true });
});

/**
 * Staff profile for the owner: this month's attendance and hours, jobs,
 * routine visits and work logs from the staff app, their login, and payroll
 * history — one place to see what a crew member did and was paid.
 */
staffRoute.get("/:id/profile", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.req.param("id");
  const [member] = await db.select().from(schema.staff).where(and(eq(schema.staff.id, staffId), eq(schema.staff.tenant_id, tenantId))).limit(1);
  if (!member) return c.json({ error: "Not found" }, 404);
  const month = /^\d{4}-\d{2}$/.test(c.req.query("month") ?? "") ? c.req.query("month")! : new Date().toISOString().slice(0, 7);
  const DB = c.env.DB;

  const attendance = await DB.prepare("SELECT id, work_date, clock_in_at, clock_out_at, notes FROM attendance WHERE tenant_id=? AND staff_id=? AND substr(work_date,1,7)=? ORDER BY work_date DESC").bind(tenantId, staffId, month).all<{ clock_in_at: string; clock_out_at: string | null }>();
  const minutes = attendance.results.reduce((s, a) => s + (a.clock_out_at ? Math.max(0, Math.round((Date.parse(a.clock_out_at) - Date.parse(a.clock_in_at)) / 60000)) : 0), 0);
  const jobs = await DB.prepare("SELECT COUNT(*) n FROM bookings WHERE tenant_id=? AND staff_id=? AND status='completed' AND substr(scheduled_start,1,7)=?").bind(tenantId, staffId, month).first<{ n: number }>();
  const visits = await DB.prepare("SELECT COUNT(*) n FROM routine_completions WHERE tenant_id=? AND staff_id=? AND substr(service_date,1,7)=?").bind(tenantId, staffId, month).first<{ n: number }>();
  const logs = await DB.prepare("SELECT w.id, w.log_date, w.description, w.minutes, cu.name customer_name FROM work_logs w LEFT JOIN customers cu ON cu.id=w.customer_id WHERE w.tenant_id=? AND w.staff_id=? AND substr(w.log_date,1,7)=? ORDER BY w.created_at DESC LIMIT 100").bind(tenantId, staffId, month).all();
  const login = await DB.prepare("SELECT id, email, phone, active FROM tenant_users WHERE tenant_id=? AND staff_id=? LIMIT 1").bind(tenantId, staffId).first();
  const payroll = await DB.prepare("SELECT r.period, r.status, l.days_worked, l.minutes_worked, l.base_amount, l.bonus, l.deductions, l.net_amount FROM payroll_lines l JOIN payroll_runs r ON r.id=l.run_id WHERE l.tenant_id=? AND l.staff_id=? ORDER BY r.period DESC LIMIT 24").bind(tenantId, staffId).all();
  const routines = await DB.prepare("SELECT r.id, r.title, cu.name customer_name, r.days_of_week, r.time_of_day FROM customer_routines r JOIN customers cu ON cu.id=r.customer_id WHERE r.tenant_id=? AND r.staff_id=? AND r.active=1").bind(tenantId, staffId).all();

  return c.json({
    staff: member,
    month,
    login,
    stats: { daysWorked: attendance.results.length, minutesWorked: minutes, jobsCompleted: jobs?.n ?? 0, routineVisits: visits?.n ?? 0 },
    attendance: attendance.results,
    workLogs: logs.results,
    routines: routines.results.map((r) => ({ ...r, days_of_week: JSON.parse(String((r as { days_of_week: string }).days_of_week)) })),
    payroll: payroll.results,
  });
});
