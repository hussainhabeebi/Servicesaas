import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, getTenantId, isStaffOnly, type Booking, type Customer, type CustomerAddress, type Service, type Staff } from "../api";
import { Badge, btn, btnPrimary, colors, input, label, Modal, pageTitle, STATUS_COLORS, table, Tabs, td, th } from "../ui";

const NEXT_STATUS: Record<Booking["status"], Booking["status"] | null> = {
  scheduled: "en_route",
  en_route: "in_progress",
  in_progress: "completed",
  completed: null,
  cancelled: null,
};

type View = "upcoming" | "today" | "unassigned" | "past" | "all";

function AssignStaffPicker({ booking, onAssigned }: { booking: Booking; onAssigned: () => void }) {
  const [options, setOptions] = useState<Array<{ id: string; name: string; color: string }> | null>(null);
  const [assigning, setAssigning] = useState(false);
  if (options === null) {
    return <button style={{ ...btn, fontSize: "0.72rem", padding: "0.25rem 0.5rem" }} onClick={async () => setOptions((await api.availableStaff({ area: booking.area ?? undefined, start: booking.scheduled_start, end: booking.scheduled_end })).staff)}>Assign staff</button>;
  }
  if (options.length === 0) return <span style={{ fontSize: "0.75rem", color: colors.danger }}>No one free in this area/time</span>;
  return (
    <select disabled={assigning} defaultValue="" aria-label="Assign staff" style={{ fontSize: "0.78rem", padding: "0.25rem 0.4rem", borderRadius: 6, border: "1px solid #d1d5db" }}
      onChange={async (e) => { if (!e.target.value) return; setAssigning(true); try { await api.assignStaff(booking.id, e.target.value); onAssigned(); } finally { setAssigning(false); } }}>
      <option value="" disabled>Pick staff…</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
}

/**
 * All jobs — from the website, WhatsApp, or booked here. Assigned jobs show
 * up in that crew member's staff app (My Jobs); completing one there bills
 * the customer automatically.
 */
export function BookingsPage() {
  const [params] = useSearchParams();
  const customerFilter = params.get("customer");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>(customerFilter ? "all" : "upcoming");
  const [creating, setCreating] = useState(false);
  const [rescheduling, setRescheduling] = useState<Booking | null>(null);
  const [customerLinks, setCustomerLinks] = useState<Record<string, string>>({});
  const danfeAccount = getTenantId() === '758794a2-6df0-4150-b160-4ab5cc7ae0ee' && !isStaffOnly();

  const load = () => {
    api.bookings({ customer_id: customerFilter ?? undefined }).then((r) => setBookings(r.bookings)).catch((e) => setError(String(e)));
    api.staff().then((r) => setStaff(r.staff)).catch(() => {});
  };
  useEffect(() => { void load(); }, [customerFilter]);

  const staffName = (id: string | null) => staff.find((s) => s.id === id)?.name;
  const now = Date.now();
  const todayStr = new Date().toDateString();
  const visible = useMemo(() => {
    const open = (b: Booking) => b.status !== "completed" && b.status !== "cancelled";
    const list = bookings.filter((b) =>
      view === "all" ? true
        : view === "today" ? new Date(b.scheduled_start).toDateString() === todayStr
        : view === "unassigned" ? open(b) && !b.staff_id
        : view === "past" ? new Date(b.scheduled_start).getTime() < now
        : open(b) && new Date(b.scheduled_end).getTime() >= now - 86400000
    );
    return list.sort((a, b) => (view === "past" || view === "all" ? b.scheduled_start.localeCompare(a.scheduled_start) : a.scheduled_start.localeCompare(b.scheduled_start)));
  }, [bookings, view, now, todayStr]);

  async function advance(b: Booking) {
    const next = NEXT_STATUS[b.status];
    if (!next) return;
    try { await api.updateBookingStatus(b.id, next); load(); } catch (e) { setError(String(e)); }
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h1 style={{ ...pageTitle, marginBottom: 0 }}>Bookings{customerFilter && bookings[0]?.customer_name ? ` · ${bookings[0].customer_name}` : ""}</h1>
        <button style={btnPrimary} onClick={() => setCreating(true)}>+ New booking</button>
      </div>
      <p style={{ color: colors.inkMuted, fontSize: "0.9rem" }}>Website and WhatsApp bookings land here too. Assigned jobs appear in that person's staff app; completing a job bills the customer.{customerFilter && <> <Link to="/bookings">Show all customers</Link></>}</p>
      {error && <p style={{ color: colors.danger }}>{error}</p>}
      <div style={{ marginBottom: "1rem" }}>
        <Tabs<View> value={view} onChange={setView} options={[{ value: "upcoming", label: "Upcoming" }, { value: "today", label: "Today" }, { value: "unassigned", label: `Unassigned (${bookings.filter((b) => !b.staff_id && b.status !== "completed" && b.status !== "cancelled").length})` }, { value: "past", label: "Past" }, { value: "all", label: "All" }]} />
      </div>
      <table style={table}>
        <thead>
          <tr><th style={th}>When</th><th style={th}>Customer</th><th style={th}>Service</th><th style={th}>Area</th><th style={th}>Staff</th><th style={th}>Status</th><th style={th}></th></tr>
        </thead>
        <tbody>
          {visible.map((b) => (
            <tr key={b.id}>
              <td style={td}>{new Date(b.scheduled_start).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}<div style={{ fontSize: "0.72rem", color: colors.inkMuted }}>{b.source}</div></td>
              <td style={td}><Link to={`/customers/${b.customer_id}`} style={{ color: colors.accent, fontWeight: 600 }}>{b.customer_name ?? "Customer"}</Link></td>
              <td style={td}>{b.service_name ?? "—"}</td>
              <td style={td}>{b.area ?? "—"}</td>
              <td style={td}>{b.staff_id ? staffName(b.staff_id) ?? "—" : b.status === "cancelled" ? "—" : <AssignStaffPicker booking={b} onAssigned={load} />}</td>
              <td style={td}><Badge color={STATUS_COLORS[b.status] ?? "#6b7280"}>{b.status.replace("_", " ")}</Badge></td>
              <td style={td}>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {danfeAccount && <div><button style={{ ...btn, padding: "0.3rem 0.55rem", fontSize: "0.78rem" }} onClick={async () => { try { const result = await api.customerBookingLink(b.id); setCustomerLinks(links => ({ ...links, [b.id]: result.url })); } catch (error) { setError(String(error)); } }}>Get customer booking link</button>{customerLinks[b.id] && <label style={{ display: 'block', fontSize: 12 }}>Private link · expires in 7 days<input aria-label="Private customer booking link" readOnly value={customerLinks[b.id]} style={{ display: 'block', maxWidth: 220 }} onFocus={event => event.target.select()} /></label>}</div>}
                  {NEXT_STATUS[b.status] && <button style={{ ...btn, padding: "0.3rem 0.55rem", fontSize: "0.78rem" }} onClick={() => advance(b)}>Mark {NEXT_STATUS[b.status]?.replace("_", " ")}</button>}
                  {b.status === "scheduled" && <button style={{ ...btn, padding: "0.3rem 0.55rem", fontSize: "0.78rem" }} onClick={() => setRescheduling(b)}>Reschedule</button>}
                  {(b.status === "scheduled" || b.status === "en_route") && <button style={{ ...btn, padding: "0.3rem 0.55rem", fontSize: "0.78rem", color: colors.danger }} onClick={async () => { const reason = prompt("Cancel this booking? Reason (optional):"); if (reason !== null) { await api.cancelBooking(b.id, reason || undefined); load(); } }}>Cancel</button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {visible.length === 0 && <p style={{ color: colors.inkMuted, marginTop: "1rem" }}>No bookings here.</p>}
      {creating && <BookingForm customerId={customerFilter ?? undefined} staff={staff} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
      {rescheduling && <Reschedule booking={rescheduling} onClose={() => setRescheduling(null)} onSaved={() => { setRescheduling(null); load(); }} />}
    </div>
  );
}

function localInput(d: Date) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function BookingForm({ customerId, staff, onClose, onSaved }: { customerId?: string; staff: Staff[]; onClose: () => void; onSaved: () => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const tomorrow9 = new Date(); tomorrow9.setDate(tomorrow9.getDate() + 1); tomorrow9.setHours(9, 0, 0, 0);
  const [form, setForm] = useState({ customer_id: customerId ?? "", service_id: "", staff_id: "", address_id: "", start: localInput(tomorrow9), duration: 60, recurrence: "", count: 4, notes: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.customers().then((r) => setCustomers(r.customers.sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {});
    api.services().then((r) => setServices(r.services.filter((s) => s.active))).catch(() => {});
  }, []);
  useEffect(() => {
    if (!form.customer_id) return setAddresses([]);
    api.customerAccount(form.customer_id).then((r) => { setAddresses(r.addresses); const d = r.addresses.find((a) => a.is_default) ?? r.addresses[0]; setForm((f) => ({ ...f, address_id: d?.id ?? "" })); }).catch(() => {});
  }, [form.customer_id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const start = new Date(form.start);
    const end = new Date(start.getTime() + form.duration * 60000);
    try {
      await api.createBooking({
        customer_id: form.customer_id, service_id: form.service_id, staff_id: form.staff_id || undefined, address_id: form.address_id || undefined,
        scheduled_start: start.toISOString(), scheduled_end: end.toISOString(),
        recurrence_rule: (form.recurrence || undefined) as "weekly" | "biweekly" | "monthly" | undefined, recurrence_count: form.recurrence ? form.count : undefined,
        notes: form.notes || undefined,
      });
      onSaved();
    } catch (err) {
      setError(String(err).includes("409") ? "That staff member is already booked at this time. Pick another time or leave staff on auto-assign." : String(err));
    } finally { setBusy(false); }
  }

  return (
    <Modal title="New booking" onClose={onClose} width={560}>
      <form onSubmit={save} style={{ display: "grid", gap: 10 }}>
        <label style={label}>Customer
          <select required value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })} style={input}>
            <option value="">Select customer…</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}
          </select>
          <Link to="/customers" style={{ fontSize: "0.75rem", fontWeight: 400 }}>New customer? Add them on Customers first.</Link>
        </label>
        {addresses.length > 0 && (
          <label style={label}>Address
            <select value={form.address_id} onChange={(e) => setForm({ ...form, address_id: e.target.value })} style={input}>
              {addresses.map((a) => <option key={a.id} value={a.id}>{a.label}: {a.address_line}{a.area ? `, ${a.area}` : ""}</option>)}
            </select>
          </label>
        )}
        <label style={label}>Service
          <select required value={form.service_id} onChange={(e) => { const s = services.find((x) => x.id === e.target.value); setForm({ ...form, service_id: e.target.value, duration: s?.duration_minutes ?? form.duration }); }} style={input}>
            <option value="">Select service…</option>
            {services.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.price} · {s.duration_minutes} min</option>)}
          </select>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
          <label style={label}>Start<input required type="datetime-local" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} style={input} /></label>
          <label style={label}>Minutes<input required type="number" min={15} step={15} value={form.duration} onChange={(e) => setForm({ ...form, duration: Number(e.target.value) })} style={input} /></label>
        </div>
        <label style={label}>Staff
          <select value={form.staff_id} onChange={(e) => setForm({ ...form, staff_id: e.target.value })} style={input}>
            <option value="">Auto-assign (by area & availability)</option>
            {staff.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
          <label style={label}>Repeat
            <select value={form.recurrence} onChange={(e) => setForm({ ...form, recurrence: e.target.value })} style={input}>
              <option value="">One-off</option><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Monthly</option>
            </select>
          </label>
          {form.recurrence && <label style={label}>Times<input type="number" min={2} max={52} value={form.count} onChange={(e) => setForm({ ...form, count: Number(e.target.value) })} style={input} /></label>}
        </div>
        <label style={label}>Notes for staff<input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} style={input} /></label>
        {error && <p style={{ color: colors.danger, margin: 0, fontSize: "0.85rem" }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" style={btn} onClick={onClose}>Cancel</button>
          <button type="submit" style={btnPrimary} disabled={busy}>{busy ? "Booking…" : "Book"}</button>
        </div>
      </form>
    </Modal>
  );
}

function Reschedule({ booking, onClose, onSaved }: { booking: Booking; onClose: () => void; onSaved: () => void }) {
  const duration = new Date(booking.scheduled_end).getTime() - new Date(booking.scheduled_start).getTime();
  const [start, setStart] = useState(localInput(new Date(booking.scheduled_start)));
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Reschedule" onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); const s = new Date(start); try { await api.rescheduleBooking(booking.id, { scheduled_start: s.toISOString(), scheduled_end: new Date(s.getTime() + duration).toISOString() }); onSaved(); } catch (err) { setError(String(err)); } }} style={{ display: "grid", gap: 10 }}>
        <p style={{ margin: 0 }}>{booking.customer_name} · {booking.service_name}</p>
        <label style={label}>New start<input required type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} style={input} /></label>
        {error && <p style={{ color: colors.danger, margin: 0 }}>{error}</p>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><button type="button" style={btn} onClick={onClose}>Cancel</button><button type="submit" style={btnPrimary}>Save</button></div>
      </form>
    </Modal>
  );
}
