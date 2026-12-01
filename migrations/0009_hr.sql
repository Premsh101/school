-- Staff attendance, leave and salary (owner's request, 2026-11-30).
-- Days are counted in half-day units (2 = a full day), so nothing is a fraction.

-- Holidays per school. Sundays are always off and are not stored.
CREATE TABLE holidays (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,                 -- YYYY-MM-DD
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (branch_id, date)
);

CREATE TABLE leave_types (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,   -- CL, SL, LWP
  name TEXT NOT NULL,
  yearly_days INTEGER NOT NULL DEFAULT 0 CHECK (yearly_days >= 0),  -- per session; 0 = no limit
  paid INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1
);
INSERT INTO leave_types (code, name, yearly_days, paid) VALUES
  ('CL', 'Casual leave', 12, 1),
  ('SL', 'Sick leave', 6, 1),
  ('LWP', 'Leave without pay', 0, 0);

CREATE TABLE leave_requests (
  id INTEGER PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
  session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  half_day INTEGER NOT NULL DEFAULT 0,
  -- Whether the leave was paid, copied from the type when entered, so changing a leave type
  -- later never changes the pay of months gone by.
  paid INTEGER NOT NULL DEFAULT 1,
  units INTEGER NOT NULL CHECK (units > 0),   -- half-day units of working days
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  decided_by_name TEXT,
  decided_at TEXT,
  decision_note TEXT
);
CREATE INDEX leave_requests_staff ON leave_requests (staff_id, session_id);

CREATE TABLE staff_attendance (
  id INTEGER PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'half', 'leave', 'half_leave')),
  leave_request_id INTEGER REFERENCES leave_requests(id),
  marked_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE (staff_id, date)
);
CREATE INDEX staff_attendance_date ON staff_attendance (date);

-- The monthly salary of each staff member (whole rupees).
CREATE TABLE staff_pay (
  staff_id INTEGER PRIMARY KEY REFERENCES staff(id),
  monthly_salary INTEGER NOT NULL CHECK (monthly_salary >= 0),
  updated_at TEXT NOT NULL
);

-- Money given ahead of salary. Never deleted: cancelled with a reason.
CREATE TABLE salary_advances (
  id INTEGER PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT NOT NULL DEFAULT '',
  given_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  cancelled_at TEXT,
  cancelled_by_name TEXT,
  cancel_reason TEXT
);
CREATE INDEX salary_advances_staff ON salary_advances (staff_id);

-- One payslip per staff member per month. Never deleted: cancelled with a reason.
CREATE TABLE salary_slips (
  id INTEGER PRIMARY KEY,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  month TEXT NOT NULL,                        -- YYYY-MM
  monthly_salary INTEGER NOT NULL,
  days_in_month INTEGER NOT NULL,
  unpaid_units INTEGER NOT NULL DEFAULT 0,
  deduction INTEGER NOT NULL DEFAULT 0,
  advance_recovered INTEGER NOT NULL DEFAULT 0 CHECK (advance_recovered >= 0),
  other_deduction INTEGER NOT NULL DEFAULT 0 CHECK (other_deduction >= 0),
  bonus INTEGER NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  net INTEGER NOT NULL CHECK (net >= 0),
  paid_date TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('cash', 'upi', 'bank', 'cheque')),
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  paid_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  cancelled_at TEXT,
  cancelled_by_name TEXT,
  cancel_reason TEXT
);
CREATE UNIQUE INDEX salary_slips_month ON salary_slips (staff_id, month) WHERE cancelled_at IS NULL;
CREATE INDEX salary_slips_by_month ON salary_slips (month);
