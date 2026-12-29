-- Written by hand: Prisma's schema language has no CHECK constraints.
-- The database itself refuses impossible leave data, even if code has a bug.

-- A request ends on or after the day it starts, and covers at least one working day
ALTER TABLE "leave_requests"
  ADD CONSTRAINT "leave_requests_dates_ordered" CHECK ("end_date" >= "start_date"),
  ADD CONSTRAINT "leave_requests_days_positive" CHECK ("days" > 0);

-- A balance can never go negative or be overspent
ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_used_in_range" CHECK ("used" >= 0 AND "used" <= "total");

-- Allowances are not negative
ALTER TABLE "leave_types"
  ADD CONSTRAINT "leave_types_allowance_not_negative" CHECK ("yearly_allowance" >= 0);
