import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type Customer, type Invoice, type InvoiceLine, type Payment, type Service } from "../api";
import { Badge, btn, btnPrimary, colors, input, label, Modal, money, pageTitle, StatCard, STATUS_COLORS, table, Tabs, td, th } from "../ui";

type Filter = "all" | "draft" | "unpaid" | "paid" | "cancelled";
const isUnpaid = (i: Invoice) => ["sent", "partial", "overdue"].includes(i.status);

/**
 * Quotes & invoices: everything billed to customers — cycle invoices that
 * build up automatically from completed jobs and routine visits, deposits,
 * and invoices created here. Open one to edit (while draft), send it over
 * WhatsApp, record payments, or cancel it.
 */
export function InvoicesPage() {
  const [params, setParams] = useSearchParams();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const load = () => api.invoices().then((r) => setInvoices(r.invoices)).catch((e) => setError(String(e)));
  useEffect(() => { void load(); }, []);

  const openId = params.get("open");
  const newFor = params.get("new");
  const close = () => { setParams({}); void load(); };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return invoices
      .filter((i) => filter === "all" || (filter === "unpaid" ? isUnpaid(i) : i.status === filter))
      .filter((i) => !q || i.invoice_number.toLowerCase().includes(q) || (i.customer_name ?? "").toLowerCase().includes(q) || (i.customer_phone ?? "").includes(q));
  }, [invoices, filter, query]);

  const outstanding = invoices.filter(isUnpaid).reduce((s, i) => s + (i.total - i.amount_paid), 0);
  const drafts = invoices.filter((i) => i.status === "draft").reduce((s, i) => s + i.total, 0);
  const thisMonth = new Date().toISOString().slice(0, 7);
  const paidThisMonth = invoices.filter((i) => i.created_at.startsWith(thisMonth)).reduce((s, i) => s + i.amount_paid, 0);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h1 style={{ ...pageTitle, marginBottom: 0 }}>Quotes &amp; Invoices</h1>
        <button style={btnPrimary} onClick={() => setParams({ new: "" })}>+ New invoice</button>
      </div>
      <p style={{ color: colors.inkMuted, fontSize: "0.9rem" }}>Completed jobs and routine visits add themselves to each customer's draft cycle invoice. Review, then send.</p>
      {error && <p style={{ color: colors.danger }}>{error}</p>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 10, marginBottom: "1rem" }}>
        <StatCard label="Outstanding" value={money(outstanding)} tone={outstanding > 0 ? colors.danger : undefined} sub={`${invoices.filter(isUnpaid).length} unpaid invoices`} />
        <StatCard label="Drafts to send" value={money(drafts)} sub={`${invoices.filter((i) => i.status === "draft").length} drafts`} />
        <StatCard label="Collected (this month's invoices)" value={money(paidThisMonth)} />
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: "1rem" }}>
        <input type="search" placeholder="Search number or customer…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...input, flex: 1, minWidth: 200 }} aria-label="Search invoices" />
        <Tabs<Filter> value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "draft", label: "Drafts" }, { value: "unpaid", label: "Unpaid" }, { value: "paid", label: "Paid" }, { value: "cancelled", label: "Cancelled" }]} />
      </div>

      <table style={table}>
        <thead>
          <tr><th style={th}>Number</th><th style={th}>Customer</th><th style={th}>Status</th><th style={th}>Total</th><th style={th}>Balance</th><th style={th}>Date</th></tr>
        </thead>
        <tbody>
          {visible.map((inv) => (
            <tr key={inv.id} onClick={() => setParams({ open: inv.id })} style={{ cursor: "pointer" }}>
              <td style={td}>
                <span style={{ color: colors.accent, fontWeight: 600 }}>{inv.invoice_number}</span>
                {inv.kind === "deposit" && <span style={{ marginLeft: 6 }}><Badge color="#d2ad3a">deposit</Badge></span>}
              </td>
              <td style={td}>{inv.customer_name ?? "—"}</td>
              <td style={td}><Badge color={STATUS_COLORS[inv.status] ?? "#6b7280"}>{inv.status}</Badge></td>
              <td style={td}>{money(inv.total, inv.currency)}</td>
              <td style={{ ...td, color: isUnpaid(inv) ? colors.danger : undefined }}>{inv.status === "cancelled" ? "—" : money(inv.total - inv.amount_paid, inv.currency)}</td>
              <td style={td}>{new Date(inv.created_at).toLocaleDateString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {visible.length === 0 && <p style={{ color: colors.inkMuted, marginTop: "1rem" }}>No invoices here.</p>}

      {openId && <InvoiceDetail id={openId} onClose={close} />}
      {newFor !== null && <InvoiceEditor customerId={newFor || undefined} onClose={close} onSaved={(id) => setParams({ open: id })} />}
    </div>
  );
}

function LinesEditor({ lines, setLines, services }: { lines: InvoiceLine[]; setLines: (l: InvoiceLine[]) => void; services: Service[] }) {
  const update = (i: number, patch: Partial<InvoiceLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div style={{ display: "grid", gap: 6 }}>
      {lines.map((l, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 70px 100px 90px 32px", gap: 6, alignItems: "center" }}>
          <input aria-label="Description" required placeholder="Description" value={l.description} onChange={(e) => update(i, { description: e.target.value })} style={input} />
          <input aria-label="Quantity" type="number" min={0.01} step="0.01" value={l.quantity} onChange={(e) => update(i, { quantity: Number(e.target.value) })} style={input} />
          <input aria-label="Unit price" type="number" min={0} step="0.01" value={l.unit_price} onChange={(e) => update(i, { unit_price: Number(e.target.value) })} style={input} />
          <select aria-label="Type" value={l.kind} onChange={(e) => update(i, { kind: e.target.value as InvoiceLine["kind"] })} style={{ ...input, padding: "0.5rem 0.3rem" }}>
            <option value="labor">Service</option><option value="materials">Materials</option><option value="addon">Add-on</option>
          </select>
          <button type="button" aria-label="Remove line" style={{ ...btn, padding: "0.4rem" }} onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1}>✕</button>
        </div>
      ))}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button type="button" style={btn} onClick={() => setLines([...lines, { kind: "labor", description: "", quantity: 1, unit_price: 0 }])}>+ Line</button>
        {services.length > 0 && (
          <select aria-label="Add a service" value="" onChange={(e) => { const s = services.find((x) => x.id === e.target.value); if (s) setLines([...lines.filter((l) => l.description), { kind: "labor", description: s.name, quantity: 1, unit_price: s.price }]); }} style={input}>
            <option value="">+ Add from services…</option>
            {services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.price}</option>)}
          </select>
        )}
      </div>
    </div>
  );
}

function InvoiceEditor({ customerId, onClose, onSaved }: { customerId?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [customer, setCustomer] = useState(customerId ?? "");
  const [lines, setLines] = useState<InvoiceLine[]>([{ kind: "labor", description: "", quantity: 1, unit_price: 0 }]);
  const [due, setDue] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.customers().then((r) => setCustomers(r.customers.sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {});
    api.services().then((r) => setServices(r.services.filter((s) => s.active))).catch(() => {});
  }, []);
  const subtotal = lines.reduce((s, l) => s + l.quantity * l.unit_price, 0);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api.createInvoice({ customer_id: customer, line_items: lines.filter((l) => l.description.trim()), due_date: due || undefined });
      onSaved(r.id);
    } catch (err) { setError(String(err)); }
  }

  return (
    <Modal title="New invoice" onClose={onClose} width={680}>
      <form onSubmit={save} style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
          <label style={label}>Customer
            <select required value={customer} onChange={(e) => setCustomer(e.target.value)} style={input}>
              <option value="">Select customer…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}
            </select>
          </label>
          <label style={label}>Due date<input type="date" value={due} onChange={(e) => setDue(e.target.value)} style={input} /></label>
        </div>
        <LinesEditor lines={lines} setLines={setLines} services={services} />
        <div style={{ textAlign: "right", fontSize: "0.9rem" }}>Subtotal <strong>{money(subtotal)}</strong> <span style={{ color: colors.inkMuted }}>· VAT is added on save</span></div>
        {error && <p style={{ color: colors.danger, margin: 0 }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={btn} onClick={onClose}>Cancel</button>
          <button type="submit" style={btnPrimary} disabled={!customer || !lines.some((l) => l.description.trim())}>Create draft</button>
        </div>
      </form>
    </Modal>
  );
}

function InvoiceDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, setData] = useState<{ invoice: Invoice; lineItems: InvoiceLine[]; payments: Payment[] } | null>(null);
  const [editLines, setEditLines] = useState<InvoiceLine[] | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<"cash" | "card" | "bank_transfer">("cash");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => api.invoice(id).then((d) => { setData(d); setPayAmount(String(Math.max(0, Math.round((d.invoice.total - d.invoice.amount_paid) * 100) / 100))); }).catch((e) => setNote(String(e)));
  useEffect(() => { void load(); api.services().then((r) => setServices(r.services)).catch(() => {}); }, [id]);

  async function act(fn: () => Promise<unknown>, msg: string) {
    setBusy(true); setNote(null);
    try { await fn(); setNote(msg); setEditLines(null); await load(); } catch (e) { setNote(String(e)); } finally { setBusy(false); }
  }

  if (!data) return <Modal title="Invoice" onClose={onClose}><p role="status">{note ?? "Loading…"}</p></Modal>;
  const inv = data.invoice;
  const balance = Math.round((inv.total - inv.amount_paid) * 100) / 100;

  return (
    <Modal title={`Invoice ${inv.invoice_number}`} onClose={onClose} width={680}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <div>
          <Link to={`/customers/${inv.customer_id}`} style={{ fontWeight: 700, color: colors.accent }}>{inv.customer_name ?? "Customer"}</Link>
          <div style={{ fontSize: "0.82rem", color: colors.inkMuted }}>Created {new Date(inv.created_at).toLocaleDateString()}{inv.due_date ? ` · due ${inv.due_date.slice(0, 10)}` : ""}</div>
        </div>
        <span style={{ alignSelf: "flex-start" }}><Badge color={STATUS_COLORS[inv.status] ?? "#6b7280"}>{inv.status}</Badge></span>
      </div>
      {note && <div style={{ background: colors.accentSoft, color: colors.accent, borderRadius: 8, padding: "0.5rem 0.75rem", fontSize: "0.85rem", marginBottom: 10 }}>{note}</div>}

      {editLines ? (
        <div style={{ display: "grid", gap: 10 }}>
          <LinesEditor lines={editLines} setLines={setEditLines} services={services} />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button style={btn} onClick={() => setEditLines(null)}>Cancel</button>
            <button style={btnPrimary} disabled={busy} onClick={() => act(() => api.updateInvoiceLines(id, { line_items: editLines.filter((l) => l.description.trim()) }), "Invoice updated.")}>Save lines</button>
          </div>
        </div>
      ) : (
        <table style={table}>
          <thead><tr><th style={th}>Item</th><th style={th}>Qty</th><th style={th}>Price</th><th style={th}>Total</th></tr></thead>
          <tbody>
            {data.lineItems.map((l) => (
              <tr key={l.id}><td style={td}>{l.description}</td><td style={td}>{l.quantity}</td><td style={td}>{l.unit_price.toFixed(2)}</td><td style={td}>{(l.total ?? l.quantity * l.unit_price).toFixed(2)}</td></tr>
            ))}
            <tr><td style={td} colSpan={3}>Subtotal</td><td style={td}>{inv.subtotal.toFixed(2)}</td></tr>
            <tr><td style={td} colSpan={3}>VAT</td><td style={td}>{inv.vat_amount.toFixed(2)}</td></tr>
            <tr><td style={{ ...td, fontWeight: 800 }} colSpan={3}>Total</td><td style={{ ...td, fontWeight: 800 }}>{money(inv.total, inv.currency)}</td></tr>
            {inv.amount_paid > 0 && <tr><td style={td} colSpan={3}>Paid</td><td style={td}>{inv.amount_paid.toFixed(2)}</td></tr>}
            {inv.status !== "cancelled" && <tr><td style={{ ...td, fontWeight: 700 }} colSpan={3}>Balance due</td><td style={{ ...td, fontWeight: 700, color: balance > 0 ? colors.danger : colors.good }}>{money(balance, inv.currency)}</td></tr>}
          </tbody>
        </table>
      )}

      {data.payments.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: "0.75rem", fontWeight: 800, color: colors.inkMuted, textTransform: "uppercase" }}>Payments</div>
          {data.payments.map((p) => (
            <div key={p.id} style={{ fontSize: "0.85rem", padding: "0.3rem 0", borderBottom: `1px solid ${colors.border}` }}>
              {p.paid_at ? new Date(p.paid_at).toLocaleDateString() : "—"} · {p.method.replace("_", " ")} · <strong>{money(p.amount, inv.currency)}</strong> {p.status !== "success" && `(${p.status})`}
            </div>
          ))}
        </div>
      )}

      {inv.status !== "cancelled" && balance > 0 && !editLines && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginTop: 14, padding: "0.75rem", background: "#f8fafc", borderRadius: 10 }}>
          <label style={label}>Record payment<input type="number" min={0.01} step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} style={{ ...input, width: 130 }} /></label>
          <label style={label}>Method
            <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} style={input}>
              <option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option>
            </select>
          </label>
          <button style={btnPrimary} disabled={busy || !(Number(payAmount) > 0)} onClick={() => act(() => api.recordPayment(id, { method: payMethod, amount: Number(payAmount) }), "Payment recorded.")}>Save payment</button>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14, justifyContent: "flex-end" }}>
        {inv.status === "draft" && !editLines && <button style={btn} onClick={() => setEditLines(data.lineItems.map((l) => ({ kind: l.kind, description: l.description, quantity: l.quantity, unit_price: l.unit_price })))}>✎ Edit lines</button>}
        {inv.status === "draft" && <button style={btnPrimary} disabled={busy} onClick={() => act(() => api.sendInvoice(id), "Invoice sent to the customer on WhatsApp.")}>Send via WhatsApp</button>}
        {inv.status !== "cancelled" && inv.amount_paid === 0 && <button style={{ ...btn, color: colors.danger }} disabled={busy} onClick={() => { if (confirm("Cancel this invoice?")) void act(() => api.cancelInvoice(id), "Invoice cancelled."); }}>Cancel invoice</button>}
      </div>
    </Modal>
  );
}
