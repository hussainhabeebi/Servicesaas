import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { createDb, schema } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";
import { DATE_RE, dayOfWeek, tenantToday, workedMinutes } from "../lib/workforce";

/**
 * Owner-side view of the staff workforce app: who's clocked in, attendance
 * history, work logs, and the customer routines staff carry out. The
 * staff-facing counterpart is routes/me.ts.
 */
export const workforceRoute = new Hono<AppContext>();

// --- Attendance ------------------------------------------------------------

/** Every active staff member and their attendance for one day — the "who's in today" board. */
workforceRoute.get("/attendance/day", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const q = c.req.query("date");
  const date = q && DATE_RE.test(q) ? q : (await tenantToday(db, tenantId)).date;

  const staff = await db
    .select({ id: schema.staff.id, name: schema.staff.name, color: schema.staff.color })
    .from(schema.staff)
    .where(and(eq(schema.staff.tenant_id, tenantId), eq(schema.staff.active, true)));
  const rows = await db.select().from(schema.attendance).where(and(eq(schema.attendance.tenant_id, tenantId), eq(schema.attendance.work_date, date)));
  const byStaff = new Map(rows.map((r) => [r.staff_id, r]));

  return c.json({
    date,
    staff: staff.map((s) => {
      const a = byStaff.get(s.id) ?? null;
      return {
        ...s,
        status: !a ? "absent" : a.clock_out_at ? "clocked_out" : "clocked_in",
        attendance: a ? { ...a, worked_minutes: workedMinutes(a.clock_in_at, a.clock_out_at) } : null,
      };
    }),
  });
});

/** Attendance history over a date range — for payroll / timesheets. */
workforceRoute.get("/attendance", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const { from, to, staff_id } = c.req.query();
  const conditions = [eq(schema.attendance.tenant_id, tenantId)];
  if (from && DATE_RE.test(from)) conditions.push(gte(schema.attendance.work_date, from));
  if (to && DATE_RE.test(to)) conditions.push(lte(schema.attendance.work_date, to));
  if (staff_id) conditions.push(eq(schema.attendance.staff_id, staff_id));
  const rows = await db
    .select({ attendance: schema.attendance, staff_name: schema.staff.name })
    .from(schema.attendance)
    .innerJoin(schema.staff, eq(schema.staff.id, schema.attendance.staff_id))
    .where(and(...conditions))
    .orderBy(desc(schema.attendance.work_date))
    .limit(1000);
  return c.json({
    attendance: rows.map((r) => ({ ...r.attendance, staff_name: r.staff_name, worked_minutes: workedMinutes(r.attendance.clock_in_at, r.attendance.clock_out_at) })),
  });
});

const isoSchema = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date-time");
const attendanceEditSchema = z.object({
  clock_in_at: isoSchema.optional(),
  clock_out_at: isoSchema.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

/** Owner correction (forgot to clock out, wrong time) — stamped with who edited it. */
workforceRoute.patch("/attendance/:id", async (c) => {
  const parsed = attendanceEditSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const [row] = await db.select().from(schema.attendance).where(and(eq(schema.attendance.id, c.req.param("id")), eq(schema.attendance.tenant_id, tenantId))).limit(1);
  if (!row) return c.json({ error: "Not found" }, 404);

  const clockIn = parsed.data.clock_in_at ? new Date(parsed.data.clock_in_at).toISOString() : row.clock_in_at;
  const clockOut = parsed.data.clock_out_at === undefined ? row.clock_out_at : parsed.data.clock_out_at ? new Date(parsed.data.clock_out_at).toISOString() : null;
  if (clockOut && clockOut < clockIn) return c.json({ error: "Clock-out must be after clock-in" }, 400);

  await db
    .update(schema.attendance)
    .set({
      clock_in_at: clockIn,
      clock_out_at: clockOut,
      notes: parsed.data.notes === undefined ? row.notes : parsed.data.notes,
      edited_by: c.get("tenantUserId"),
      updated_at: new Date().toISOString(),
    })
    .where(and(eq(schema.attendance.id, row.id), eq(schema.attendance.tenant_id, tenantId)));
  return c.json({ ok: true });
});

// --- Work logs -------------------------------------------------------------

workforceRoute.get("/work-logs", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const { from, to, staff_id } = c.req.query();
  const conditions = [eq(schema.workLogs.tenant_id, tenantId)];
  if (from && DATE_RE.test(from)) conditions.push(gte(schema.workLogs.log_date, from));
  if (to && DATE_RE.test(to)) conditions.push(lte(schema.workLogs.log_date, to));
  if (staff_id) conditions.push(eq(schema.workLogs.staff_id, staff_id));
  const rows = await db
    .select({ log: schema.workLogs, staff_name: schema.staff.name, customer_name: schema.customers.name })
    .from(schema.workLogs)
    .innerJoin(schema.staff, eq(schema.staff.id, schema.workLogs.staff_id))
    .leftJoin(schema.customers, eq(schema.customers.id, schema.workLogs.customer_id))
    .where(and(...conditions))
    .orderBy(desc(schema.workLogs.created_at))
    .limit(500);
  return c.json({ workLogs: rows.map((r) => ({ ...r.log, staff_name: r.staff_name, customer_name: r.customer_name })) });
});

// --- Customer routines -----------------------------------------------------

const routineSchema = z.object({
  customer_id: z.string().min(1),
  staff_id: z.string().nullable().optional(),
  title: z.string().min(1).max(200),
  days_of_week: z.array(z.number().int().min(0).max(6)).min(1),
  time_of_day: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  checklist: z.array(z.string().min(1).max(200)).max(50).default([]),
  notes: z.string().max(2000).nullable().optional(),
  price_per_visit: z.number().min(0).max(100000).nullable().optional(),
  active: z.boolean().optional(),
});

async function checkRefs(db: ReturnType<typeof createDb>, tenantId: string, customerId?: string, staffId?: string | null): Promise<string | null> {
  if (customerId) {
    const [cust] = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.id, customerId), eq(schema.customers.tenant_id, tenantId))).limit(1);
    if (!cust) return "Unknown customer";
  }
  if (staffId) {
    const [s] = await db.select({ id: schema.staff.id }).from(schema.staff).where(and(eq(schema.staff.id, staffId), eq(schema.staff.tenant_id, tenantId))).limit(1);
    if (!s) return "Unknown staff member";
  }
  return null;
}

workforceRoute.get("/routines", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const q = c.req.query("date");
  const date = q && DATE_RE.test(q) ? q : (await tenantToday(db, tenantId)).date;

  const rows = await db
    .select({ routine: schema.customerRoutines, customer_name: schema.customers.name, staff_name: schema.staff.name })
    .from(schema.customerRoutines)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.customerRoutines.customer_id))
    .leftJoin(schema.staff, eq(schema.staff.id, schema.customerRoutines.staff_id))
    .where(eq(schema.customerRoutines.tenant_id, tenantId));
  const completions = await db
    .select({ completion: schema.routineCompletions, staff_name: schema.staff.name })
    .from(schema.routineCompletions)
    .innerJoin(schema.staff, eq(schema.staff.id, schema.routineCompletions.staff_id))
    .where(and(eq(schema.routineCompletions.tenant_id, tenantId), eq(schema.routineCompletions.service_date, date)));
  const byRoutine = new Map(completions.map((x) => [x.completion.routine_id, { ...x.completion, staff_name: x.staff_name }]));
  const dow = dayOfWeek(date);

  return c.json({
    date,
    routines: rows
      .map((r) => ({
        ...r.routine,
        customer_name: r.customer_name,
        staff_name: r.staff_name,
        due_on_date: r.routine.active && r.routine.days_of_week.includes(dow),
        completion: byRoutine.get(r.routine.id) ?? null,
      }))
      .sort((a, b) => a.customer_name.localeCompare(b.customer_name)),
  });
});

workforceRoute.post("/routines", async (c) => {
  const parsed = routineSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const refError = await checkRefs(db, tenantId, parsed.data.customer_id, parsed.data.staff_id);
  if (refError) return c.json({ error: refError }, 400);
  const id = crypto.randomUUID();
  await db.insert(schema.customerRoutines).values({ id, tenant_id: tenantId, ...parsed.data, days_of_week: [...new Set(parsed.data.days_of_week)].sort((a, b) => a - b) });
  return c.json({ id }, 201);
});

workforceRoute.patch("/routines/:id", async (c) => {
  const parsed = routineSchema.partial().safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const refError = await checkRefs(db, tenantId, parsed.data.customer_id, parsed.data.staff_id);
  if (refError) return c.json({ error: refError }, 400);
  const data = { ...parsed.data, ...(parsed.data.days_of_week ? { days_of_week: [...new Set(parsed.data.days_of_week)].sort((a, b) => a - b) } : {}) };
  await db
    .update(schema.customerRoutines)
    .set({ ...data, updated_at: new Date().toISOString() })
    .where(and(eq(schema.customerRoutines.id, c.req.param("id")), eq(schema.customerRoutines.tenant_id, tenantId)));
  return c.json({ ok: true });
});

/** Soft-delete: completion history stays attached to the routine. */
workforceRoute.delete("/routines/:id", async (c) => {
  const db = createDb(c.env.DB);
  await db
    .update(schema.customerRoutines)
    .set({ active: false, updated_at: new Date().toISOString() })
    .where(and(eq(schema.customerRoutines.id, c.req.param("id")), eq(schema.customerRoutines.tenant_id, c.get("tenantId"))));
  return c.json({ ok: true });
});
