-- Routine visits can be billed like completed jobs: when price_per_visit is
-- set, each routine completion adds one line to the customer's billing-cycle
-- invoice (lib/routine-billing.ts). NULL = routine is tracked but not charged.
ALTER TABLE customer_routines ADD COLUMN price_per_visit REAL;
-- Ledger key in service_completions for the charge, if any (format
-- "routine:<routine_id>:<service_date>"), so undo can find and reverse it.
ALTER TABLE routine_completions ADD COLUMN charge_key TEXT;
