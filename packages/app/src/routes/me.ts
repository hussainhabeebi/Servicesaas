import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { createDb, schema } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";
import { DATE_RE, dayOfWeek, tenantToday, workedMinutes } from "../lib/workforce";
import { chargeRoutineVisit, reverseRoutineCharge } from "../lib/routine-billing";
import { sendCompletionNotifications } from "../lib/billing-on-completion";

/**
 * Staff self-service ("My Day"): clock in/out for daily attendance, see
 * today's customer routines and assigned tasks, and write work logs.
 * Everything is scoped to the caller's own staff_id from the JWT — never a
 * client-supplied one — so a crew login can only see/act on its own records.
 */
export const meRoute = new Hono<AppContext>();

meRoute.use("*", async (c, next) => {
  if (!c.get("staffId")) return c.json({ error: "This login isn't linked to a staff record" }, 403);
  await next();
});

const geoSchema = z.object({ lat: z.number().optional(), lng: z.number().optional(), notes: z.string().max(500).optional() });

/** Everything the staff home screen needs in one round trip. */
meRoute.get("/today", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;
  const { date } = await tenantToday(db, tenantId);
  const day = c.req.query("date") && DATE_RE.test(c.req.query("date")!) ? c.req.query("date")! : date;

  const [staffRow] = await db.select({ name: schema.staff.name }).from(schema.staff).where(and(eq(schema.staff.id, staffId), eq(schema.staff.tenant_id, tenantId))).limit(1);

  const [attendance] = await db
    .select()
    .from(schema.attendance)
    .where(and(eq(schema.attendance.tenant_id, tenantId), eq(schema.attendance.staff_id, staffId), eq(schema.attendance.work_date, day)))
    .limit(1);

  const routineRows = await db
    .select({
      id: schema.customerRoutines.id,
      title: schema.customerRoutines.title,
      days_of_week: schema.customerRoutines.days_of_week,
      time_of_day: schema.customerRoutines.time_of_day,
      checklist: schema.customerRoutines.checklist,
      notes: schema.customerRoutines.notes,
      customer_id: schema.customerRoutines.customer_id,
      customer_name: schema.customers.name,
      customer_phone: schema.customers.phone,
    })
    .from(schema.customerRoutines)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.customerRoutines.customer_id))
    .where(
      and(
        eq(schema.customerRoutines.tenant_id, tenantId),
        eq(schema.customerRoutines.active, true),
        or(eq(schema.customerRoutines.staff_id, staffId), isNull(schema.customerRoutines.staff_id))
      )
    );
  const dow = dayOfWeek(day);
  const todaysRoutines = routineRows.filter((r) => (r.days_of_week ?? []).includes(dow));

  const completions = todaysRoutines.length
    ? await db
        .select()
        .from(schema.routineCompletions)
        .where(
          and(
            eq(schema.routineCompletions.tenant_id, tenantId),
            eq(schema.routineCompletions.service_date, day),
            inArray(schema.routineCompletions.routine_id, todaysRoutines.map((r) => r.id))
          )
        )
    : [];
  const completionByRoutine = new Map(completions.map((x) => [x.routine_id, x]));

  const tasks = await db
    .select()
    .from(schema.tasks)
    .where(and(eq(schema.tasks.tenant_id, tenantId), eq(schema.tasks.assigned_staff_id, staffId), eq(schema.tasks.status, "pending")));

  const logs = await db
    .select({
      id: schema.workLogs.id,
      description: schema.workLogs.description,
      minutes: schema.workLogs.minutes,
      customer_id: schema.workLogs.customer_id,
      created_at: schema.workLogs.created_at,
    })
    .from(schema.workLogs)
    .where(and(eq(schema.workLogs.tenant_id, tenantId), eq(schema.workLogs.staff_id, staffId), eq(schema.workLogs.log_date, day)))
    .orderBy(desc(schema.workLogs.created_at));

  return c.json({
    date: day,
    staffName: staffRow?.name ?? null,
    attendance: attendance ? { ...attendance, worked_minutes: workedMinutes(attendance.clock_in_at, attendance.clock_out_at) } : null,
    routines: todaysRoutines.map((r) => ({ ...r, completion: completionByRoutine.get(r.id) ?? null })),
    tasks,
    workLogs: logs,
  });
});

meRoute.post("/clock-in", async (c) => {
  const parsed = geoSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;
  const { date } = await tenantToday(db, tenantId);

  const [existing] = await db
    .select({ id: schema.attendance.id })
    .from(schema.attendance)
    .where(and(eq(schema.attendance.tenant_id, tenantId), eq(schema.attendance.staff_id, staffId), eq(schema.attendance.work_date, date)))
    .limit(1);
  if (existing) return c.json({ error: "Already clocked in today" }, 409);

  const id = crypto.randomUUID();
  await db.insert(schema.attendance).values({
    id,
    tenant_id: tenantId,
    staff_id: staffId,
    work_date: date,
    clock_in_at: new Date().toISOString(),
    clock_in_lat: parsed.data.lat,
    clock_in_lng: parsed.data.lng,
    notes: parsed.data.notes,
  });
  return c.json({ id, work_date: date }, 201);
});

meRoute.post("/clock-out", async (c) => {
  const parsed = geoSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;

  // Close the most recent open shift — covers a shift that runs past midnight.
  const [open] = await db
    .select()
    .from(schema.attendance)
    .where(and(eq(schema.attendance.tenant_id, tenantId), eq(schema.attendance.staff_id, staffId), isNull(schema.attendance.clock_out_at)))
    .orderBy(desc(schema.attendance.clock_in_at))
    .limit(1);
  if (!open) return c.json({ error: "You're not clocked in" }, 409);

  const now = new Date().toISOString();
  await db
    .update(schema.attendance)
    .set({
      clock_out_at: now,
      clock_out_lat: parsed.data.lat,
      clock_out_lng: parsed.data.lng,
      notes: parsed.data.notes ? [open.notes, parsed.data.notes].filter(Boolean).join("\n") : open.notes,
      updated_at: now,
    })
    .where(and(eq(schema.attendance.id, open.id), eq(schema.attendance.tenant_id, tenantId)));
  return c.json({ ok: true, worked_minutes: workedMinutes(open.clock_in_at, now) });
});

/** Own attendance history, newest first. */
meRoute.get("/attendance", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;
  const { from, to } = c.req.query();
  const conditions = [eq(schema.attendance.tenant_id, tenantId), eq(schema.attendance.staff_id, staffId)];
  if (from && DATE_RE.test(from)) conditions.push(gte(schema.attendance.work_date, from));
  if (to && DATE_RE.test(to)) conditions.push(lte(schema.attendance.work_date, to));
  const rows = await db.select().from(schema.attendance).where(and(...conditions)).orderBy(desc(schema.attendance.work_date)).limit(62);
  return c.json({ attendance: rows.map((r) => ({ ...r, worked_minutes: workedMinutes(r.clock_in_at, r.clock_out_at) })) });
});

const workLogSchema = z.object({
  description: z.string().min(1).max(2000),
  minutes: z.number().int().min(0).max(24 * 60).optional(),
  customer_id: z.string().optional(),
  booking_id: z.string().optional(),
});

meRoute.post("/work-logs", async (c) => {
  const parsed = workLogSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;

  if (parsed.data.customer_id) {
    const [cust] = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.id, parsed.data.customer_id), eq(schema.customers.tenant_id, tenantId))).limit(1);
    if (!cust) return c.json({ error: "Unknown customer" }, 400);
  }
  if (parsed.data.booking_id) {
    const [booking] = await db.select({ staff_id: schema.bookings.staff_id }).from(schema.bookings).where(and(eq(schema.bookings.id, parsed.data.booking_id), eq(schema.bookings.tenant_id, tenantId))).limit(1);
    if (!booking || booking.staff_id !== staffId) return c.json({ error: "Not your job" }, 403);
  }

  const { date } = await tenantToday(db, tenantId);
  const id = crypto.randomUUID();
  await db.insert(schema.workLogs).values({ id, tenant_id: tenantId, staff_id: staffId, log_date: date, ...parsed.data });
  return c.json({ id }, 201);
});

meRoute.delete("/work-logs/:id", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;
  const { date } = await tenantToday(db, tenantId);
  // Staff may only remove their own entries from today — older logs are a record for the owner.
  await db
    .delete(schema.workLogs)
    .where(and(eq(schema.workLogs.id, c.req.param("id")), eq(schema.workLogs.tenant_id, tenantId), eq(schema.workLogs.staff_id, staffId), eq(schema.workLogs.log_date, date)));
  return c.json({ ok: true });
});

const completeRoutineSchema = z.object({
  done_items: z.array(z.string()).default([]),
  notes: z.string().max(1000).optional(),
});

meRoute.post("/routines/:id/complete", async (c) => {
  const parsed = completeRoutineSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;
  const routineId = c.req.param("id");

  const [routine] = await db.select().from(schema.customerRoutines).where(and(eq(schema.customerRoutines.id, routineId), eq(schema.customerRoutines.tenant_id, tenantId))).limit(1);
  if (!routine || !routine.active) return c.json({ error: "Not found" }, 404);
  if (routine.staff_id && routine.staff_id !== staffId) return c.json({ error: "Not your routine" }, 403);

  const { date } = await tenantToday(db, tenantId);
  const doneItems = parsed.data.done_items.filter((item) => routine.checklist.includes(item));
  const now = new Date().toISOString();
  await db
    .insert(schema.routineCompletions)
    .values({ id: crypto.randomUUID(), tenant_id: tenantId, routine_id: routineId, staff_id: staffId, service_date: date, done_items: doneItems, notes: parsed.data.notes, completed_at: now })
    .onConflictDoUpdate({
      target: [schema.routineCompletions.tenant_id, schema.routineCompletions.routine_id, schema.routineCompletions.service_date],
      set: { staff_id: staffId, done_items: doneItems, notes: parsed.data.notes, completed_at: now },
    });

  // The visit lands on the customer's account: a priced routine adds a line to
  // their billing-cycle invoice (idempotent per routine per day) and queues the
  // same "service completed" WhatsApp message completed jobs send.
  const charge = await chargeRoutineVisit(c.env, tenantId, routine, date);
  if (charge) {
    await db
      .update(schema.routineCompletions)
      .set({ charge_key: charge.chargeKey })
      .where(and(eq(schema.routineCompletions.tenant_id, tenantId), eq(schema.routineCompletions.routine_id, routineId), eq(schema.routineCompletions.service_date, date)));
    c.executionCtx.waitUntil(sendCompletionNotifications(c.env, tenantId).catch(() => {}));
  }
  return c.json({ ok: true, service_date: date, billed: charge ? { amount: charge.amount, invoiceId: charge.invoiceId } : null });
});

meRoute.delete("/routines/:id/complete", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;
  const { date } = await tenantToday(db, tenantId);
  const where = and(
    eq(schema.routineCompletions.tenant_id, tenantId),
    eq(schema.routineCompletions.routine_id, c.req.param("id")),
    eq(schema.routineCompletions.service_date, date),
    eq(schema.routineCompletions.staff_id, staffId)
  );
  const [completion] = await db.select({ charge_key: schema.routineCompletions.charge_key }).from(schema.routineCompletions).where(where).limit(1);
  if (!completion) return c.json({ ok: true });
  if (completion.charge_key) {
    const reversed = await reverseRoutineCharge(c.env, tenantId, completion.charge_key);
    if (!reversed.ok) return c.json({ error: reversed.reason }, 409);
  }
  await db.delete(schema.routineCompletions).where(where);
  return c.json({ ok: true });
});

meRoute.patch("/tasks/:id/done", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  await db
    .update(schema.tasks)
    .set({ status: "done" })
    .where(and(eq(schema.tasks.id, c.req.param("id")), eq(schema.tasks.tenant_id, tenantId), eq(schema.tasks.assigned_staff_id, c.get("staffId")!)));
  return c.json({ ok: true });
});

/** Customer list for tagging a work log — names only, no contact/billing data. */
meRoute.get("/customers", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const staffId = c.get("staffId")!;
  // Only customers this staff member actually serves: assigned bookings or routines.
  const fromBookings = await db
    .selectDistinct({ id: schema.customers.id, name: schema.customers.name })
    .from(schema.bookings)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.bookings.customer_id))
    .where(and(eq(schema.bookings.tenant_id, tenantId), eq(schema.bookings.staff_id, staffId)));
  const fromRoutines = await db
    .selectDistinct({ id: schema.customers.id, name: schema.customers.name })
    .from(schema.customerRoutines)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.customerRoutines.customer_id))
    .where(and(eq(schema.customerRoutines.tenant_id, tenantId), or(eq(schema.customerRoutines.staff_id, staffId), isNull(schema.customerRoutines.staff_id))));
  const byId = new Map([...fromBookings, ...fromRoutines].map((x) => [x.id, x]));
  return c.json({ customers: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)) });
});
