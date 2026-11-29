import { and, eq } from "drizzle-orm";
import { createDb, schema, type Env } from "@serviceos/platform";

/**
 * Bills a completed customer-routine visit onto the customer's billing-cycle
 * invoice, using the same ledger (service_completions) and invoice-id
 * convention as completed bookings (lib/billing-on-completion.ts). That way
 * routine visits and jobs land on one invoice per cycle, and the existing
 * cron sends the customer the same "service completed" WhatsApp message.
 *
 * The ledger key is "routine:<routine_id>:<service_date>", so one visit per
 * routine per day is charged at most once, even if the completion is re-saved.
 */
export function routineChargeKey(routineId: string, serviceDate: string): string {
  return `routine:${routineId}:${serviceDate}`;
}

function cyclePeriod(cycle: string, serviceDate: string, perServiceKey: string): string {
  if (cycle === "per_service") return perServiceKey;
  if (cycle === "weekly") {
    const d = new Date(serviceDate + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // Monday of that week
    return d.toISOString().slice(0, 10);
  }
  return serviceDate.slice(0, 7); // monthly
}

export async function chargeRoutineVisit(
  env: Env,
  tenantId: string,
  routine: { id: string; customer_id: string; title: string; price_per_visit: number | null },
  serviceDate: string
): Promise<{ chargeKey: string; invoiceId: string; amount: number } | null> {
  if (routine.price_per_visit == null || routine.price_per_visit <= 0) return null;
  const db = createDb(env.DB);
  const key = routineChargeKey(routine.id, serviceDate);

  const existing = await env.DB.prepare("SELECT invoice_id, amount FROM service_completions WHERE booking_id=? AND tenant_id=?").bind(key, tenantId).first<{ invoice_id: string; amount: number }>();
  if (existing) return { chargeKey: key, invoiceId: existing.invoice_id, amount: existing.amount };

  const [customer] = await db.select().from(schema.customers).where(and(eq(schema.customers.id, routine.customer_id), eq(schema.customers.tenant_id, tenantId))).limit(1);
  const [tenant] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, tenantId)).limit(1);
  if (!customer || !tenant) throw new Error("Missing billing details");

  const period = cyclePeriod(customer.billing_cycle, serviceDate, key);
  const invoiceId = `cycle:${tenantId}:${customer.id}:${customer.billing_cycle}:${period}`;
  // Never append to a sent/paid invoice; start a supplemental draft instead.
  const [cycleInvoice] = await db.select({ status: schema.invoices.status }).from(schema.invoices).where(eq(schema.invoices.id, invoiceId)).limit(1);
  const targetId = cycleInvoice && cycleInvoice.status !== "draft" ? `${invoiceId}:${key}` : invoiceId;
  const amount = routine.price_per_visit;
  const stamp = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO invoices (id,tenant_id,customer_id,invoice_number,kind,status,subtotal,vat_amount,total,currency) VALUES (?,?,?,?,'standard','draft',0,0,0,?)").bind(targetId, tenantId, customer.id, `CYCLE-${period}-${crypto.randomUUID().slice(0, 8)}`, tenant.currency),
    env.DB.prepare("INSERT OR IGNORE INTO invoice_line_items (id,tenant_id,invoice_id,kind,description,quantity,unit_price,total) VALUES (?,?,?,'labor',?,1,?,?)").bind(`visit:${key}`, tenantId, targetId, `${routine.title} · ${serviceDate}`, amount, amount),
    env.DB.prepare("INSERT OR IGNORE INTO service_completions (booking_id,tenant_id,customer_id,invoice_id,service_date,amount) VALUES (?,?,?,?,?,?)").bind(key, tenantId, customer.id, targetId, serviceDate, amount),
    recomputeTotals(env, targetId, tenant.vat_rate, stamp),
  ]);
  return { chargeKey: key, invoiceId: targetId, amount };
}

/**
 * Reverses a routine visit charge when staff undo a completion — only while
 * the invoice is still a draft. Once it has been sent or paid the charge is
 * part of the customer's statement and must be adjusted by the owner instead.
 */
export async function reverseRoutineCharge(env: Env, tenantId: string, chargeKey: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const ledger = await env.DB.prepare("SELECT invoice_id FROM service_completions WHERE booking_id=? AND tenant_id=?").bind(chargeKey, tenantId).first<{ invoice_id: string }>();
  if (!ledger) return { ok: true };
  const invoice = await env.DB.prepare("SELECT status FROM invoices WHERE id=? AND tenant_id=?").bind(ledger.invoice_id, tenantId).first<{ status: string }>();
  if (invoice && invoice.status !== "draft") return { ok: false, reason: "This visit is already on an invoice that was sent to the customer. Ask the owner to adjust it." };
  const tenant = await env.DB.prepare("SELECT vat_rate FROM tenants WHERE id=?").bind(tenantId).first<{ vat_rate: number }>();
  const stamp = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM invoice_line_items WHERE id=? AND tenant_id=?").bind(`visit:${chargeKey}`, tenantId),
    env.DB.prepare("DELETE FROM service_completions WHERE booking_id=? AND tenant_id=?").bind(chargeKey, tenantId),
    recomputeTotals(env, ledger.invoice_id, tenant?.vat_rate ?? 0.05, stamp),
    // Drop the cycle draft entirely if that was its only line.
    env.DB.prepare("DELETE FROM invoices WHERE id=? AND tenant_id=? AND status='draft' AND NOT EXISTS (SELECT 1 FROM invoice_line_items WHERE invoice_id=?)").bind(ledger.invoice_id, tenantId, ledger.invoice_id),
  ]);
  return { ok: true };
}

function recomputeTotals(env: Env, invoiceId: string, vatRate: number, stamp: string) {
  return env.DB.prepare(
    "UPDATE invoices SET subtotal=(SELECT COALESCE(SUM(total),0) FROM invoice_line_items WHERE invoice_id=?), vat_amount=ROUND((SELECT COALESCE(SUM(total),0) FROM invoice_line_items WHERE invoice_id=?)*?,2), total=ROUND((SELECT COALESCE(SUM(total),0) FROM invoice_line_items WHERE invoice_id=?)*(1+?),2), updated_at=? WHERE id=?"
  ).bind(invoiceId, invoiceId, vatRate, invoiceId, vatRate, stamp, invoiceId);
}
