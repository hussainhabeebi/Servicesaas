import { Hono } from "hono";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { createDb, schema } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";
import { calculateInvoiceTotals, nextInvoiceNumber } from "../lib/vat";
import { sendInvoiceViaWhatsApp } from "../lib/invoicing";

export const invoicesRoute = new Hono<AppContext>();

const lineItemSchema = z.object({
  kind: z.enum(["labor", "materials", "addon"]).default("labor"),
  description: z.string().min(1),
  quantity: z.number().positive().default(1),
  unit_price: z.number().nonnegative(),
});

const createSchema = z.object({
  customer_id: z.string(),
  booking_id: z.string().optional(),
  line_items: z.array(lineItemSchema).min(1),
  due_date: z.string().optional(),
});

invoicesRoute.get("/", async (c) => {
  const db = createDb(c.env.DB);
  const rows = await db
    .select({ invoice: schema.invoices, customer_name: schema.customers.name, customer_phone: schema.customers.phone })
    .from(schema.invoices)
    .leftJoin(schema.customers, eq(schema.customers.id, schema.invoices.customer_id))
    .where(eq(schema.invoices.tenant_id, c.get("tenantId")))
    .orderBy(desc(schema.invoices.created_at));
  return c.json({ invoices: rows.map((r) => ({ ...r.invoice, customer_name: r.customer_name, customer_phone: r.customer_phone })) });
});

invoicesRoute.post("/", async (c) => {
  const parsed = createSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const input = parsed.data;
  const tenantId = c.get("tenantId");
  const db = createDb(c.env.DB);

  const [tenant] = await db.select({ vat_rate: schema.tenants.vat_rate, slug: schema.tenants.slug, currency: schema.tenants.currency }).from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
  if (!tenant) return c.json({ error: "Tenant not found" }, 404);
  const [customer] = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.id, input.customer_id), eq(schema.customers.tenant_id, tenantId))).limit(1);
  if (!customer) return c.json({ error: "Unknown customer" }, 400);

  const priced = input.line_items.map((li) => ({ ...li, total: Math.round(li.quantity * li.unit_price * 100) / 100 }));
  const { subtotal, vat_amount, total } = calculateInvoiceTotals(priced, tenant.vat_rate);

  const existingCount = await db.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.tenant_id, tenantId));
  const invoiceNumber = nextInvoiceNumber(existingCount.length + 1, tenant.slug);

  const invoiceId = crypto.randomUUID();
  await db.insert(schema.invoices).values({
    id: invoiceId,
    tenant_id: tenantId,
    booking_id: input.booking_id,
    customer_id: input.customer_id,
    invoice_number: invoiceNumber,
    status: "draft",
    subtotal,
    vat_amount,
    total,
    currency: tenant.currency,
    due_date: input.due_date,
  });

  await db.insert(schema.invoiceLineItems).values(
    priced.map((li) => ({
      id: crypto.randomUUID(),
      tenant_id: tenantId,
      invoice_id: invoiceId,
      kind: li.kind,
      description: li.description,
      quantity: li.quantity,
      unit_price: li.unit_price,
      total: li.total,
    }))
  );

  return c.json({ id: invoiceId, invoice_number: invoiceNumber, subtotal, vat_amount, total }, 201);
});

invoicesRoute.get("/:id", async (c) => {
  const db = createDb(c.env.DB);
  const [invoice] = await db
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.id, c.req.param("id")), eq(schema.invoices.tenant_id, c.get("tenantId"))))
    .limit(1);
  if (!invoice) return c.json({ error: "Not found" }, 404);
  const lineItems = await db.select().from(schema.invoiceLineItems).where(eq(schema.invoiceLineItems.invoice_id, invoice.id));
  const paymentRows = await db.select().from(schema.payments).where(eq(schema.payments.invoice_id, invoice.id));
  const [customer] = await db.select({ name: schema.customers.name, phone: schema.customers.phone }).from(schema.customers).where(eq(schema.customers.id, invoice.customer_id)).limit(1);
  return c.json({ invoice: { ...invoice, customer_name: customer?.name ?? null, customer_phone: customer?.phone ?? null }, lineItems, payments: paymentRows });
});

/** Renders the invoice PDF, stores it in R2, and sends it to the customer over WhatsApp. */
invoicesRoute.post("/:id/send", async (c) => {
  const result = await sendInvoiceViaWhatsApp(c.env, c.get("tenantId"), c.req.param("id"));
  if (!result.ok) return c.json({ error: result.error }, result.error === "Not found" ? 404 : 400);
  return c.json(result);
});

const recordPaymentSchema = z.object({
  method: z.enum(["cash", "card", "bank_transfer", "payment_link"]),
  gateway: z.enum(["razorpay", "phonepe", "telr", "network_international"]).optional(),
  gateway_ref: z.string().optional(),
  amount: z.number().positive(),
});

invoicesRoute.post("/:id/payments", async (c) => {
  const parsed = recordPaymentSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const tenantId = c.get("tenantId");
  const db = createDb(c.env.DB);
  const invoiceId = c.req.param("id");

  const [invoice] = await db.select().from(schema.invoices).where(and(eq(schema.invoices.id, invoiceId), eq(schema.invoices.tenant_id, tenantId))).limit(1);
  if (!invoice) return c.json({ error: "Not found" }, 404);

  await db.insert(schema.payments).values({
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    invoice_id: invoiceId,
    method: parsed.data.method,
    gateway: parsed.data.gateway,
    gateway_ref: parsed.data.gateway_ref,
    amount: parsed.data.amount,
    status: "success",
    paid_at: new Date().toISOString(),
  });

  const amountPaid = invoice.amount_paid + parsed.data.amount;
  const status = amountPaid >= invoice.total ? "paid" : "partial";
  await db
    .update(schema.invoices)
    .set({ amount_paid: amountPaid, status, paid_at: status === "paid" ? new Date().toISOString() : invoice.paid_at, updated_at: new Date().toISOString() })
    .where(eq(schema.invoices.id, invoiceId));

  return c.json({ ok: true, status });
});

/** Replace a draft invoice's lines (e.g. add materials to a cycle invoice before sending it). */
invoicesRoute.put("/:id/lines", async (c) => {
  const parsed = z.object({ line_items: z.array(lineItemSchema).min(1), due_date: z.string().nullable().optional() }).safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const tenantId = c.get("tenantId");
  const db = createDb(c.env.DB);
  const [invoice] = await db.select().from(schema.invoices).where(and(eq(schema.invoices.id, c.req.param("id")), eq(schema.invoices.tenant_id, tenantId))).limit(1);
  if (!invoice) return c.json({ error: "Not found" }, 404);
  if (invoice.status !== "draft") return c.json({ error: "Only draft invoices can be edited" }, 409);
  const [tenant] = await db.select({ vat_rate: schema.tenants.vat_rate }).from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
  const priced = parsed.data.line_items.map((li) => ({ ...li, total: Math.round(li.quantity * li.unit_price * 100) / 100 }));
  const totals = calculateInvoiceTotals(priced, tenant?.vat_rate ?? 0.05);
  // Visit lines (ids "visit:<key>") are tied to the completion ledger — keep those ids for unchanged visit lines.
  const existing = await db.select().from(schema.invoiceLineItems).where(eq(schema.invoiceLineItems.invoice_id, invoice.id));
  const visitIds = new Map(existing.filter((l) => l.id.startsWith("visit:")).map((l) => [l.description + "|" + l.unit_price, l.id]));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM invoice_line_items WHERE invoice_id=? AND tenant_id=?").bind(invoice.id, tenantId),
    ...priced.map((li) =>
      c.env.DB.prepare("INSERT INTO invoice_line_items (id,tenant_id,invoice_id,kind,description,quantity,unit_price,total) VALUES (?,?,?,?,?,?,?,?)")
        .bind(visitIds.get(li.description + "|" + li.unit_price) ?? crypto.randomUUID(), tenantId, invoice.id, li.kind, li.description, li.quantity, li.unit_price, li.total)
    ),
    c.env.DB.prepare("UPDATE invoices SET subtotal=?, vat_amount=?, total=?, due_date=?, updated_at=? WHERE id=?")
      .bind(totals.subtotal, totals.vat_amount, totals.total, parsed.data.due_date === undefined ? invoice.due_date : parsed.data.due_date, new Date().toISOString(), invoice.id),
  ]);
  return c.json({ ok: true, ...totals });
});

/** Cancel an invoice that has no payments against it. */
invoicesRoute.post("/:id/cancel", async (c) => {
  const tenantId = c.get("tenantId");
  const db = createDb(c.env.DB);
  const [invoice] = await db.select().from(schema.invoices).where(and(eq(schema.invoices.id, c.req.param("id")), eq(schema.invoices.tenant_id, tenantId))).limit(1);
  if (!invoice) return c.json({ error: "Not found" }, 404);
  if (invoice.amount_paid > 0) return c.json({ error: "This invoice has payments — it can't be cancelled" }, 409);
  await db.update(schema.invoices).set({ status: "cancelled", updated_at: new Date().toISOString() }).where(eq(schema.invoices.id, invoice.id));
  return c.json({ ok: true });
});
