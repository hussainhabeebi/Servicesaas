-- Staff workforce app: daily attendance (clock in/out), work logs, and
-- customer routines (recurring per-customer checklists a crew member ticks
-- off on each visit day). All scoped by tenant_id like every other table.

-- One attendance row per staff member per work day (tenant-local date).
CREATE TABLE attendance (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  work_date TEXT NOT NULL, -- YYYY-MM-DD in the tenant's timezone
  clock_in_at TEXT NOT NULL,
  clock_in_lat REAL,
  clock_in_lng REAL,
  clock_out_at TEXT,
  clock_out_lat REAL,
  clock_out_lng REAL,
  notes TEXT,
  edited_by TEXT, -- tenant_users.id of an owner who corrected the times, null if untouched
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX attendance_staff_day_idx ON attendance(tenant_id, staff_id, work_date);
CREATE INDEX attendance_tenant_day_idx ON attendance(tenant_id, work_date);

-- Free-form log of what a staff member did, optionally tied to a customer/job.
CREATE TABLE work_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  log_date TEXT NOT NULL, -- YYYY-MM-DD in the tenant's timezone
  customer_id TEXT REFERENCES customers(id),
  booking_id TEXT REFERENCES bookings(id),
  description TEXT NOT NULL,
  minutes INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX work_logs_tenant_day_idx ON work_logs(tenant_id, log_date);
CREATE INDEX work_logs_staff_day_idx ON work_logs(tenant_id, staff_id, log_date);

-- A customer's standing routine: which days, which crew member, and the
-- checklist to do on each visit.
CREATE TABLE customer_routines (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  staff_id TEXT REFERENCES staff(id), -- null = any staff member may do it
  title TEXT NOT NULL,
  days_of_week TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]', -- JSON array, 0=Sunday .. 6=Saturday
  time_of_day TEXT, -- "08:30", optional
  checklist TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX customer_routines_tenant_idx ON customer_routines(tenant_id);
CREATE INDEX customer_routines_staff_idx ON customer_routines(tenant_id, staff_id);

-- One completion record per routine per day.
CREATE TABLE routine_completions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  routine_id TEXT NOT NULL REFERENCES customer_routines(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  service_date TEXT NOT NULL, -- YYYY-MM-DD in the tenant's timezone
  done_items TEXT NOT NULL DEFAULT '[]', -- JSON array of checklist items ticked
  notes TEXT,
  completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX routine_completions_day_idx ON routine_completions(tenant_id, routine_id, service_date);
CREATE INDEX routine_completions_tenant_day_idx ON routine_completions(tenant_id, service_date);
