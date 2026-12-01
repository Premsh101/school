-- Staff check in and check out on the app (owner's request, 2026-12-01).
-- One row per person per day: when they checked in and out. Checking in also marks the day
-- present in staff_attendance if nobody has marked it yet.
CREATE TABLE staff_checkins (
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  date TEXT NOT NULL,                 -- YYYY-MM-DD, India time
  in_at TEXT NOT NULL,                -- ISO time (UTC)
  out_at TEXT,
  PRIMARY KEY (staff_id, date)
);
CREATE INDEX staff_checkins_date ON staff_checkins (date);
