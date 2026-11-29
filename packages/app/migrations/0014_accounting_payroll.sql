-- Business admin: accounting (expense ledger, P&L, VAT, cashbook) and staff
-- payroll built from attendance. See routes/accounting.ts, routes/payroll.ts.

-- Staff pay terms, used by payroll runs.
ALTER TABLE staff ADD COLUMN pay_type TEXT NOT NULL DEFAULT 'monthly'; -- monthly|daily|hourly
ALTER TABLE staff ADD COLUMN pay_rate REAL NOT NULL DEFAULT 0; -- per month / day / hour, tenant currency
ALTER TABLE staff ADD COLUMN joined_on TEXT; -- YYYY-MM-DD

-- The expenses table becomes the general expense ledger (it was per-job
-- materials only). Existing rows keep working: category falls back to kind.
ALTER TABLE expenses ADD COLUMN category TEXT; -- materials|payroll|rent|fuel|transport|utilities|marketing|equipment|vendor_bill|other
ALTER TABLE expenses ADD COLUMN expense_date TEXT; -- YYYY-MM-DD; NULL = use created_at
ALTER TABLE expenses ADD COLUMN vat_amount REAL NOT NULL DEFAULT 0; -- input VAT included in amount (reclaimable)
ALTER TABLE expenses ADD COLUMN payment_method TEXT; -- cash|card|bank_transfer
ALTER TABLE expenses ADD COLUMN vendor TEXT;
ALTER TABLE expenses ADD COLUMN staff_id TEXT;
ALTER TABLE expenses ADD COLUMN payroll_run_id TEXT;
ALTER TABLE expenses ADD COLUMN vendor_bill_id TEXT;
CREATE INDEX expenses_tenant_date_idx ON expenses(tenant_id, expense_date);

-- Monthly payroll: one run per period, one line per staff member.
CREATE TABLE payroll_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  period TEXT NOT NULL, -- YYYY-MM
  status TEXT NOT NULL DEFAULT 'draft', -- draft|paid
  total REAL NOT NULL DEFAULT 0,
  payment_method TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX payroll_runs_period_idx ON payroll_runs(tenant_id, period);

CREATE TABLE payroll_lines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  run_id TEXT NOT NULL REFERENCES payroll_runs(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  pay_type TEXT NOT NULL,
  pay_rate REAL NOT NULL,
  days_worked INTEGER NOT NULL DEFAULT 0,
  minutes_worked INTEGER NOT NULL DEFAULT 0,
  base_amount REAL NOT NULL DEFAULT 0,
  bonus REAL NOT NULL DEFAULT 0,
  deductions REAL NOT NULL DEFAULT 0,
  net_amount REAL NOT NULL DEFAULT 0,
  notes TEXT
);
CREATE INDEX payroll_lines_run_idx ON payroll_lines(run_id);
CREATE INDEX payroll_lines_staff_idx ON payroll_lines(tenant_id, staff_id);
