import { Hono } from "hono";
import { z } from "zod";
import { createDb } from "@serviceos/platform";
import type { AppContext } from "@serviceos/platform";
import { DATE_RE, tenantToday } from "../lib/workforce";

/**
 * Accounting for a service company, built from the records the rest of the
 * app already produces — no double entry by hand:
 *  - Revenue / output VAT: issued invoices (jobs, routine visits, manual).
 *  - Cash in: customer payments (manual, payment links, gateways).
 *  - Expenses / input VAT: the expense ledger, which payroll runs and paid
 *    vendor bills post into automatically.
 * P&L is accrual (invoice date); the cashbook is cash basis (payment date).
 */
export const accountingRoute = new Hono<AppContext>();

export const EXPENSE_CATEGORIES = ["materials", "payroll", "rent", "fuel", "transport", "utilities", "marketing", "equipment", "vendor_bill", "other"] as const;

/** Expense rows from before migration 0014 only have `kind`. */
const CATEGORY_SQL = "COALESCE(e.category, CASE e.kind WHEN 'wages' THEN 'payroll' ELSE e.kind END)";
const EXPENSE_DATE_SQL = "COALESCE(e.expense_date, substr(e.created_at,1,10))";
const INVOICE_DATE_SQL = "substr(COALESCE(i.sent_at, i.created_at),1,10)";
const ISSUED_SQL = "i.status NOT IN ('draft','cancelled')";

/** The expenses table's `kind` column has a CHECK constraint (materials|wages|other). */
export function kindForCategory(category: string): "materials" | "wages" | "other" {
  return category === "materials" ? "materials" : category === "payroll" ? "wages" : "other";
}

async function resolveRange(DB: D1Database, tenantId: string, from?: string, to?: string): Promise<{ from: string; to: string }> {
  if (from && DATE_RE.test(from) && to && DATE_RE.test(to)) return { from, to };
  const { date } = await tenantToday(createDb(DB), tenantId);
  return { from: date.slice(0, 8) + "01", to: date };
}

const round = (n: number | null | undefined) => Math.round((n ?? 0) * 100) / 100;

accountingRoute.get("/summary", async (c) => {
  const tenantId = c.get("tenantId");
  const { from, to } = await resolveRange(c.env.DB, c.get("tenantId"), c.req.query("from"), c.req.query("to"));
  const DB = c.env.DB;

  const invoiced = await DB.prepare(`SELECT COALESCE(SUM(i.subtotal),0) revenue, COALESCE(SUM(i.vat_amount),0) vat, COALESCE(SUM(i.total),0) total, COUNT(*) n FROM invoices i WHERE i.tenant_id=? AND ${ISSUED_SQL} AND ${INVOICE_DATE_SQL} BETWEEN ? AND ?`)
    .bind(tenantId, from, to).first<{ revenue: number; vat: number; total: number; n: number }>();
  const collected = await DB.prepare("SELECT COALESCE(SUM(amount),0) amount, COUNT(*) n FROM payments WHERE tenant_id=? AND status='success' AND substr(paid_at,1,10) BETWEEN ? AND ?")
    .bind(tenantId, from, to).first<{ amount: number; n: number }>();
  const byCategory = await DB.prepare(`SELECT ${CATEGORY_SQL} category, COALESCE(SUM(e.amount),0) amount, COALESCE(SUM(e.vat_amount),0) vat FROM expenses e WHERE e.tenant_id=? AND ${EXPENSE_DATE_SQL} BETWEEN ? AND ? GROUP BY 1 ORDER BY 2 DESC`)
    .bind(tenantId, from, to).all<{ category: string; amount: number; vat: number }>();
  const receivables = await DB.prepare("SELECT COALESCE(SUM(total-amount_paid),0) amount, COUNT(*) n FROM invoices WHERE tenant_id=? AND status IN ('sent','partial','overdue') AND total>amount_paid")
    .bind(tenantId).first<{ amount: number; n: number }>();
  const unbilled = await DB.prepare("SELECT COALESCE(SUM(total),0) amount, COUNT(*) n FROM invoices WHERE tenant_id=? AND status='draft'")
    .bind(tenantId).first<{ amount: number; n: number }>();
  const payables = await DB.prepare("SELECT COALESCE(SUM(amount),0) amount, COUNT(*) n FROM vendor_bills WHERE tenant_id=? AND status='unpaid'")
    .bind(tenantId).first<{ amount: number; n: number }>();

  const expensesGross = byCategory.results.reduce((s, r) => s + r.amount, 0);
  const inputVat = byCategory.results.reduce((s, r) => s + r.vat, 0);
  const expensesNet = expensesGross - inputVat;
  const revenue = invoiced?.revenue ?? 0;

  // 12-month trend ending at `to`.
  const end = new Date(to.slice(0, 7) + "-01T12:00:00Z");
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(end);
    d.setUTCMonth(d.getUTCMonth() - i);
    months.push(d.toISOString().slice(0, 7));
  }
  const firstDay = months[0] + "-01";
  const lastDay = to;
  const revByMonth = await DB.prepare(`SELECT substr(${INVOICE_DATE_SQL},1,7) m, SUM(i.subtotal) v FROM invoices i WHERE i.tenant_id=? AND ${ISSUED_SQL} AND ${INVOICE_DATE_SQL} BETWEEN ? AND ? GROUP BY 1`).bind(tenantId, firstDay, lastDay).all<{ m: string; v: number }>();
  const expByMonth = await DB.prepare(`SELECT substr(${EXPENSE_DATE_SQL},1,7) m, SUM(e.amount - e.vat_amount) v FROM expenses e WHERE e.tenant_id=? AND ${EXPENSE_DATE_SQL} BETWEEN ? AND ? GROUP BY 1`).bind(tenantId, firstDay, lastDay).all<{ m: string; v: number }>();
  const cashByMonth = await DB.prepare("SELECT substr(paid_at,1,7) m, SUM(amount) v FROM payments WHERE tenant_id=? AND status='success' AND substr(paid_at,1,10) BETWEEN ? AND ? GROUP BY 1").bind(tenantId, firstDay, lastDay).all<{ m: string; v: number }>();
  const lookup = (rows: Array<{ m: string; v: number }>) => new Map(rows.map((r) => [r.m, r.v]));
  const rev = lookup(revByMonth.results), exp = lookup(expByMonth.results), cash = lookup(cashByMonth.results);

  return c.json({
    from,
    to,
    revenue: round(revenue),
    outputVat: round(invoiced?.vat),
    invoicedTotal: round(invoiced?.total),
    invoiceCount: invoiced?.n ?? 0,
    collected: round(collected?.amount),
    paymentCount: collected?.n ?? 0,
    expenses: round(expensesNet),
    expensesGross: round(expensesGross),
    inputVat: round(inputVat),
    netProfit: round(revenue - expensesNet),
    vatPayable: round((invoiced?.vat ?? 0) - inputVat),
    netCashFlow: round((collected?.amount ?? 0) - expensesGross),
    expensesByCategory: byCategory.results.map((r) => ({ category: r.category, amount: round(r.amount), vat: round(r.vat) })),
    receivables: { amount: round(receivables?.amount), count: receivables?.n ?? 0 },
    unbilled: { amount: round(unbilled?.amount), count: unbilled?.n ?? 0 },
    payables: { amount: round(payables?.amount), count: payables?.n ?? 0 },
    monthly: months.map((m) => ({ month: m, revenue: round(rev.get(m)), expenses: round(exp.get(m)), collected: round(cash.get(m)), profit: round((rev.get(m) ?? 0) - (exp.get(m) ?? 0)) })),
  });
});

/** Cashbook: every payment in and expense out in the range, newest first. */
accountingRoute.get("/transactions", async (c) => {
  const tenantId = c.get("tenantId");
  const { from, to } = await resolveRange(c.env.DB, c.get("tenantId"), c.req.query("from"), c.req.query("to"));
  const rows = await c.env.DB.prepare(
    `SELECT * FROM (
       SELECT 'in' direction, p.id, substr(p.paid_at,1,10) date, p.paid_at at, p.amount, p.method, 'customer_payment' category,
              'Payment · ' || i.invoice_number description, cu.name party, i.id invoice_id, cu.id customer_id
       FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN customers cu ON cu.id=i.customer_id
       WHERE p.tenant_id=? AND p.status='success' AND substr(p.paid_at,1,10) BETWEEN ? AND ?
       UNION ALL
       SELECT 'out', e.id, ${EXPENSE_DATE_SQL}, e.created_at, e.amount, e.payment_method, ${CATEGORY_SQL},
              COALESCE(e.description, ''), COALESCE(e.vendor, s.name), NULL, NULL
       FROM expenses e LEFT JOIN staff s ON s.id=e.staff_id
       WHERE e.tenant_id=? AND ${EXPENSE_DATE_SQL} BETWEEN ? AND ?
     ) ORDER BY date DESC, at DESC LIMIT 1000`
  ).bind(tenantId, from, to, tenantId, from, to).all();
  return c.json({ from, to, transactions: rows.results });
});

/** VAT return figures for a period: output VAT on issued invoices vs reclaimable input VAT on expenses. */
accountingRoute.get("/vat", async (c) => {
  const tenantId = c.get("tenantId");
  const { from, to } = await resolveRange(c.env.DB, c.get("tenantId"), c.req.query("from"), c.req.query("to"));
  const out = await c.env.DB.prepare(`SELECT i.invoice_number, i.subtotal, i.vat_amount, i.total, ${INVOICE_DATE_SQL} date, cu.name customer FROM invoices i LEFT JOIN customers cu ON cu.id=i.customer_id WHERE i.tenant_id=? AND ${ISSUED_SQL} AND ${INVOICE_DATE_SQL} BETWEEN ? AND ? ORDER BY date`)
    .bind(tenantId, from, to).all<{ subtotal: number; vat_amount: number }>();
  const inp = await c.env.DB.prepare(`SELECT e.id, ${EXPENSE_DATE_SQL} date, e.description, COALESCE(e.vendor,'') vendor, e.amount, e.vat_amount FROM expenses e WHERE e.tenant_id=? AND e.vat_amount>0 AND ${EXPENSE_DATE_SQL} BETWEEN ? AND ? ORDER BY date`)
    .bind(tenantId, from, to).all<{ vat_amount: number }>();
  const outputVat = out.results.reduce((s, r) => s + r.vat_amount, 0);
  const inputVat = inp.results.reduce((s, r) => s + r.vat_amount, 0);
  return c.json({ from, to, sales: out.results, purchases: inp.results, taxableSales: round(out.results.reduce((s, r) => s + r.subtotal, 0)), outputVat: round(outputVat), inputVat: round(inputVat), vatPayable: round(outputVat - inputVat) });
});

// --- Expense ledger ----------------------------------------------------------

accountingRoute.get("/expenses", async (c) => {
  const tenantId = c.get("tenantId");
  const { from, to } = await resolveRange(c.env.DB, c.get("tenantId"), c.req.query("from"), c.req.query("to"));
  const category = c.req.query("category");
  const rows = await c.env.DB.prepare(
    `SELECT e.id, ${CATEGORY_SQL} category, ${EXPENSE_DATE_SQL} expense_date, e.description, e.vendor, e.amount, e.vat_amount, e.payment_method,
            e.booking_id, e.staff_id, s.name staff_name, e.payroll_run_id, e.vendor_bill_id, e.created_at
     FROM expenses e LEFT JOIN staff s ON s.id=e.staff_id
     WHERE e.tenant_id=? AND ${EXPENSE_DATE_SQL} BETWEEN ? AND ? ${category ? `AND ${CATEGORY_SQL}=?` : ""}
     ORDER BY expense_date DESC, e.created_at DESC LIMIT 1000`
  ).bind(...(category ? [tenantId, from, to, category] : [tenantId, from, to])).all();
  return c.json({ from, to, expenses: rows.results });
});

const expenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.number().positive().max(10_000_000),
  vat_amount: z.number().min(0).default(0),
  expense_date: z.string().regex(DATE_RE),
  description: z.string().max(500).optional(),
  vendor: z.string().max(200).optional(),
  payment_method: z.enum(["cash", "card", "bank_transfer"]).optional(),
  booking_id: z.string().optional(),
  staff_id: z.string().optional(),
});

accountingRoute.post("/expenses", async (c) => {
  const parsed = expenseSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const d = parsed.data;
  if (d.vat_amount > d.amount) return c.json({ error: "VAT can't exceed the amount" }, 400);
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO expenses (id,tenant_id,booking_id,kind,category,description,amount,vat_amount,expense_date,payment_method,vendor,staff_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
  ).bind(id, c.get("tenantId"), d.booking_id ?? null, kindForCategory(d.category), d.category, d.description ?? null, d.amount, d.vat_amount, d.expense_date, d.payment_method ?? null, d.vendor ?? null, d.staff_id ?? null).run();
  return c.json({ id }, 201);
});

accountingRoute.delete("/expenses/:id", async (c) => {
  const row = await c.env.DB.prepare("SELECT payroll_run_id, vendor_bill_id FROM expenses WHERE id=? AND tenant_id=?").bind(c.req.param("id"), c.get("tenantId")).first<{ payroll_run_id: string | null; vendor_bill_id: string | null }>();
  if (!row) return c.json({ error: "Not found" }, 404);
  if (row.payroll_run_id || row.vendor_bill_id) return c.json({ error: "This expense was posted by payroll or a vendor bill — change it there instead." }, 409);
  await c.env.DB.prepare("DELETE FROM expenses WHERE id=? AND tenant_id=?").bind(c.req.param("id"), c.get("tenantId")).run();
  return c.json({ ok: true });
});
