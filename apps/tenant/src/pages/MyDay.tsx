import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, currentPosition, type MyDay, type Routine } from "../api";
import { colors, pageTitle } from "../ui";

export function formatMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h ${m.toString().padStart(2, "0")}m` : `${m}m`;
}

export function formatTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—";
}

/**
 * Staff home screen: daily attendance (clock in/out), today's customer
 * routines with their checklists, assigned tasks, and a work log — the
 * single place a crew member runs their day from. Jobs/bookings stay on
 * My Jobs.
 */
export function MyDayPage() {
  const [data, setData] = useState<MyDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const load = () => api.myDay().then((d) => { setData(d); setError(null); }).catch((e) => setError(String(e)));
  useEffect(() => { void load(); }, []);
  // Keep the "worked so far" counter moving while clocked in.
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 60000); return () => clearInterval(t); }, []);

  async function run(key: string, fn: () => Promise<unknown>, success?: string) {
    setBusy(key);
    setNote(null);
    try {
      await fn();
      if (success) setNote(success);
      await load();
    } catch (e) {
      setNote(String(e));
    } finally {
      setBusy(null);
    }
  }

  if (error) return <p style={{ color: colors.danger }}>{error}</p>;
  if (!data) return <p role="status">Loading your day…</p>;

  const a = data.attendance;
  const clockedIn = !!a && !a.clock_out_at;
  const liveMinutes = a ? (a.clock_out_at ? a.worked_minutes : Math.max(0, Math.round((Date.now() - new Date(a.clock_in_at).getTime()) / 60000))) : 0;
  const doneRoutines = data.routines.filter((r) => r.completion).length;

  return (
    <div style={{ maxWidth: 640 }}>
      <h1 style={{ ...pageTitle, marginBottom: 4 }}>Hi{data.staffName ? `, ${data.staffName.split(" ")[0]}` : ""} 👋</h1>
      <p style={{ color: colors.inkMuted, marginTop: 0, marginBottom: "1.25rem" }}>
        {new Date(data.date + "T12:00:00").toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}
      </p>

      {note && <div style={banner}>{note}</div>}

      {/* Attendance */}
      <section style={{ ...panel, background: clockedIn ? colors.goodSoft : colors.surface }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={sectionLabel}>Attendance</div>
            {!a && <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>You haven't clocked in yet</div>}
            {a && (
              <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>
                In {formatTime(a.clock_in_at)}
                {a.clock_out_at ? ` · Out ${formatTime(a.clock_out_at)}` : ""}
              </div>
            )}
            {a && <div style={{ color: colors.inkMuted, fontSize: "0.85rem" }}>{clockedIn ? "Working" : "Worked"} {formatMinutes(liveMinutes)}</div>}
          </div>
          {!a && (
            <button disabled={busy === "clock"} style={{ ...bigBtn, background: colors.good }} onClick={() => run("clock", async () => api.clockIn(await currentPosition()), "Clocked in. Have a good day!")}>
              {busy === "clock" ? "…" : "Clock in"}
            </button>
          )}
          {clockedIn && (
            <button disabled={busy === "clock"} style={{ ...bigBtn, background: colors.danger }} onClick={() => { if (confirm("Clock out for today?")) void run("clock", async () => api.clockOut(await currentPosition()), "Clocked out. See you tomorrow!"); }}>
              {busy === "clock" ? "…" : "Clock out"}
            </button>
          )}
          {a && !clockedIn && <span style={{ color: colors.good, fontWeight: 700 }}>✓ Day complete</span>}
        </div>
        <Link to="/my-attendance" style={{ display: "inline-block", marginTop: 10, fontSize: "0.85rem", color: colors.accent }}>View my attendance history →</Link>
      </section>

      {/* Customer routines */}
      <section style={panel}>
        <div style={sectionLabel}>Customer routines today · {doneRoutines}/{data.routines.length} done</div>
        {data.routines.length === 0 && <p style={muted}>No customer routines scheduled for today.</p>}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {data.routines
            .slice()
            .sort((x, y) => (x.time_of_day ?? "99").localeCompare(y.time_of_day ?? "99"))
            .map((r) => <RoutineCard key={r.id} routine={r} busy={busy === r.id} onComplete={(items, notes) => run(r.id, async () => { const res = await api.completeRoutine(r.id, { done_items: items, notes }); setNote(res.billed ? `${r.customer_name}: visit done, added to their account.` : `${r.customer_name}: visit done, recorded on their account.`); })} onUndo={() => run(r.id, () => api.undoRoutine(r.id))} />)}
        </div>
      </section>

      {/* Tasks */}
      <section style={panel}>
        <div style={sectionLabel}>My tasks</div>
        {data.tasks.length === 0 && <p style={muted}>No open tasks. 🎉</p>}
        {data.tasks.map((t) => (
          <div key={t.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0.6rem 0", borderTop: `1px solid ${colors.border}` }}>
            <div>
              <div style={{ fontWeight: 600 }}>{t.title}</div>
              {t.description && <div style={{ ...muted, margin: 0 }}>{t.description}</div>}
              {t.due_at && <div style={{ fontSize: "0.75rem", color: colors.warn }}>Due {new Date(t.due_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div>}
            </div>
            <button disabled={busy === t.id} style={smallBtn} onClick={() => run(t.id, () => api.completeMyTask(t.id))}>✓ Done</button>
          </div>
        ))}
      </section>

      {/* Work log */}
      <WorkLogSection data={data} busy={busy} run={run} />
    </div>
  );
}

function RoutineCard({ routine, busy, onComplete, onUndo }: { routine: Routine; busy: boolean; onComplete: (items: string[], notes?: string) => void; onUndo: () => void }) {
  const done = routine.completion;
  const [checked, setChecked] = useState<string[]>(done?.done_items ?? []);
  const [notes, setNotes] = useState(done?.notes ?? "");

  return (
    <div style={{ border: `1px solid ${done ? "#bbf7d0" : colors.border}`, background: done ? "#f0fdf4" : colors.surface, borderRadius: 12, padding: "0.9rem 1rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <div>
          <div style={{ fontWeight: 800 }}>{routine.customer_name}</div>
          <div style={{ fontSize: "0.85rem", color: colors.inkMuted }}>
            {routine.title}
            {routine.time_of_day ? ` · ${routine.time_of_day}` : ""}
          </div>
        </div>
        {routine.customer_phone && (
          <a href={`tel:${routine.customer_phone}`} style={{ fontSize: "0.85rem", textDecoration: "none" }} aria-label={`Call ${routine.customer_name}`}>📞</a>
        )}
      </div>
      {routine.notes && <p style={{ fontSize: "0.82rem", background: colors.warnSoft, color: colors.warn, borderRadius: 8, padding: "0.4rem 0.6rem", margin: "0.5rem 0" }}>{routine.notes}</p>}
      {routine.checklist.length > 0 && (
        <ul style={{ listStyle: "none", padding: 0, margin: "0.6rem 0" }}>
          {routine.checklist.map((item) => (
            <li key={item}>
              <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "0.35rem 0", fontSize: "0.92rem", cursor: done ? "default" : "pointer" }}>
                <input
                  type="checkbox"
                  disabled={!!done}
                  checked={checked.includes(item)}
                  onChange={(e) => setChecked((prev) => (e.target.checked ? [...prev, item] : prev.filter((x) => x !== item)))}
                  style={{ width: 20, height: 20 }}
                />
                <span style={{ textDecoration: checked.includes(item) ? "line-through" : "none", color: checked.includes(item) ? colors.inkMuted : colors.ink }}>{item}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {done ? (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ color: colors.good, fontWeight: 700, fontSize: "0.85rem" }}>✓ Done at {formatTime(done.completed_at)}{done.notes ? ` — ${done.notes}` : ""}</span>
          <button disabled={busy} style={smallBtn} onClick={onUndo}>Undo</button>
        </div>
      ) : (
        <>
          <input placeholder="Note for the owner (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} style={{ ...field, marginBottom: 8 }} />
          <button disabled={busy} style={{ ...bigBtn, width: "100%", background: colors.accent }} onClick={() => onComplete(checked, notes || undefined)}>
            {busy ? "…" : routine.checklist.length && checked.length < routine.checklist.length ? `Mark done (${checked.length}/${routine.checklist.length} items)` : "✓ Mark done"}
          </button>
        </>
      )}
    </div>
  );
}

function WorkLogSection({ data, busy, run }: { data: MyDay; busy: string | null; run: (key: string, fn: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const [customers, setCustomers] = useState<Array<{ id: string; name: string }>>([]);
  const [description, setDescription] = useState("");
  const [minutes, setMinutes] = useState("");
  const [customerId, setCustomerId] = useState("");
  useEffect(() => { api.myCustomers().then((r) => setCustomers(r.customers)).catch(() => {}); }, []);
  const nameOf = (id: string | null) => customers.find((x) => x.id === id)?.name;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim()) return;
    await run("log", () => api.addWorkLog({ description: description.trim(), minutes: minutes ? Number(minutes) : undefined, customer_id: customerId || undefined }), "Work log saved.");
    setDescription("");
    setMinutes("");
  }

  const total = data.workLogs.reduce((sum, l) => sum + (l.minutes ?? 0), 0);

  return (
    <section style={panel}>
      <div style={sectionLabel}>Work log{total ? ` · ${formatMinutes(total)} logged` : ""}</div>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <textarea required placeholder="What did you work on?" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} style={{ ...field, resize: "vertical", fontFamily: "inherit" }} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} style={{ ...field, flex: 2, minWidth: 140 }} aria-label="Customer">
            <option value="">No customer</option>
            {customers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <input type="number" min={0} max={1440} inputMode="numeric" placeholder="Minutes" value={minutes} onChange={(e) => setMinutes(e.target.value)} style={{ ...field, flex: 1, minWidth: 90 }} aria-label="Minutes spent" />
          <button disabled={busy === "log"} type="submit" style={{ ...smallBtn, background: colors.ink, color: "#fff", border: "none" }}>{busy === "log" ? "…" : "Add"}</button>
        </div>
      </form>
      {data.workLogs.map((l) => (
        <div key={l.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "0.6rem 0", borderTop: `1px solid ${colors.border}`, marginTop: 8 }}>
          <div>
            <div style={{ fontSize: "0.92rem" }}>{l.description}</div>
            <div style={{ fontSize: "0.75rem", color: colors.inkMuted }}>
              {formatTime(l.created_at)}
              {l.minutes ? ` · ${formatMinutes(l.minutes)}` : ""}
              {nameOf(l.customer_id) ? ` · ${nameOf(l.customer_id)}` : ""}
            </div>
          </div>
          <button aria-label="Delete log entry" disabled={busy === l.id} style={{ ...smallBtn, padding: "0.3rem 0.6rem" }} onClick={() => run(l.id, () => api.deleteWorkLog(l.id))}>✕</button>
        </div>
      ))}
    </section>
  );
}

const panel: React.CSSProperties = { border: `1px solid ${colors.border}`, borderRadius: 14, padding: "1rem 1.1rem", background: colors.surface, marginBottom: "1rem" };
const sectionLabel: React.CSSProperties = { fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: colors.inkMuted, marginBottom: 8 };
const muted: React.CSSProperties = { color: colors.inkMuted, fontSize: "0.88rem" };
const banner: React.CSSProperties = { background: colors.accentSoft, color: colors.accent, borderRadius: 10, padding: "0.65rem 0.9rem", fontSize: "0.85rem", fontWeight: 600, marginBottom: "1rem" };
const bigBtn: React.CSSProperties = { border: "none", borderRadius: 12, padding: "0.85rem 1.4rem", fontWeight: 800, fontSize: "1rem", color: "#fff", cursor: "pointer" };
const smallBtn: React.CSSProperties = { border: `1px solid ${colors.border}`, background: colors.surface, borderRadius: 10, padding: "0.5rem 0.9rem", fontWeight: 700, fontSize: "0.85rem", cursor: "pointer" };
const field: React.CSSProperties = { padding: "0.65rem 0.8rem", border: "1px solid #cbd5e1", borderRadius: 10, fontSize: "0.92rem", width: "100%" };
