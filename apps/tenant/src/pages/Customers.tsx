import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type Customer } from "../api";
import { Badge, btn, btnPrimary, colors, input, label, Modal, money, pageTitle, StatCard, table, Tabs, td, th } from "../ui";

const LOYALTY_MILESTONE = 5;

type Filter = "all" | "owing" | "unbilled" | "inactive";

/**
 * Customer management: everyone who has booked (website, WhatsApp, or added
 * here), with their balance and last service. Click a name for the full
 * account — work history, routines, invoices, payments. Leads still deciding
 * live on the Leads board.
 */
export function CustomersPage() {
  const navigate = useNavigate();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);

  const load = () => api.customers().then((r) => setCustomers(r.customers)).catch((e) => setError(String(e)));
  useEffect(() => { void load(); }, []);

  const cutoff = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customers
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || (c.email ?? "").toLowerCase().includes(q) || c.tags?.some((t) => t.toLowerCase().includes(q)))
      .filter((c) => filter === "all" || (filter === "owing" && (c.outstanding ?? 0) > 0) || (filter === "unbilled" && (c.unbilled ?? 0) > 0) || (filter === "inactive" && (!c.last_service || c.last_service < cutoff)))
      .sort((a, b) => (b.outstanding ?? 0) - (a.outstanding ?? 0) || a.name.localeCompare(b.name));
  }, [customers, query, filter, cutoff]);

  const totalOwing = customers.reduce((s, c) => s + (c.outstanding ?? 0), 0);
  const totalUnbilled = customers.reduce((s, c) => s + (c.unbilled ?? 0), 0);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h1 style={{ ...pageTitle, marginBottom: 0 }}>Customers</h1>
        <button style={btnPrimary} onClick={() => setAdding(true)}>+ Add customer</button>
      </div>
      <p style={{ color: colors.inkMuted, fontSize: "0.9rem" }}>
        Website and WhatsApp bookings add customers here automatically (matched by phone). Prospects still deciding are on the <Link to="/leads">Leads</Link> board.
      </p>
      {error && <p style={{ color: colors.danger }}>{error}</p>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))", gap: 10, marginBottom: "1rem" }}>
        <StatCard label="Customers" value={String(customers.length)} />
        <StatCard label="Owed to you" value={money(totalOwing)} tone={totalOwing > 0 ? colors.danger : undefined} sub={`${customers.filter((c) => (c.outstanding ?? 0) > 0).length} customers`} />
        <StatCard label="Not yet invoiced" value={money(totalUnbilled)} sub="Draft cycle invoices" />
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: "1rem" }}>
        <input type="search" placeholder="Search name, phone, email, tag…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...input, flex: 1, minWidth: 220 }} aria-label="Search customers" />
        <Tabs<Filter> value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "owing", label: "Owing" }, { value: "unbilled", label: "Unbilled" }, { value: "inactive", label: "No visit 45d+" }]} />
      </div>

      <table style={table}>
        <thead>
          <tr>
            <th style={th}>Name</th>
            <th style={th}>Phone</th>
            <th style={th}>Last service</th>
            <th style={th}>Outstanding</th>
            <th style={th}>Unbilled</th>
            <th style={th}>Billing</th>
            <th style={th}>Loyalty</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((c) => (
            <tr key={c.id}>
              <td style={td}>
                <Link to={`/customers/${c.id}`} style={{ color: colors.accent, fontWeight: 700 }}>{c.name}</Link>
                <div>{c.tags?.map((t) => <span key={t} style={{ marginRight: 4 }}><Badge color="#036f71">{t}</Badge></span>)}</div>
              </td>
              <td style={td}>{c.phone}</td>
              <td style={td}>{c.last_service ?? "—"}</td>
              <td style={{ ...td, color: (c.outstanding ?? 0) > 0 ? colors.danger : undefined, fontWeight: (c.outstanding ?? 0) > 0 ? 700 : 400 }}>{(c.outstanding ?? 0) > 0 ? money(c.outstanding) : "—"}</td>
              <td style={td}>{(c.unbilled ?? 0) > 0 ? money(c.unbilled) : "—"}</td>
              <td style={td}>
                <select aria-label={`Billing cycle for ${c.name}`} value={c.billing_cycle} style={{ ...input, padding: "0.3rem 0.4rem" }} onChange={async (e) => {
                  const cycle = e.target.value as Customer["billing_cycle"];
                  try { await api.customerCycle(c.id, cycle); setCustomers((rows) => rows.map((row) => (row.id === c.id ? { ...row, billing_cycle: cycle } : row))); } catch (err) { setError(String(err)); }
                }}>
                  <option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="per_service">Per visit</option>
                </select>
              </td>
              <td style={td}>
                {c.completed_bookings_count >= LOYALTY_MILESTONE ? <Badge color="#d2ad3a">🎁 {c.completed_bookings_count}</Badge> : <span style={{ color: colors.inkMuted, fontSize: "0.85rem" }}>{c.completed_bookings_count}/{LOYALTY_MILESTONE}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {visible.length === 0 && <p style={{ color: colors.inkMuted, marginTop: "1rem" }}>{customers.length ? "No customers match." : "No customers yet. Add one, or they'll appear when someone books on your website or WhatsApp."}</p>}

      {adding && <CustomerForm onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); navigate(`/customers/${id}`); }} />}
    </div>
  );
}

/** Add or edit a customer. Used here and on the customer account page. */
export function CustomerForm({ customer, onClose, onSaved }: { customer?: Customer; onClose: () => void; onSaved: (id: string) => void }) {
  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [email, setEmail] = useState(customer?.email ?? "");
  const [cycle, setCycle] = useState<Customer["billing_cycle"]>(customer?.billing_cycle ?? "monthly");
  const [tags, setTags] = useState((customer?.tags ?? []).join(", "));
  const [notes, setNotes] = useState(customer?.notes ?? "");
  const [address, setAddress] = useState("");
  const [area, setArea] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = { name: name.trim(), phone: phone.trim(), email: email.trim() || undefined, billing_cycle: cycle, tags: tags.split(",").map((t) => t.trim()).filter(Boolean), notes: notes.trim() || undefined };
    try {
      if (customer) {
        await api.updateCustomer(customer.id, body);
        onSaved(customer.id);
      } else {
        const r = await api.createCustomer({ ...body, address: address.trim() ? { address_line: address.trim(), area: area.trim() || undefined } : undefined });
        onSaved(r.id);
      }
    } catch (err) {
      setError(String(err).includes("409") ? "A customer with this phone number already exists." : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={customer ? "Edit customer" : "Add customer"} onClose={onClose}>
      <form onSubmit={save} style={{ display: "grid", gap: 10 }}>
        <label style={label}>Name<input required value={name} onChange={(e) => setName(e.target.value)} style={input} /></label>
        <label style={label}>Phone (with country code)<input required minLength={6} placeholder="+9715…" value={phone} onChange={(e) => setPhone(e.target.value)} style={input} inputMode="tel" /></label>
        <label style={label}>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} style={input} /></label>
        {!customer && (
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
            <label style={label}>Address<input value={address} onChange={(e) => setAddress(e.target.value)} style={input} placeholder="Villa 12, Street 4" /></label>
            <label style={label}>Area<input value={area} onChange={(e) => setArea(e.target.value)} style={input} placeholder="Al Barsha" /></label>
          </div>
        )}
        <label style={label}>Billing
          <select value={cycle} onChange={(e) => setCycle(e.target.value as Customer["billing_cycle"])} style={input}>
            <option value="monthly">Monthly invoice</option><option value="weekly">Weekly invoice</option><option value="per_service">Invoice per visit</option>
          </select>
        </label>
        <label style={label}>Tags (comma-separated)<input value={tags} onChange={(e) => setTags(e.target.value)} style={input} placeholder="VIP, contract" /></label>
        <label style={label}>Notes<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} style={{ ...input, fontFamily: "inherit" }} /></label>
        {error && <p style={{ color: colors.danger, margin: 0, fontSize: "0.85rem" }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={btn} onClick={onClose}>Cancel</button>
          <button type="submit" style={btnPrimary} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}
