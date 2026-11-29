import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AccountActivity, type CustomerAccount } from "../api";
import { Badge, btn, btnPrimary, card, colors, input, pageTitle, Pill, STATUS_COLORS, table, td, th } from "../ui";
import { CustomerForm } from "./Customers";
import { formatMinutes, formatTime } from "./MyDay";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const KIND: Record<AccountActivity["kind"], { label: string; icon: string; bg: string; fg: string }> = {
  job: { label: "Job", icon: "🧰", bg: colors.accentSoft, fg: colors.accent },
  routine_visit: { label: "Routine visit", icon: "🔁", bg: colors.goodSoft, fg: colors.good },
  work_log: { label: "Work log", icon: "📝", bg: "#f1f5f9", fg: colors.inkMuted },
};

/**
 * One customer's account: every piece of work staff did for them (jobs,
 * routine visits with checklist detail, work logs) next to what it has cost
 * them (cycle invoices, outstanding balance, charges accrued on the current
 * cycle that haven't been invoiced yet).
 */
export function CustomerAccountPage() {
  const { id } = useParams();
  const [data, setData] = useState<CustomerAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | AccountActivity["kind"]>("all");
  const [editing, setEditing] = useState(false);
  const [newAddress, setNewAddress] = useState({ address_line: "", area: "" });

  const load = () => { if (id) api.customerAccount(id).then(setData).catch((e) => setError(String(e))); };
  useEffect(load, [id]);

  async function addAddress(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !newAddress.address_line.trim()) return;
    await api.addCustomerAddress(id, { address_line: newAddress.address_line.trim(), area: newAddress.area.trim() || undefined, is_default: !data?.addresses.length });
    setNewAddress({ address_line: "", area: "" });
    load();
  }

  if (error) return <p style={{ color: colors.danger }}>{error}</p>;
  if (!data) return <p role="status">Loading account…</p>;

  const { customer, summary } = data;
  const currency = data.invoices[0]?.currency ?? "AED";
  const money = (n: number) => `${currency} ${n.toFixed(2)}`;
  const items = data.activity.filter((a) => filter === "all" || a.kind === filter);

  // Group the timeline by day so a month of daily visits stays readable.
  const byDate = new Map<string, AccountActivity[]>();
  for (const a of items) byDate.set(a.date, [...(byDate.get(a.date) ?? []), a]);

  return (
    <div>
      <Link to="/customers" style={{ fontSize: "0.85rem", color: colors.accent }}>← Customers</Link>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10, margin: "0.5rem 0 1.25rem" }}>
        <div>
          <h1 style={{ ...pageTitle, marginBottom: 2 }}>{customer.name}</h1>
          <div style={{ color: colors.inkMuted, fontSize: "0.9rem" }}>
            {customer.phone}{customer.email ? ` · ${customer.email}` : ""} · Billed {customer.billing_cycle === "per_service" ? "per visit" : customer.billing_cycle}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link to={`/invoices?new=${customer.id}`} style={{ ...linkBtn, background: colors.accent, color: "#fff", border: "none" }}>+ Invoice</Link>
          <Link to={`/bookings?customer=${customer.id}`} style={linkBtn}>📅 Bookings</Link>
          <button onClick={() => setEditing(true)} style={{ ...linkBtn, cursor: "pointer" }}>✎ Edit</button>
          <a href={`tel:${customer.phone}`} style={linkBtn}>📞 Call</a>
          <a href={`https://wa.me/${customer.phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" style={linkBtn}>💬 WhatsApp</a>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(140px, 100%), 1fr))", gap: 10, marginBottom: "1.5rem" }}>
        <Stat label="Outstanding" value={money(summary.outstanding)} tone={summary.outstanding > 0 ? colors.danger : undefined} />
        <Stat label="This cycle (not yet invoiced)" value={money(summary.accruedNotYetInvoiced)} />
        <Stat label="Total billed" value={money(summary.totalBilled)} />
        <Stat label="Paid" value={money(summary.totalPaid)} />
        <Stat label="Jobs done" value={String(summary.completedJobs)} />
        <Stat label="Routine visits" value={String(summary.routineVisits)} />
        <Stat label="Time logged" value={formatMinutes(summary.minutesLogged)} />
      </div>

      {(customer.notes || customer.tags?.length) ? (
        <section style={{ ...card, marginBottom: "1.5rem", padding: "0.9rem 1.1rem" }}>
          {customer.tags?.map((t) => <span key={t} style={{ marginRight: 6 }}><Badge color="#036f71">{t}</Badge></span>)}
          {customer.notes && <p style={{ margin: customer.tags?.length ? "0.5rem 0 0" : 0, whiteSpace: "pre-wrap", fontSize: "0.9rem" }}>{customer.notes}</p>}
        </section>
      ) : null}

      <section style={{ ...card, marginBottom: "1.5rem" }}>
        <h2 style={h2}>Addresses</h2>
        {data.addresses.length === 0 && <p style={{ color: colors.inkMuted, margin: "0 0 0.5rem" }}>No address saved.</p>}
        {data.addresses.map((a) => (
          <div key={a.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "0.45rem 0", borderTop: `1px solid ${colors.border}` }}>
            <div>
              <strong>{a.label}</strong>{a.is_default ? <span style={{ fontSize: "0.75rem", color: colors.inkMuted }}> · default</span> : null}
              <div style={{ fontSize: "0.85rem" }}>{a.address_line}{a.area ? `, ${a.area}` : ""}{a.city ? `, ${a.city}` : ""}</div>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <a href={`https://maps.google.com/?q=${encodeURIComponent([a.address_line, a.area, a.city].filter(Boolean).join(", "))}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: "0.85rem" }}>Map</a>
              <button style={{ ...btn, padding: "0.25rem 0.5rem" }} aria-label="Remove address" onClick={async () => { if (confirm("Remove this address?")) { await api.deleteCustomerAddress(customer.id, a.id); load(); } }}>✕</button>
            </div>
          </div>
        ))}
        <form onSubmit={addAddress} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          <input placeholder="Add address" value={newAddress.address_line} onChange={(e) => setNewAddress({ ...newAddress, address_line: e.target.value })} style={{ ...input, flex: 2, minWidth: 180 }} />
          <input placeholder="Area" value={newAddress.area} onChange={(e) => setNewAddress({ ...newAddress, area: e.target.value })} style={{ ...input, flex: 1, minWidth: 110 }} />
          <button type="submit" style={btnPrimary}>Add</button>
        </form>
      </section>

      {data.routines.length > 0 && (
        <section style={{ ...card, marginBottom: "1.5rem" }}>
          <h2 style={h2}>Routines</h2>
          {data.routines.map((r) => (
            <div key={r.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "0.5rem 0", borderTop: `1px solid ${colors.border}`, opacity: r.active ? 1 : 0.55 }}>
              <div>
                <strong>{r.title}</strong>
                <div style={{ fontSize: "0.8rem", color: colors.inkMuted }}>
                  {r.days_of_week.length === 7 ? "Every day" : r.days_of_week.map((d) => DAYS[d]).join(", ")}
                  {r.time_of_day ? ` · ${r.time_of_day}` : ""} · {r.staff_name ?? "Any staff"}
                </div>
              </div>
              <div style={{ fontSize: "0.85rem", fontWeight: 600, whiteSpace: "nowrap" }}>
                {r.active ? (r.price_per_visit ? `${money(r.price_per_visit)} / visit` : "Not billed") : "Stopped"}
              </div>
            </div>
          ))}
          <Link to="/routines" style={{ fontSize: "0.85rem", color: colors.accent }}>Manage routines →</Link>
        </section>
      )}

      <section style={{ ...card, marginBottom: "1.5rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
          <h2 style={{ ...h2, margin: 0 }}>Work history</h2>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {(["all", "job", "routine_visit", "work_log"] as const).map((k) => (
              <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)} style={{ ...chip, background: filter === k ? colors.ink : "#fff", color: filter === k ? "#fff" : colors.ink }}>
                {k === "all" ? "All" : KIND[k].label + "s"}
              </button>
            ))}
          </div>
        </div>
        {items.length === 0 && <p style={{ color: colors.inkMuted }}>No work recorded for this customer yet.</p>}
        {[...byDate.entries()].map(([date, entries]) => (
          <div key={date} style={{ marginTop: 12 }}>
            <div style={{ fontSize: "0.75rem", fontWeight: 800, color: colors.inkMuted, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              {new Date(date + "T12:00:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
            </div>
            {entries.map((a) => {
              const k = KIND[a.kind];
              return (
                <div key={a.kind + a.id} style={{ display: "flex", gap: 10, padding: "0.6rem 0", borderBottom: `1px solid ${colors.border}` }}>
                  <span aria-hidden style={{ fontSize: "1.1rem" }}>{k.icon}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <div style={{ fontWeight: 600, whiteSpace: "pre-wrap" }}>{a.title}</div>
                      {a.amount != null && <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{money(a.amount)}</span>}
                    </div>
                    <div style={{ fontSize: "0.8rem", color: colors.inkMuted, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 2 }}>
                      <Pill bg={k.bg} fg={k.fg}>{k.label}</Pill>
                      {a.status && a.status !== "completed" && <Badge color={STATUS_COLORS[a.status] ?? "#6b7280"}>{a.status.replace("_", " ")}</Badge>}
                      <span>{a.staff_name ?? "Unassigned"} · {formatTime(a.at)}</span>
                      {a.minutes ? <span>· {formatMinutes(a.minutes)}</span> : null}
                      {a.kind === "routine_visit" && a.items_total ? <span>· {a.items_done?.length ?? 0}/{a.items_total} checklist items</span> : null}
                    </div>
                    {a.kind === "routine_visit" && a.items_done && a.items_done.length > 0 && (
                      <div style={{ fontSize: "0.8rem", color: colors.good, marginTop: 2 }}>✓ {a.items_done.join(" · ")}</div>
                    )}
                    {a.detail && <div style={{ fontSize: "0.82rem", marginTop: 4, color: colors.ink }}>“{a.detail}”</div>}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </section>

      <section style={card}>
        <h2 style={h2}>Invoices</h2>
        {data.invoices.length === 0 ? <p style={{ color: colors.inkMuted }}>No invoices yet.</p> : (
          <table style={table}>
            <thead><tr><th style={th}>Invoice</th><th style={th}>Status</th><th style={th}>Total</th><th style={th}>Paid</th><th style={th}>Created</th><th style={th}></th></tr></thead>
            <tbody>
              {data.invoices.map((i) => (
                <tr key={i.id}>
                  <td style={td}><Link to={`/invoices?open=${i.id}`} style={{ color: colors.accent, fontWeight: 600 }}>{i.invoice_number}</Link></td>
                  <td style={td}><Badge color={STATUS_COLORS[i.status] ?? "#6b7280"}>{i.status}</Badge></td>
                  <td style={td}>{i.currency} {i.total.toFixed(2)}</td>
                  <td style={td}>{i.currency} {i.amount_paid.toFixed(2)}</td>
                  <td style={td}>{new Date(i.created_at).toLocaleDateString()}</td>
                  <td style={td}>{i.status !== "paid" && i.status !== "cancelled" && <Link to={`/invoices?open=${i.id}`} style={{ ...linkBtn, padding: "0.3rem 0.6rem" }}>{i.status === "draft" ? "Review & send" : "Record payment"}</Link>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {editing && <CustomerForm customer={customer} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); load(); }} />}
        <p style={{ fontSize: "0.8rem", color: colors.inkMuted, marginBottom: 0 }}>Draft invoices collect this cycle's visits. Send them from <Link to="/invoices">Quotes & Invoices</Link>.</p>
      </section>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div style={{ border: `1px solid ${colors.border}`, borderRadius: 12, padding: "0.75rem 0.9rem", background: colors.surface }}>
      <div style={{ fontSize: "0.7rem", color: colors.inkMuted, fontWeight: 700, textTransform: "uppercase" }}>{label}</div>
      <div style={{ fontSize: "1.15rem", fontWeight: 800, color: tone ?? colors.ink }}>{value}</div>
    </div>
  );
}

const h2: React.CSSProperties = { fontSize: "1.05rem", marginTop: 0 };
const chip: React.CSSProperties = { border: `1px solid ${colors.border}`, borderRadius: 999, padding: "0.3rem 0.75rem", fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" };
const linkBtn: React.CSSProperties = { border: `1px solid ${colors.border}`, borderRadius: 10, padding: "0.5rem 0.8rem", fontSize: "0.85rem", fontWeight: 600, textDecoration: "none", color: colors.ink, background: colors.surface };
