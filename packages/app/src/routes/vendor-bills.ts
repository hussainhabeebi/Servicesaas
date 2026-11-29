import { Hono } from "hono";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { createDb, schema } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";

/** Accounts payable — vendor bills, separate from the per-job `expenses` table (spec: "Accounting: invoices, expenses, vendor bills"). */
export const vendorBillsRoute = new Hono<AppContext>();

const billSchema = z.object({
  vendor_name: z.string().min(1),
  description: z.string().optional(),
  amount: z.number().positive(),
  due_date: z.string().optional(),
});

vendorBillsRoute.get("/", async (c) => {
  const db = createDb(c.env.DB);
  const { status } = c.req.query();
  const conditions = [eq(schema.vendorBills.tenant_id, c.get("tenantId"))];
  if (status) conditions.push(eq(schema.vendorBills.status, status));
  const rows = await db.select().from(schema.vendorBills).where(and(...conditions));
  return c.json({ vendorBills: rows });
});

vendorBillsRoute.post("/", async (c) => {
  const parsed = billSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const db = createDb(c.env.DB);
  const id = crypto.randomUUID();
  await db.insert(schema.vendorBills).values({ id, tenant_id: c.get("tenantId"), ...parsed.data });
  return c.json({ id }, 201);
});

/** Paying a bill also posts it to the expense ledger (accounting), once. */
vendorBillsRoute.patch("/:id/pay", async (c) => {
  const db = createDb(c.env.DB);
  const tenantId = c.get("tenantId");
  const [bill] = await db.select().from(schema.vendorBills).where(and(eq(schema.vendorBills.id, c.req.param("id")), eq(schema.vendorBills.tenant_id, tenantId))).limit(1);
  if (!bill) return c.json({ error: "Not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as { payment_method?: string; vat_amount?: number };
  const method = ["cash", "card", "bank_transfer"].includes(body.payment_method ?? "") ? body.payment_method! : null;
  const vat = typeof body.vat_amount === "number" && body.vat_amount >= 0 && body.vat_amount <= bill.amount ? body.vat_amount : 0;
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE vendor_bills SET status='paid', paid_at=COALESCE(paid_at, ?) WHERE id=? AND tenant_id=?").bind(now, bill.id, tenantId),
    c.env.DB.prepare(
      "INSERT INTO expenses (id,tenant_id,kind,category,description,amount,vat_amount,expense_date,payment_method,vendor,vendor_bill_id) SELECT ?,?,'other','vendor_bill',?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM expenses WHERE vendor_bill_id=? AND tenant_id=?)"
    ).bind(crypto.randomUUID(), tenantId, bill.description ?? `Bill from ${bill.vendor_name}`, bill.amount, vat, now.slice(0, 10), method, bill.vendor_name, bill.id, bill.id, tenantId),
  ]);
  return c.json({ ok: true });
});
