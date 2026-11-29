import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type AccountingSummary, type Expense, type Transaction, type VatReport } from "../api";
import { btn, btnPrimary, card, colors, input, label, Modal, money, pageTitle, StatCard, table, Tabs, td, th } from "../ui";

type Tab = "overview" | "expenses" | "cashbook" | "vat";
export const EXPENSE_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: "materials", label: "Materials & supplies" },
  { value: "payroll", label: "Salaries & wages" },
  { value: "rent", label: "Rent" },
  { value: "fuel", label: "Fuel" },
  { value: "transport", label: "Transport & vehicles" },
  { value: "utilities", label: "Utilities & phone" },
  { value: "marketing", label: "Marketing" },
  { value: "equipment", label: "Equipment" },
  { value: "vendor_bill", label: "Vendor bills" },
  { value: "other", label: "Other" },
];
const catLabel = (v: string) => EXPENSE_CATEGORIES.find((c) => c.value === v)?.label ?? v;

const iso = (d: Date) => d.toISOString().slice(0, 10);
function preset(p: string): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  if (p === "last_month") return { from: iso(new Date(Date.UTC(y, m - 1, 1))), to: iso(new Date(Date.UTC(y, m, 0))) };
  if (p === "quarter") { const q = Math.floor(m / 3) * 3; return { from: iso(new Date(Date.UTC(y, q, 1))), to: iso(now) }; }
  if (p === "year") return { from: `${y}-01-01`, to: iso(now) };
  return { from: iso(new Date(Date.UTC(y, m, 1))), to: iso(now) };
}

/**
 * Accounting for the business, fed automatically by the rest of the app:
 * invoices (jobs, routine visits, manual) are revenue, customer payments are
 * cash in, and expenses — including payroll runs and paid vendor bills —
 * are costs. Profit & loss, cashbook and the VAT return come from that.
 */
export function AccountingPage() {
  const [tab, setTab] = useState<Tab>("overview");
  const [range, setRange] = useState(preset("month"));
  const [presetKey, setPresetKey] = useState("month");

  return (
    <div>
      <h1 style={pageTitle}>Accounting</h1>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: "1rem" }}>
        <Tabs<Tab> value={tab} onChange={setTab} options={[{ value: "overview", label: "Profit & loss" }, { value: "expenses", label: "Expenses" }, { value: "cashbook", label: "Cashbook" }, { value: "vat", label: "VAT" }]} />
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <select aria-label="Period" value={presetKey} onChange={(e) => { setPresetKey(e.target.value); if (e.target.value !== "custom") setRange(preset(e.target.value)); }} style={input}>
            <option value="month">This month</option><option value="last_month">Last month</option><option value="quarter">This quarter</option><option value="year">This year</option><option value="custom">Custom</option>
          </select>
          <input aria-label="From" type="date" value={range.from} onChange={(e) => { setPresetKey("custom"); setRange({ ...range, from: e.target.value }); }} style={input} />
          <input aria-label="To" type="date" value={range.to} onChange={(e) => { setPresetKey("custom"); setRange({ ...range, to: e.target.value }); }} style={input} />
        </div>
      </div>
      {tab === "overview" && <Overview range={range} />}
      {tab === "expenses" && <Expenses range={range} />}
      {tab === "cashbook" && <Cashbook range={range} />}
      {tab === "vat" && <Vat range={range} />}
    </div>
  );
}

function Overview({ range }: { range: { from: string; to: string } }) {
  const [s, setS] = useState<AccountingSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setS(null); api.accountingSummary(range).then(setS).catch((e) => setError(String(e))); }, [range.from, range.to]);
  if (error) return <p style={{ color: colors.danger }}>{error}</p>;
  if (!s) return <p role="status">Loading…</p>;
  const max = Math.max(1, ...s.monthly.flatMap((m) => [m.revenue, m.expenses]));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "1.25rem" }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 10 }}>
        <StatCard label="Revenue (excl. VAT)" value={money(s.revenue)} sub={`${s.invoiceCount} invoices issued`} />
        <StatCard label="Expenses (excl. VAT)" value={money(s.expenses)} />
        <StatCard label="Net profit" value={money(s.netProfit)} tone={s.netProfit >= 0 ? colors.good : colors.danger} sub={s.revenue ? `${Math.round((s.netProfit / s.revenue) * 100)}% margin` : undefined} />
        <StatCard label="Cash collected" value={money(s.collected)} sub={`${s.paymentCount} payments`} />
        <StatCard label="Net cash flow" value={money(s.netCashFlow)} tone={s.netCashFlow >= 0 ? colors.good : colors.danger} sub="Collected − spent" />
        <StatCard label="VAT payable" value={money(s.vatPayable)} sub={`Output ${s.outputVat.toFixed(2)} − input ${s.inputVat.toFixed(2)}`} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 10 }}>
        <Link to="/invoices" style={{ textDecoration: "none" }}><StatCard label="Customers owe you" value={money(s.receivables.amount)} tone={s.receivables.amount > 0 ? colors.danger : undefined} sub={`${s.receivables.count} unpaid invoices →`} /></Link>
        <Link to="/invoices" style={{ textDecoration: "none" }}><StatCard label="Not yet invoiced" value={money(s.unbilled.amount)} sub={`${s.unbilled.count} draft invoices →`} /></Link>
        <Link to="/vendor-bills" style={{ textDecoration: "none" }}><StatCard label="You owe vendors" value={money(s.payables.amount)} sub={`${s.payables.count} unpaid bills →`} /></Link>
      </div>

      <section style={card}>
        <h2 style={{ fontSize: "1.05rem", marginTop: 0 }}>Last 12 months</h2>
        <div style={{ display: "flex", gap: 14, fontSize: "0.8rem", marginBottom: 8 }}>
          <span><i style={{ display: "inline-block", width: 10, height: 10, background: colors.accent, borderRadius: 2 }} /> Revenue</span>
          <span><i style={{ display: "inline-block", width: 10, height: 10, background: "#f59e0b", borderRadius: 2 }} /> Expenses</span>
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 170, overflowX: "auto" }}>
          {s.monthly.map((m) => (
            <div key={m.month} title={`${m.month}: revenue ${m.revenue}, expenses ${m.expenses}, profit ${m.profit}`} style={{ flex: "1 0 28px", display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 140 }}>
                <div style={{ width: 10, height: `${(m.revenue / max) * 140}px`, background: colors.accent, borderRadius: "3px 3px 0 0" }} />
                <div style={{ width: 10, height: `${(m.expenses / max) * 140}px`, background: "#f59e0b", borderRadius: "3px 3px 0 0" }} />
              </div>
              <span style={{ fontSize: "0.65rem", color: colors.inkMuted }}>{new Date(m.month + "-15").toLocaleDateString([], { month: "short" })}</span>
            </div>
          ))}
        </div>
      </section>

      <section style={card}>
        <h2 style={{ fontSize: "1.05rem", marginTop: 0 }}>Profit & loss · {s.from} to {s.to}</h2>
        <table style={table}>
          <tbody>
            <tr><td style={{ ...td, fontWeight: 700 }}>Revenue</td><td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{money(s.revenue)}</td></tr>
            {s.expensesByCategory.map((e) => (
              <tr key={e.category}><td style={td}>&nbsp;&nbsp;{catLabel(e.category)}</td><td style={{ ...td, textAlign: "right" }}>− {money(e.amount - e.vat)}</td></tr>
            ))}
            <tr><td style={{ ...td, fontWeight: 700 }}>Total expenses</td><td style={{ ...td, textAlign: "right", fontWeight: 700 }}>− {money(s.expenses)}</td></tr>
            <tr><td style={{ ...td, fontWeight: 800 }}>Net profit</td><td style={{ ...td, textAlign: "right", fontWeight: 800, color: s.netProfit >= 0 ? colors.good : colors.danger }}>{money(s.netProfit)}</td></tr>
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Expenses({ range }: { range: { from: string; to: string } }) {
  const [rows, setRows] = useState<Expense[]>([]);
  const [category, setCategory] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.expenses({ ...range, category: category || undefined }).then((r) => setRows(r.expenses)).catch((e) => setError(String(e)));
  useEffect(() => { void load(); }, [range.from, range.to, category]);
  const total = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} style={input}>
          <option value="">All categories</option>
          {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <strong>{money(total)}</strong>
          <button style={btnPrimary} onClick={() => setAdding(true)}>+ Add expense</button>
        </div>
      </div>
      {error && <p style={{ color: colors.danger }}>{error}</p>}
      <table style={table}>
        <thead><tr><th style={th}>Date</th><th style={th}>Category</th><th style={th}>Description</th><th style={th}>Paid to</th><th style={th}>Amount</th><th style={th}>VAT</th><th style={th}></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td style={td}>{r.expense_date}</td>
              <td style={td}>{catLabel(r.category)}</td>
              <td style={td}>{r.description}{r.payroll_run_id && <Link to="/payroll" style={{ marginLeft: 6, fontSize: "0.75rem" }}>payroll</Link>}</td>
              <td style={td}>{r.vendor ?? r.staff_name ?? "—"}</td>
              <td style={td}>{money(r.amount)}</td>
              <td style={td}>{r.vat_amount ? r.vat_amount.toFixed(2) : "—"}</td>
              <td style={td}>{!r.payroll_run_id && !r.vendor_bill_id && <button aria-label="Delete expense" style={{ ...btn, padding: "0.25rem 0.5rem" }} onClick={async () => { if (confirm("Delete this expense?")) { await api.deleteExpense(r.id); load(); } }}>✕</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p style={{ color: colors.inkMuted }}>No expenses in this period.</p>}
      {adding && <ExpenseForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </div>
  );
}

function ExpenseForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ category: "materials", amount: "", vat_amount: "", expense_date: iso(new Date()), description: "", vendor: "", payment_method: "cash" });
  const [includesVat, setIncludesVat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = Number(form.amount) || 0;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const vat = includesVat ? (form.vat_amount ? Number(form.vat_amount) : Math.round((amount - amount / 1.05) * 100) / 100) : 0;
      await api.createExpense({ category: form.category, amount, vat_amount: vat, expense_date: form.expense_date, description: form.description || undefined, vendor: form.vendor || undefined, payment_method: form.payment_method });
      onSaved();
    } catch (err) { setError(String(err)); }
  }
  return (
    <Modal title="Add expense" onClose={onClose}>
      <form onSubmit={save} style={{ display: "grid", gap: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <label style={label}>Category
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} style={input}>
              {EXPENSE_CATEGORIES.filter((c) => c.value !== "vendor_bill").map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
          <label style={label}>Date<input required type="date" value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} style={input} /></label>
          <label style={label}>Amount paid (total)<input required type="number" min={0.01} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} style={input} /></label>
          <label style={label}>Paid by
            <select value={form.payment_method} onChange={(e) => setForm({ ...form, payment_method: e.target.value })} style={input}>
              <option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option>
            </select>
          </label>
        </div>
        <label style={label}>Description<input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} style={input} placeholder="e.g. Cleaning chemicals" /></label>
        <label style={label}>Paid to (vendor)<input value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} style={input} /></label>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: "0.85rem" }}><input type="checkbox" checked={includesVat} onChange={(e) => setIncludesVat(e.target.checked)} /> Includes VAT I can reclaim (tax invoice)</label>
        {includesVat && <label style={label}>VAT amount (blank = 5% included: {(amount - amount / 1.05).toFixed(2)})<input type="number" min={0} step="0.01" value={form.vat_amount} onChange={(e) => setForm({ ...form, vat_amount: e.target.value })} style={input} /></label>}
        {error && <p style={{ color: colors.danger, margin: 0 }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={btn} onClick={onClose}>Cancel</button>
          <button type="submit" style={btnPrimary}>Save expense</button>
        </div>
      </form>
    </Modal>
  );
}

function Cashbook({ range }: { range: { from: string; to: string } }) {
  const [rows, setRows] = useState<Transaction[]>([]);
  useEffect(() => { api.transactions(range).then((r) => setRows(r.transactions)).catch(() => {}); }, [range.from, range.to]);
  const cashIn = rows.filter((r) => r.direction === "in").reduce((s, r) => s + r.amount, 0);
  const cashOut = rows.filter((r) => r.direction === "out").reduce((s, r) => s + r.amount, 0);
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 10, marginBottom: 12 }}>
        <StatCard label="Money in" value={money(cashIn)} tone={colors.good} />
        <StatCard label="Money out" value={money(cashOut)} tone={colors.danger} />
        <StatCard label="Net" value={money(cashIn - cashOut)} />
      </div>
      <table style={table}>
        <thead><tr><th style={th}>Date</th><th style={th}>Details</th><th style={th}>Party</th><th style={th}>Method</th><th style={th}>In</th><th style={th}>Out</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.direction + r.id}>
              <td style={td}>{r.date}</td>
              <td style={td}>{r.direction === "in" ? r.description : `${catLabel(r.category)}${r.description ? ` · ${r.description}` : ""}`}</td>
              <td style={td}>{r.customer_id ? <Link to={`/customers/${r.customer_id}`}>{r.party}</Link> : r.party ?? "—"}</td>
              <td style={td}>{r.method?.replace("_", " ") ?? "—"}</td>
              <td style={{ ...td, color: colors.good }}>{r.direction === "in" ? r.amount.toFixed(2) : ""}</td>
              <td style={{ ...td, color: colors.danger }}>{r.direction === "out" ? r.amount.toFixed(2) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p style={{ color: colors.inkMuted }}>No money in or out in this period.</p>}
    </div>
  );
}

function Vat({ range }: { range: { from: string; to: string } }) {
  const [v, setV] = useState<VatReport | null>(null);
  useEffect(() => { setV(null); api.vatReport(range).then(setV).catch(() => {}); }, [range.from, range.to]);
  if (!v) return <p role="status">Loading…</p>;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "1.25rem" }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 10 }}>
        <StatCard label="Taxable sales" value={money(v.taxableSales)} />
        <StatCard label="Output VAT (on sales)" value={money(v.outputVat)} />
        <StatCard label="Input VAT (reclaimable)" value={money(v.inputVat)} />
        <StatCard label={v.vatPayable >= 0 ? "VAT to pay" : "VAT refund"} value={money(Math.abs(v.vatPayable))} tone={v.vatPayable >= 0 ? colors.danger : colors.good} />
      </div>
      <p style={{ color: colors.inkMuted, fontSize: "0.82rem", margin: 0 }}>Figures for your VAT return. Sales use the invoice date; only expenses marked with reclaimable VAT count as input VAT. Check with your accountant before filing.</p>
      <section style={card}>
        <h2 style={{ fontSize: "1.05rem", marginTop: 0 }}>Sales ({v.sales.length})</h2>
        <table style={table}>
          <thead><tr><th style={th}>Date</th><th style={th}>Invoice</th><th style={th}>Customer</th><th style={th}>Net</th><th style={th}>VAT</th></tr></thead>
          <tbody>{v.sales.map((r) => <tr key={r.invoice_number}><td style={td}>{r.date}</td><td style={td}>{r.invoice_number}</td><td style={td}>{r.customer}</td><td style={td}>{r.subtotal.toFixed(2)}</td><td style={td}>{r.vat_amount.toFixed(2)}</td></tr>)}</tbody>
        </table>
      </section>
      <section style={card}>
        <h2 style={{ fontSize: "1.05rem", marginTop: 0 }}>Purchases with VAT ({v.purchases.length})</h2>
        <table style={table}>
          <thead><tr><th style={th}>Date</th><th style={th}>Vendor</th><th style={th}>Description</th><th style={th}>Total</th><th style={th}>VAT</th></tr></thead>
          <tbody>{v.purchases.map((r) => <tr key={r.id}><td style={td}>{r.date}</td><td style={td}>{r.vendor}</td><td style={td}>{r.description}</td><td style={td}>{r.amount.toFixed(2)}</td><td style={td}>{r.vat_amount.toFixed(2)}</td></tr>)}</tbody>
        </table>
      </section>
    </div>
  );
}
