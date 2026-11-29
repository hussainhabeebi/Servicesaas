import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Customer, type Routine, type RoutineInput, type Staff } from "../api";
import { btn, btnPrimary, card, colors, input, pageTitle, Pill } from "../ui";
import { formatTime } from "./MyDay";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const emptyForm = (): RoutineInput => ({ customer_id: "", staff_id: null, title: "", days_of_week: [1, 2, 3, 4, 5, 6], time_of_day: null, checklist: [], notes: null });

/**
 * Customer routines: a standing per-customer plan (which days, which crew
 * member, the checklist for each visit). Staff see the ones due today on
 * their My Day screen and tick them off; this page shows today's progress.
 */
export function RoutinesPage() {
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [form, setForm] = useState<RoutineInput>(emptyForm());
  const [checklistText, setChecklistText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => api.routines(date).then((r) => setRoutines(r.routines)).catch((e) => setError(String(e)));
  useEffect(() => { void load(); }, [date]);
  useEffect(() => {
    api.customers().then((r) => setCustomers(r.customers)).catch(() => {});
    api.staff().then((r) => setStaff(r.staff.filter((s) => s.active))).catch(() => {});
  }, []);

  function startEdit(r: Routine) {
    setEditingId(r.id);
    setForm({ customer_id: r.customer_id, staff_id: r.staff_id ?? null, title: r.title, days_of_week: r.days_of_week, time_of_day: r.time_of_day, checklist: r.checklist, notes: r.notes, price_per_visit: r.price_per_visit ?? null });
    setChecklistText(r.checklist.join("\n"));
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function reset() {
    setEditingId(null);
    setForm(emptyForm());
    setChecklistText("");
    setShowForm(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const body: RoutineInput = { ...form, checklist: checklistText.split("\n").map((x) => x.trim()).filter(Boolean) };
    if (!body.days_of_week.length) return setError("Pick at least one day.");
    try {
      if (editingId) await api.updateRoutine(editingId, body);
      else await api.createRoutine(body);
      reset();
      await load();
    } catch (err) {
      setError(String(err));
    }
  }

  async function toggleActive(r: Routine) {
    if (r.active) {
      if (!confirm(`Stop the "${r.title}" routine for ${r.customer_name}?`)) return;
      await api.deleteRoutine(r.id);
    } else {
      await api.updateRoutine(r.id, { active: true });
    }
    await load();
  }

  const visible = routines.filter((r) => showInactive || r.active);
  const due = routines.filter((r) => r.due_on_date);
  const done = due.filter((r) => r.completion);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <h1 style={{ ...pageTitle, marginBottom: 0 }}>Customer routines</h1>
        {!showForm && <button style={btnPrimary} onClick={() => setShowForm(true)}>+ New routine</button>}
      </div>
      <p style={{ color: colors.inkMuted, fontSize: "0.9rem" }}>Repeat visits with a checklist. Staff see the ones due each day under My Day and tick them off. Every completed visit shows on the customer's account, and if it has a price it is added to their billing cycle.</p>
      {error && <p style={{ color: colors.danger }}>{error}</p>}

      {showForm && (
        <form onSubmit={save} style={{ ...card, display: "grid", gap: 12, marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: "1.05rem", margin: 0 }}>{editingId ? "Edit routine" : "New routine"}</h2>
          <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            <label style={lbl}>Customer
              <select required value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })} style={input}>
                <option value="">Select customer…</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}
              </select>
            </label>
            <label style={lbl}>Title
              <input required placeholder="e.g. Daily home cleaning" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} style={input} />
            </label>
            <label style={lbl}>Assigned staff
              <select value={form.staff_id ?? ""} onChange={(e) => setForm({ ...form, staff_id: e.target.value || null })} style={input}>
                <option value="">Any staff member</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label style={lbl}>Time (optional)
              <input type="time" value={form.time_of_day ?? ""} onChange={(e) => setForm({ ...form, time_of_day: e.target.value || null })} style={input} />
            </label>
            <label style={lbl}>Price per visit (blank = not billed)
              <input type="number" min={0} step="0.01" inputMode="decimal" placeholder="e.g. 30" value={form.price_per_visit ?? ""} onChange={(e) => setForm({ ...form, price_per_visit: e.target.value === "" ? null : Number(e.target.value) })} style={input} />
            </label>
          </div>
          <fieldset style={{ border: "none", padding: 0, margin: 0 }}>
            <legend style={{ ...lbl, marginBottom: 6 }}>Days</legend>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {DAYS.map((d, i) => {
                const on = form.days_of_week.includes(i);
                return (
                  <button
                    type="button"
                    key={d}
                    aria-pressed={on}
                    onClick={() => setForm({ ...form, days_of_week: on ? form.days_of_week.filter((x) => x !== i) : [...form.days_of_week, i].sort((a, b) => a - b) })}
                    style={{ ...btn, background: on ? colors.accent : "#fff", color: on ? "#fff" : colors.ink, border: on ? "none" : btn.border, minWidth: 52 }}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <label style={lbl}>Checklist — one item per line
            <textarea rows={4} placeholder={"Sweep & mop floors\nClean kitchen counters\nTake out trash"} value={checklistText} onChange={(e) => setChecklistText(e.target.value)} style={{ ...input, fontFamily: "inherit" }} />
          </label>
          <label style={lbl}>Notes for staff (gate code, pets, preferences)
            <input value={form.notes ?? ""} onChange={(e) => setForm({ ...form, notes: e.target.value || null })} style={input} />
          </label>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" style={btn} onClick={reset}>Cancel</button>
            <button type="submit" style={btnPrimary}>{editingId ? "Save changes" : "Create routine"}</button>
          </div>
        </form>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <strong>{done.length}/{due.length} done on {new Date(date + "T12:00:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}</strong>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <label style={{ fontSize: "0.85rem" }}><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show stopped</label>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={input} aria-label="Day" />
        </div>
      </div>

      {visible.length === 0 && <p style={{ color: colors.inkMuted }}>No routines yet. Create one for each customer you visit regularly.</p>}
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))" }}>
        {visible.map((r) => (
          <div key={r.id} style={{ ...card, opacity: r.active ? 1 : 0.55, padding: "1rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <div>
                <Link to={`/customers/${r.customer_id}`} style={{ fontWeight: 800, color: colors.ink }}>{r.customer_name}</Link>
                <div style={{ fontSize: "0.85rem", color: colors.inkMuted }}>{r.title}{r.time_of_day ? ` · ${r.time_of_day}` : ""}</div>
              </div>
              {!r.active ? <Pill bg="#f1f5f9" fg={colors.inkMuted}>Stopped</Pill>
                : !r.due_on_date ? <Pill bg="#f1f5f9" fg={colors.inkMuted}>Not due</Pill>
                : r.completion ? <Pill bg={colors.goodSoft} fg={colors.good}>Done</Pill>
                : <Pill bg={colors.warnSoft} fg={colors.warn}>Pending</Pill>}
            </div>
            <div style={{ fontSize: "0.8rem", margin: "0.5rem 0", color: colors.inkMuted }}>
              {r.days_of_week.length === 7 ? "Every day" : r.days_of_week.map((d) => DAYS[d]).join(", ")} · {r.staff_name ?? "Any staff"} · {r.price_per_visit ? `${r.price_per_visit} / visit` : "Not billed"}
            </div>
            {r.checklist.length > 0 && (
              <ul style={{ margin: "0.4rem 0", paddingLeft: "1.1rem", fontSize: "0.85rem" }}>
                {r.checklist.map((item) => (
                  <li key={item} style={{ color: r.completion?.done_items.includes(item) ? colors.good : undefined }}>
                    {r.completion?.done_items.includes(item) ? "✓ " : ""}{item}
                  </li>
                ))}
              </ul>
            )}
            {r.completion && (
              <div style={{ fontSize: "0.8rem", background: colors.goodSoft, color: colors.good, borderRadius: 8, padding: "0.4rem 0.6rem" }}>
                {r.completion.staff_name} at {formatTime(r.completion.completed_at)}{r.completion.notes ? ` — “${r.completion.notes}”` : ""}
              </div>
            )}
            <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
              <button style={btn} onClick={() => startEdit(r)}>Edit</button>
              <button style={btn} onClick={() => toggleActive(r)}>{r.active ? "Stop" : "Restart"}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const lbl: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 4, fontSize: "0.8rem", fontWeight: 600 };
