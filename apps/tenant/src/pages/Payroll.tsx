import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type PayrollLine, type PayrollRun } from "../api";
import { Badge, btn, btnPrimary, card, colors, input, label, money, pageTitle, STATUS_COLORS, table, td, th } from "../ui";
import { formatMinutes } from "./MyDay";

const PAY_LABEL: Record<string, string> = { monthly: "/month", daily: "/day", hourly: "/hour" };

/**
 * Monthly payroll from the staff app's attendance: days and hours clocked ×
 * each person's pay terms (set on the Staff page). Adjust bonus/deductions on
 * the draft, then mark it paid — that posts the salaries to Accounting.
 */
export function PayrollPage() {
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [error, setError] = useState<string | null>(null);

  const load = () => api.payrollRuns().then((r) => { setRuns(r.runs); if (!selected && r.runs[0]) setSelected(r.runs[0].id); }).catch((e) => setError(String(e)));
  useEffect(() => { void load(); }, []);

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api.generatePayroll(period);
      setSelected(r.id);
      await load();
    } catch (err) { setError(String(err).includes("409") ? "Payroll for that month is already paid." : String(err)); }
  }

  return (
    <div>
      <h1 style={pageTitle}>Payroll</h1>
      <p style={{ color: colors.inkMuted, fontSize: "0.9rem", marginTop: "-0.75rem" }}>
        Built from attendance in the staff app and each person's pay on the <Link to="/staff">Staff</Link> page. Recalculate a draft any time before paying.
      </p>
      <form onSubmit={generate} style={{ ...card, display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap", marginBottom: "1.25rem" }}>
        <label style={label}>Month<input type="month" required value={period} onChange={(e) => setPeriod(e.target.value)} style={input} /></label>
        <button type="submit" style={btnPrimary}>{runs.some((r) => r.period === period) ? "Recalculate" : "Generate payroll"}</button>
        {error && <span style={{ color: colors.danger, fontSize: "0.85rem" }}>{error}</span>}
      </form>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: "1rem" }}>
        {runs.map((r) => (
          <button key={r.id} onClick={() => setSelected(r.id)} style={{ ...btn, background: selected === r.id ? colors.ink : "#fff", color: selected === r.id ? "#fff" : colors.ink }}>
            {new Date(r.period + "-15").toLocaleDateString([], { month: "short", year: "numeric" })} · {money(r.total)} {r.status === "paid" ? "✓" : ""}
          </button>
        ))}
      </div>
      {runs.length === 0 && <p style={{ color: colors.inkMuted }}>No payroll yet. Pick a month and generate it.</p>}
      {selected && <RunDetail id={selected} onChanged={load} onDeleted={() => { setSelected(null); void load(); }} />}
    </div>
  );
}

function RunDetail({ id, onChanged, onDeleted }: { id: string; onChanged: () => void; onDeleted: () => void }) {
  const [run, setRun] = useState<PayrollRun | null>(null);
  const [lines, setLines] = useState<PayrollLine[]>([]);
  const [method, setMethod] = useState<"bank_transfer" | "cash" | "card">("bank_transfer");
  const [note, setNote] = useState<string | null>(null);
  const load = () => api.payrollRun(id).then((r) => { setRun(r.run); setLines(r.lines); }).catch((e) => setNote(String(e)));
  useEffect(() => { void load(); }, [id]);
  if (!run) return <p role="status">Loading…</p>;
  const draft = run.status === "draft";

  async function saveLine(l: PayrollLine, patch: Partial<PayrollLine>) {
    await api.updatePayrollLine(run!.id, l.id, patch);
    await load();
    onChanged();
  }

  return (
    <section style={card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <h2 style={{ fontSize: "1.05rem", margin: 0 }}>
          {new Date(run.period + "-15").toLocaleDateString([], { month: "long", year: "numeric" })} <Badge color={STATUS_COLORS[run.status === "paid" ? "paid" : "draft"]}>{run.status}</Badge>
        </h2>
        <strong style={{ fontSize: "1.1rem" }}>{money(run.total)}</strong>
      </div>
      {note && <p style={{ color: colors.accent }}>{note}</p>}
      <table style={table}>
        <thead><tr><th style={th}>Staff</th><th style={th}>Pay</th><th style={th}>Days</th><th style={th}>Hours</th><th style={th}>Base</th><th style={th}>Bonus</th><th style={th}>Deductions</th><th style={th}>Net</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}>
              <td style={td}><Link to={`/staff/${l.staff_id}`} style={{ color: colors.accent, fontWeight: 600 }}>{l.staff_name}</Link></td>
              <td style={td}>{l.pay_rate ? `${l.pay_rate}${PAY_LABEL[l.pay_type] ?? ""}` : <Link to="/staff" style={{ color: colors.warn }}>Set pay</Link>}</td>
              <td style={td}>{l.days_worked}</td>
              <td style={td}>{formatMinutes(l.minutes_worked)}</td>
              <td style={td}>{draft ? <NumCell value={l.base_amount} onSave={(v) => saveLine(l, { base_amount: v })} /> : l.base_amount.toFixed(2)}</td>
              <td style={td}>{draft ? <NumCell value={l.bonus} onSave={(v) => saveLine(l, { bonus: v })} /> : l.bonus.toFixed(2)}</td>
              <td style={td}>{draft ? <NumCell value={l.deductions} onSave={(v) => saveLine(l, { deductions: v })} /> : l.deductions.toFixed(2)}</td>
              <td style={{ ...td, fontWeight: 700 }}>{l.net_amount.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {lines.length === 0 && <p style={{ color: colors.inkMuted }}>No active staff. Add crew on the Staff page.</p>}
      {draft ? (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
          <button style={{ ...btn, color: colors.danger }} onClick={async () => { if (confirm("Delete this draft payroll?")) { await api.deletePayroll(run.id); onDeleted(); } }}>Delete draft</button>
          <select aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)} style={input}>
            <option value="bank_transfer">Bank transfer / WPS</option><option value="cash">Cash</option><option value="card">Card</option>
          </select>
          <button style={btnPrimary} disabled={!lines.length} onClick={async () => {
            if (!confirm(`Mark ${money(run.total)} as paid? Salaries will be posted to Accounting and this payroll can't be edited after.`)) return;
            await api.payPayroll(run.id, { payment_method: method });
            setNote("Paid. Salaries posted to Accounting → Expenses.");
            await load(); onChanged();
          }}>Mark as paid</button>
        </div>
      ) : (
        <p style={{ fontSize: "0.85rem", color: colors.good, marginBottom: 0 }}>Paid {run.paid_at ? new Date(run.paid_at).toLocaleDateString() : ""} by {run.payment_method?.replace("_", " ")}. Posted to <Link to="/accounting">Accounting</Link>.</p>
      )}
    </section>
  );
}

function NumCell({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return <input aria-label="Amount" type="number" min={0} step="0.01" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = Number(v); if (!Number.isNaN(n) && n !== value) onSave(n); }} style={{ ...input, width: 90, padding: "0.35rem 0.5rem" }} />;
}
