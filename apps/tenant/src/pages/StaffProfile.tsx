import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type StaffProfile } from "../api";
import { Badge, card, colors, input, money, pageTitle, StatCard, table, td, th } from "../ui";
import { formatMinutes, formatTime } from "./MyDay";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** One crew member: what they did this month in the staff app, their customers and routines, login, and pay history. */
export function StaffProfilePage() {
  const { id } = useParams();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [p, setP] = useState<StaffProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (id) api.staffProfile(id, month).then(setP).catch((e) => setError(String(e))); }, [id, month]);

  if (error) return <p style={{ color: colors.danger }}>{error}</p>;
  if (!p) return <p role="status">Loading…</p>;
  const s = p.staff;

  return (
    <div>
      <Link to="/staff" style={{ fontSize: "0.85rem", color: colors.accent }}>← Staff</Link>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "flex-start", margin: "0.5rem 0 1rem" }}>
        <div>
          <h1 style={{ ...pageTitle, marginBottom: 2 }}>
            <span style={{ display: "inline-block", width: 12, height: 12, borderRadius: 99, background: s.color, marginRight: 8 }} />{s.name}
          </h1>
          <div style={{ color: colors.inkMuted, fontSize: "0.9rem" }}>
            {s.role} · {s.phone ?? s.email ?? "no contact"} · {s.pay_rate ? `${money(s.pay_rate)} / ${s.pay_type === "monthly" ? "month" : s.pay_type === "daily" ? "day" : "hour"}` : "pay not set"}
            {s.joined_on ? ` · joined ${s.joined_on}` : ""}
          </div>
          <div style={{ marginTop: 6 }}>
            <Badge color={s.active ? "#16a34a" : "#6b7280"}>{s.active ? "active" : "inactive"}</Badge>{" "}
            {p.login ? <Badge color={p.login.active ? "#036f71" : "#6b7280"}>staff app login: {p.login.phone ?? p.login.email}</Badge> : <Link to="/team" style={{ fontSize: "0.8rem", color: colors.warn }}>No staff-app login · create one on Team</Link>}
          </div>
        </div>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} style={input} aria-label="Month" />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(140px, 100%), 1fr))", gap: 10, marginBottom: "1.25rem" }}>
        <StatCard label="Days worked" value={String(p.stats.daysWorked)} />
        <StatCard label="Hours" value={formatMinutes(p.stats.minutesWorked)} />
        <StatCard label="Jobs completed" value={String(p.stats.jobsCompleted)} />
        <StatCard label="Routine visits" value={String(p.stats.routineVisits)} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))", gap: "1rem" }}>
        <section style={card}>
          <h2 style={h2}>Attendance</h2>
          {p.attendance.length === 0 ? <p style={muted}>No attendance this month.</p> : (
            <table style={table}>
              <thead><tr><th style={th}>Date</th><th style={th}>In</th><th style={th}>Out</th></tr></thead>
              <tbody>{p.attendance.map((a) => <tr key={a.id}><td style={td}>{a.work_date}</td><td style={td}>{formatTime(a.clock_in_at)}</td><td style={td}>{a.clock_out_at ? formatTime(a.clock_out_at) : <span style={{ color: colors.warn }}>Open</span>}</td></tr>)}</tbody>
            </table>
          )}
          <Link to="/attendance" style={{ fontSize: "0.85rem", color: colors.accent }}>All attendance →</Link>
        </section>

        <section style={card}>
          <h2 style={h2}>Customer routines</h2>
          {p.routines.length === 0 ? <p style={muted}>No routines assigned.</p> : p.routines.map((r) => (
            <div key={r.id} style={{ padding: "0.4rem 0", borderBottom: `1px solid ${colors.border}` }}>
              <strong>{r.customer_name}</strong> · {r.title}
              <div style={{ fontSize: "0.8rem", color: colors.inkMuted }}>{r.days_of_week.length === 7 ? "Every day" : r.days_of_week.map((d) => DAYS[d]).join(", ")}{r.time_of_day ? ` · ${r.time_of_day}` : ""}</div>
            </div>
          ))}
        </section>

        <section style={card}>
          <h2 style={h2}>Work log</h2>
          {p.workLogs.length === 0 ? <p style={muted}>Nothing logged this month.</p> : p.workLogs.map((l) => (
            <div key={l.id} style={{ padding: "0.4rem 0", borderBottom: `1px solid ${colors.border}`, fontSize: "0.88rem" }}>
              {l.description}
              <div style={{ fontSize: "0.75rem", color: colors.inkMuted }}>{l.log_date}{l.customer_name ? ` · ${l.customer_name}` : ""}{l.minutes ? ` · ${formatMinutes(l.minutes)}` : ""}</div>
            </div>
          ))}
        </section>

        <section style={card}>
          <h2 style={h2}>Pay history</h2>
          {p.payroll.length === 0 ? <p style={muted}>No payroll yet.</p> : (
            <table style={table}>
              <thead><tr><th style={th}>Month</th><th style={th}>Days</th><th style={th}>Net</th><th style={th}></th></tr></thead>
              <tbody>{p.payroll.map((r) => <tr key={r.period}><td style={td}>{r.period}</td><td style={td}>{r.days_worked}</td><td style={td}>{money(r.net_amount)}</td><td style={td}><Badge color={r.status === "paid" ? "#16a34a" : "#6b7280"}>{r.status}</Badge></td></tr>)}</tbody>
            </table>
          )}
          <Link to="/payroll" style={{ fontSize: "0.85rem", color: colors.accent }}>Payroll →</Link>
        </section>
      </div>
    </div>
  );
}

const h2: React.CSSProperties = { fontSize: "1.05rem", marginTop: 0 };
const muted: React.CSSProperties = { color: colors.inkMuted, fontSize: "0.88rem" };
