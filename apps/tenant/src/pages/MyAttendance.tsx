import { useEffect, useState } from "react";
import { api, type Attendance } from "../api";
import { colors, pageTitle, table, td, th } from "../ui";
import { formatMinutes, formatTime } from "./MyDay";

function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** A staff member's own attendance for a month: days worked and total hours. */
export function MyAttendancePage() {
  const [month, setMonth] = useState(new Date().toLocaleDateString("en-CA").slice(0, 7));
  const [rows, setRows] = useState<Attendance[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRows(null);
    api.myAttendance(monthRange(month)).then((r) => setRows(r.attendance)).catch((e) => setError(String(e)));
  }, [month]);

  const total = (rows ?? []).reduce((s, r) => s + r.worked_minutes, 0);

  return (
    <div style={{ maxWidth: 720 }}>
      <h1 style={pageTitle}>My attendance</h1>
      <label style={{ fontSize: "0.85rem", fontWeight: 600 }}>
        Month{" "}
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={{ padding: 10, border: "1px solid #cbd5e1", borderRadius: 10 }} />
      </label>
      {error && <p style={{ color: colors.danger }}>{error}</p>}
      {!rows && !error && <p role="status">Loading…</p>}
      {rows && (
        <>
          <div style={{ display: "flex", gap: 12, margin: "1rem 0" }}>
            <Stat label="Days worked" value={String(rows.length)} />
            <Stat label="Total hours" value={formatMinutes(total)} />
          </div>
          {rows.length === 0 ? (
            <p style={{ color: colors.inkMuted }}>No attendance recorded this month.</p>
          ) : (
            <table style={table}>
              <thead>
                <tr><th style={th}>Date</th><th style={th}>In</th><th style={th}>Out</th><th style={th}>Hours</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td style={td}>{new Date(r.work_date + "T12:00:00").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</td>
                    <td style={td}>{formatTime(r.clock_in_at)}</td>
                    <td style={td}>{r.clock_out_at ? formatTime(r.clock_out_at) : <span style={{ color: colors.warn }}>Open</span>}</td>
                    <td style={td}>{formatMinutes(r.worked_minutes)}{r.edited_by ? " ✎" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ flex: 1, border: `1px solid ${colors.border}`, borderRadius: 12, padding: "0.8rem 1rem", background: colors.surface }}>
      <div style={{ fontSize: "0.72rem", color: colors.inkMuted, fontWeight: 700, textTransform: "uppercase" }}>{label}</div>
      <div style={{ fontSize: "1.3rem", fontWeight: 800 }}>{value}</div>
    </div>
  );
}
