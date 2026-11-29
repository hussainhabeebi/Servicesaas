import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { createDb, schema } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";

export const customersRoute = new Hono<AppContext>();

const customerSchema = z.object({
  billing_cycle: z.enum(["weekly", "monthly", "per_service"]).default("monthly"),
  name: z.string().min(1),
  phone: z.string().min(6),
  email: z.string().email().optional(),
  notes: z.string().optional(),
  tags: z.array(z.string()).default([]),
  preferences: z.record(z.unknown()).default({}),
});

const addressSchema = z.object({
  label: z.string().default("Home"),
  address_line: z.string().min(1),
  area: z.string().optional(),
  city: z.string().optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  is_default: z.boolean().default(false),
});

customersRoute.get("/", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const rows = await db.select().from(schema.customers).where(eq(schema.customers.tenant_id, tenantId));
  // Balance + last visit per customer, so the list doubles as a receivables view.
  const balances = await c.env.DB.prepare(
    "SELECT customer_id, ROUND(SUM(CASE WHEN status IN ('sent','partial','overdue') THEN total-amount_paid ELSE 0 END),2) outstanding, ROUND(SUM(CASE WHEN status='draft' THEN total ELSE 0 END),2) unbilled FROM invoices WHERE tenant_id=? GROUP BY customer_id"
  ).bind(tenantId).all<{ customer_id: string; outstanding: number; unbilled: number }>();
  const lastVisit = await c.env.DB.prepare(
    "SELECT customer_id, MAX(d) last_service FROM (SELECT customer_id, substr(scheduled_start,1,10) d FROM bookings WHERE tenant_id=? AND status='completed' UNION ALL SELECT r.customer_id, rc.service_date FROM routine_completions rc JOIN customer_routines r ON r.id=rc.routine_id WHERE rc.tenant_id=?) GROUP BY customer_id"
  ).bind(tenantId, tenantId).all<{ customer_id: string; last_service: string }>();
  const bal = new Map(balances.results.map((b) => [b.customer_id, b]));
  const last = new Map(lastVisit.results.map((l) => [l.customer_id, l.last_service]));
  return c.json({
    customers: rows.map((r) => ({ ...r, outstanding: bal.get(r.id)?.outstanding ?? 0, unbilled: bal.get(r.id)?.unbilled ?? 0, last_service: last.get(r.id) ?? null })),
  });
});

customersRoute.post("/", async (c) => {
  const parsed = customerSchema.extend({ address: addressSchema.optional() }).safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const { address, ...data } = parsed.data;
  // Phone is the customer's identity across website bookings, WhatsApp and the app.
  const [dupe] = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.tenant_id, tenantId), eq(schema.customers.phone, data.phone))).limit(1);
  if (dupe) return c.json({ error: "A customer with this phone number already exists", id: dupe.id }, 409);
  const id = crypto.randomUUID();
  await db.insert(schema.customers).values({ id, tenant_id: tenantId, ...data });
  if (address) await db.insert(schema.customerAddresses).values({ id: crypto.randomUUID(), tenant_id: tenantId, customer_id: id, ...address, is_default: true });
  return c.json({ id }, 201);
});

customersRoute.get("/:id", async (c) => {
  const db = createDb(c.env.DB);
  const [customer] = await db
    .select()
    .from(schema.customers)
    .where(and(eq(schema.customers.id, c.req.param("id")), eq(schema.customers.tenant_id, c.get("tenantId"))))
    .limit(1);
  if (!customer) return c.json({ error: "Not found" }, 404);
  const addresses = await db
    .select()
    .from(schema.customerAddresses)
    .where(eq(schema.customerAddresses.customer_id, customer.id));
  const bookings = await db
    .select()
    .from(schema.bookings)
    .where(and(eq(schema.bookings.customer_id, customer.id), eq(schema.bookings.tenant_id, c.get("tenantId"))));
  return c.json({ customer, addresses, bookings });
});

customersRoute.patch("/:id", async (c) => {
  if (c.get("tenantRole") === "staff") return c.json({ error: "Forbidden" }, 403);
  const parsed = customerSchema.partial().safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  if (parsed.data.phone) {
    const [dupe] = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.tenant_id, c.get("tenantId")), eq(schema.customers.phone, parsed.data.phone))).limit(1);
    if (dupe && dupe.id !== c.req.param("id")) return c.json({ error: "Another customer already has this phone number" }, 409);
  }
  await db
    .update(schema.customers)
    .set({ ...parsed.data, updated_at: new Date().toISOString() })
    .where(and(eq(schema.customers.id, c.req.param("id")), eq(schema.customers.tenant_id, c.get("tenantId"))));
  return c.json({ ok: true });
});

customersRoute.post("/:id/addresses", async (c) => {
  const parsed = addressSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const id = crypto.randomUUID();
  await db
    .insert(schema.customerAddresses)
    .values({ id, tenant_id: c.get("tenantId"), customer_id: c.req.param("id"), ...parsed.data });
  return c.json({ id }, 201);
});

/**
 * Customer account: everything done for this customer in one place — completed
 * jobs, routine visits (with the checklist items staff ticked and their
 * notes), staff work logs tagged to them — plus their routines and billing
 * (invoices, outstanding balance, what's accrued on the current cycle).
 */
customersRoute.get("/:id/account", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const [customer] = await db
    .select()
    .from(schema.customers)
    .where(and(eq(schema.customers.id, c.req.param("id")), eq(schema.customers.tenant_id, tenantId)))
    .limit(1);
  if (!customer) return c.json({ error: "Not found" }, 404);

  const jobs = await db
    .select({
      id: schema.bookings.id,
      status: schema.bookings.status,
      scheduled_start: schema.bookings.scheduled_start,
      checkin_at: schema.bookings.checkin_at,
      checkout_at: schema.bookings.checkout_at,
      notes: schema.bookings.notes,
      service_name: schema.services.name,
      staff_name: schema.staff.name,
    })
    .from(schema.bookings)
    .leftJoin(schema.services, eq(schema.services.id, schema.bookings.service_id))
    .leftJoin(schema.staff, eq(schema.staff.id, schema.bookings.staff_id))
    .where(and(eq(schema.bookings.tenant_id, tenantId), eq(schema.bookings.customer_id, customer.id), ne(schema.bookings.status, "cancelled")))
    .orderBy(desc(schema.bookings.scheduled_start))
    .limit(200);

  const addresses = await db
    .select()
    .from(schema.customerAddresses)
    .where(and(eq(schema.customerAddresses.customer_id, customer.id), eq(schema.customerAddresses.tenant_id, tenantId)));

  const routines = await db
    .select({ routine: schema.customerRoutines, staff_name: schema.staff.name })
    .from(schema.customerRoutines)
    .leftJoin(schema.staff, eq(schema.staff.id, schema.customerRoutines.staff_id))
    .where(and(eq(schema.customerRoutines.tenant_id, tenantId), eq(schema.customerRoutines.customer_id, customer.id)));
  const routineById = new Map(routines.map((r) => [r.routine.id, r.routine]));

  const visits = routines.length
    ? await db
        .select({ completion: schema.routineCompletions, staff_name: schema.staff.name })
        .from(schema.routineCompletions)
        .innerJoin(schema.staff, eq(schema.staff.id, schema.routineCompletions.staff_id))
        .where(and(eq(schema.routineCompletions.tenant_id, tenantId), inArray(schema.routineCompletions.routine_id, [...routineById.keys()])))
        .orderBy(desc(schema.routineCompletions.service_date))
        .limit(200)
    : [];

  const logs = await db
    .select({ log: schema.workLogs, staff_name: schema.staff.name })
    .from(schema.workLogs)
    .innerJoin(schema.staff, eq(schema.staff.id, schema.workLogs.staff_id))
    .where(and(eq(schema.workLogs.tenant_id, tenantId), eq(schema.workLogs.customer_id, customer.id)))
    .orderBy(desc(schema.workLogs.created_at))
    .limit(200);

  const charges = await c.env.DB.prepare("SELECT booking_id, invoice_id, amount FROM service_completions WHERE tenant_id=? AND customer_id=?")
    .bind(tenantId, customer.id)
    .all<{ booking_id: string; invoice_id: string; amount: number }>();
  const chargeByKey = new Map(charges.results.map((r) => [r.booking_id, r]));

  const invoices = await db
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.tenant_id, tenantId), eq(schema.invoices.customer_id, customer.id)))
    .orderBy(desc(schema.invoices.created_at));
  const live = invoices.filter((i) => i.status !== "cancelled");
  const billed = live.filter((i) => i.status !== "draft");

  type Activity = { kind: "job" | "routine_visit" | "work_log"; id: string; date: string; at: string; title: string; staff_name: string | null; detail: string | null; minutes?: number | null; amount?: number | null; status?: string; items_done?: string[]; items_total?: number };
  const activity: Activity[] = [
    ...jobs.map((j): Activity => ({
      kind: "job",
      id: j.id,
      date: j.scheduled_start.slice(0, 10),
      at: j.checkout_at ?? j.scheduled_start,
      title: j.service_name ?? "Service",
      staff_name: j.staff_name,
      detail: j.notes,
      status: j.status,
      minutes: j.checkin_at && j.checkout_at ? Math.round((Date.parse(j.checkout_at) - Date.parse(j.checkin_at)) / 60000) : null,
      amount: chargeByKey.get(j.id)?.amount ?? null,
    })),
    ...visits.map((v): Activity => {
      const routine = routineById.get(v.completion.routine_id);
      return {
        kind: "routine_visit",
        id: v.completion.id,
        date: v.completion.service_date,
        at: v.completion.completed_at,
        title: routine?.title ?? "Routine visit",
        staff_name: v.staff_name,
        detail: v.completion.notes,
        items_done: v.completion.done_items,
        items_total: routine?.checklist.length ?? 0,
        amount: v.completion.charge_key ? chargeByKey.get(v.completion.charge_key)?.amount ?? null : null,
      };
    }),
    ...logs.map((l): Activity => ({
      kind: "work_log",
      id: l.log.id,
      date: l.log.log_date,
      at: l.log.created_at,
      title: l.log.description,
      staff_name: l.staff_name,
      detail: null,
      minutes: l.log.minutes,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const round = (n: number) => Math.round(n * 100) / 100;
  return c.json({
    customer,
    addresses,
    routines: routines.map((r) => ({ ...r.routine, staff_name: r.staff_name })),
    activity,
    invoices,
    summary: {
      completedJobs: jobs.filter((j) => j.status === "completed").length,
      routineVisits: visits.length,
      minutesLogged: logs.reduce((s, l) => s + (l.log.minutes ?? 0), 0),
      totalBilled: round(billed.reduce((s, i) => s + i.total, 0)),
      totalPaid: round(live.reduce((s, i) => s + i.amount_paid, 0)),
      outstanding: round(billed.reduce((s, i) => s + Math.max(0, i.total - i.amount_paid), 0)),
      accruedNotYetInvoiced: round(live.filter((i) => i.status === "draft").reduce((s, i) => s + i.total, 0)),
    },
  });
});

customersRoute.delete("/:id/addresses/:addressId", async (c) => {
  const db = createDb(c.env.DB);
  await db
    .delete(schema.customerAddresses)
    .where(and(eq(schema.customerAddresses.id, c.req.param("addressId")), eq(schema.customerAddresses.customer_id, c.req.param("id")), eq(schema.customerAddresses.tenant_id, c.get("tenantId"))));
  return c.json({ ok: true });
});
