-- Timetable and arrangements (owner's request, 2026-11-30).

-- The periods of a school day, in order, with breaks. Times are optional ('HH:MM' or '').
CREATE TABLE tt_periods (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  sort INTEGER NOT NULL,
  label TEXT NOT NULL,
  is_break INTEGER NOT NULL DEFAULT 0,
  starts TEXT NOT NULL DEFAULT '',
  ends TEXT NOT NULL DEFAULT ''
);
CREATE INDEX tt_periods_branch ON tt_periods (branch_id, sort);

-- One cell of the timetable. weekday 0 = every day; 1 (Monday) to 6 (Saturday) replaces the
-- every-day cell on that day. No subject and no teacher on a weekday = a free period that day.
CREATE TABLE tt_entries (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
  weekday INTEGER NOT NULL DEFAULT 0 CHECK (weekday BETWEEN 0 AND 6),
  period_id INTEGER NOT NULL REFERENCES tt_periods(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  subject TEXT NOT NULL DEFAULT '',
  staff_id INTEGER REFERENCES staff(id),
  staff2_id INTEGER REFERENCES staff(id),     -- a second teacher, e.g. Hindi / Sanskrit groups
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, weekday, period_id, section_id)
);
CREATE INDEX tt_entries_branch ON tt_entries (branch_id, session_id);

-- Who takes a class when its teacher is away on a date.
CREATE TABLE tt_arrangements (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,
  period_id INTEGER NOT NULL REFERENCES tt_periods(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  subject TEXT NOT NULL DEFAULT '',
  absent_staff_id INTEGER NOT NULL REFERENCES staff(id),
  substitute_staff_id INTEGER REFERENCES staff(id),   -- NULL = nobody yet (class left free)
  note TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE (date, period_id, section_id, absent_staff_id)
);
CREATE INDEX tt_arrangements_date ON tt_arrangements (branch_id, date);

-- Teachers marked away by hand for arrangements (before attendance is marked).
CREATE TABLE tt_away (
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  PRIMARY KEY (branch_id, date, staff_id)
);
