import { useEffect, useState } from "react";
import { api, type Attendance, type Staff, type StaffDayStatus, type WorkLog } from "../api";
import { btn, card, colors, input, pageTitle, Pill, table, td, th } from "../ui";
import { formatMinutes, formatTime } from "./MyDay";

const today = () => new Date().toLocaleDateString("en-CA");
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA");

/** Converts an ISO instant to the value a <input type="datetime-local"> expects (viewer's local time). */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const STATUS_STYLE: Record<StaffDayStatus["status"], { label: string; bg: string; fg: string }> = {
  clocked_in: { label: "Working", bg: colors.goodSoft, fg: colors.good },
  clocked_out: { label: "Clocked out", bg: "#f1f5f9", fg: colors.inkMuted },
  absent: { label: "Not in", bg: colors.dangerSoft, fg: colors.danger },
};

/**
 * Owner view of the staff app: who's in today, attendance timesheets (with
 * corrections), and the work logs staff write from the field.
 */
export function AttendancePage() {
  const [day, setDay] = useState(today());
  const [board, setBoard] = useState<StaffDayStatus[] | null>(null);
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(today());
  const [staffFilter, setStaffFilter] = useState("");
  const [staff, setStaff] = useState<Staff[]>([]);
  const [rows, setRows] = useState<Attendance[]>([]);
  const [logs, setLogs] = useState<WorkLog[]>([]);
  const [editing, setEditing] = useState<Attendance | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBoard = () => api.attendanceDay(day).then((r) => setBoard(r.staff)).catch((e) => setError(String(e)));
  const loadRange = () => {
    const params = { from, to, staff_id: staffFilter || undefined };
    api.attendance(params).then((r) => setRows(r.attendance)).catch((e) => setError(String(e)));
    api.workLogs(params).then((r) => setLogs(r.workLogs)).catch((e) => setError(String(e)));
  };
  useEffect(() => { api.staff().then((r) => setStaff(r.staff)).catch(() => {}); }, []);
  useEffect(() => { void loadBoard(); }, [day]);
  useEffect(() => { loadRange(); }, [from, to, staffFilter]);

  // Per-staff totals for the selected range — a simple timesheet summary.
  const totals = new Map<string, { name: string; days: number; minutes: number }>();
  for (const r of rows) {
    const t = totals.get(r.staff_id) ?? { name: r.staff_name ?? "", days: 0, minutes: 0 };
    t.days += 1;
    t.minutes += r.worked_minutes;
    totals.set(r.staff_id, t);
  }

  const inCount = board?.filter((s) => s.status !== "absent").length ?? 0;

  return (
    <div>
      <h1 style={pageTitle}>Attendance & work logs</h1>
      {error && <p style={{ color: colors.danger }}>{error}</p>}

      <section style={{ ...card, marginBottom: "1.5rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
          <h2 style={{ fontSize: "1.05rem", margin: 0 }}>Who's in · {inCount}/{board?.length ?? 0}</h2>
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} style={input} aria-label="Day" />
        </div>
        {board && board.length === 0 && <p style={{ color: colors.inkMuted }}>No active staff yet. Add crew on the Team page to give them a login.</p>}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 10 }}>
          {board?.map((s) => {
            const st = STATUS_STYLE[s.status];
            return (
              <div key={s.id} style={{ border: `1px solid ${colors.border}`, borderLeft: `4px solid ${s.color}`, borderRadius: 10, padding: "0.7rem 0.8rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                  <strong>{s.name}</strong>
                  <Pill bg={st.bg} fg={st.fg}>{st.label}</Pill>
                </div>
                {s.attendance && (
                  <div style={{ fontSize: "0.8rem", color: colors.inkMuted, marginTop: 4 }}>
                    {formatTime(s.attendance.clock_in_at)} – {s.attendance.clock_out_at ? formatTime(s.attendance.clock_out_at) : "now"} · {formatMinutes(s.attendance.worked_minutes)}
                    {s.attendance.clock_in_lat != null && (
                      <> · <a href={`https://maps.google.com/?q=${s.attendance.clock_in_lat},${s.attendance.clock_in_lng}`} target="_blank" rel="noopener noreferrer">📍</a></>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end", marginBottom: "1rem" }}>
        <label style={lbl}>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={input} /></label>
        <label style={lbl}>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={input} /></label>
        <label style={lbl}>Staff
          <select value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)} style={input}>
            <option value="">Everyone</option>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>

      {totals.size > 0 && (
        <section style={{ ...card, marginBottom: "1.5rem" }}>
          <h2 style={{ fontSize: "1.05rem", marginTop: 0 }}>Timesheet summary</h2>
          <table style={table}>
            <thead><tr><th style={th}>Staff</th><th style={th}>Days</th><th style={th}>Hours</th></tr></thead>
            <tbody>
              {[...totals.entries()].map(([id, t]) => (
                <tr key={id}><td style={td}>{t.name}</td><td style={td}>{t.days}</td><td style={td}>{formatMinutes(t.minutes)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section style={{ ...card, marginBottom: "1.5rem" }}>
        <h2 style={{ fontSize: "1.05rem", marginTop: 0 }}>Attendance records</h2>
        {rows.length === 0 ? <p style={{ color: colors.inkMuted }}>No attendance in this range.</p> : (
          <table style={table}>
            <thead><tr><th style={th}>Date</th><th style={th}>Staff</th><th style={th}>In</th><th style={th}>Out</th><th style={th}>Hours</th><th style={th}>Notes</th><th style={th}></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={td}>{r.work_date}</td>
                  <td style={td}>{r.staff_name}</td>
                  <td style={td}>{formatTime(r.clock_in_at)}</td>
                  <td style={td}>{r.clock_out_at ? formatTime(r.clock_out_at) : <span style={{ color: colors.warn, fontWeight: 600 }}>Open</span>}</td>
                  <td style={td}>{formatMinutes(r.worked_minutes)}{r.edited_by ? <span title="Corrected by owner"> ✎</span> : null}</td>
                  <td style={{ ...td, maxWidth: 220, whiteSpace: "pre-wrap" }}>{r.notes}</td>
                  <td style={td}><button style={btn} onClick={() => setEditing(r)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section style={card}>
        <h2 style={{ fontSize: "1.05rem", marginTop: 0 }}>Work logs</h2>
        {logs.length === 0 ? <p style={{ color: colors.inkMuted }}>No work logged in this range.</p> : (
          <table style={table}>
            <thead><tr><th style={th}>When</th><th style={th}>Staff</th><th style={th}>Customer</th><th style={th}>Work done</th><th style={th}>Time</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td style={td}>{l.log_date} {formatTime(l.created_at)}</td>
                  <td style={td}>{l.staff_name}</td>
                  <td style={td}>{l.customer_name ?? "—"}</td>
                  <td style={{ ...td, whiteSpace: "pre-wrap" }}>{l.description}</td>
                  <td style={td}>{l.minutes ? formatMinutes(l.minutes) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {editing && <EditAttendance row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); loadRange(); void loadBoard(); }} />}
    </div>
  );
}

function EditAttendance({ row, onClose, onSaved }: { row: Attendance; onClose: () => void; onSaved: () => void }) {
  const [clockIn, setClockIn] = useState(toLocalInput(row.clock_in_at));
  const [clockOut, setClockOut] = useState(toLocalInput(row.clock_out_at));
  const [notes, setNotes] = useState(row.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.editAttendance(row.id, {
        clock_in_at: new Date(clockIn).toISOString(),
        clock_out_at: clockOut ? new Date(clockOut).toISOString() : null,
        notes: notes || null,
      });
      onSaved();
    } catch (err) {
      setError(String(err));
    }
  }

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100, padding: 16 }}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={save} style={{ ...card, width: "100%", maxWidth: 400, display: "flex", flexDirection: "column", gap: 10 }}>
        <h2 style={{ fontSize: "1.05rem", margin: 0 }}>Correct attendance · {row.staff_name} · {row.work_date}</h2>
        <label style={lbl}>Clock in<input required type="datetime-local" value={clockIn} onChange={(e) => setClockIn(e.target.value)} style={input} /></label>
        <label style={lbl}>Clock out<input type="datetime-local" value={clockOut} onChange={(e) => setClockOut(e.target.value)} style={input} /></label>
        <label style={lbl}>Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} style={{ ...input, fontFamily: "inherit" }} /></label>
        {error && <p style={{ color: colors.danger, margin: 0, fontSize: "0.85rem" }}>{error}</p>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" style={btn} onClick={onClose}>Cancel</button>
          <button type="submit" style={{ ...btn, background: colors.accent, color: "#fff", border: "none" }}>Save</button>
        </div>
      </form>
    </div>
  );
}

const lbl: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 4, fontSize: "0.8rem", fontWeight: 600 };
