-- Student attendance (owner's request, 2026-11-30).
-- A class-section is "marked" for a day by a row in att_days. Everyone is present unless they
-- have a row in att_marks for that day, so only the exceptions are stored.
CREATE TABLE att_days (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  date TEXT NOT NULL,                 -- YYYY-MM-DD
  marked_by_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE (section_id, date)
);
CREATE INDEX att_days_date ON att_days (branch_id, date);

CREATE TABLE att_marks (
  id INTEGER PRIMARY KEY,
  day_id INTEGER NOT NULL REFERENCES att_days(id),
  enrolment_id INTEGER NOT NULL REFERENCES enrolments(id),
  status TEXT NOT NULL CHECK (status IN ('absent', 'late', 'half', 'leave')),
  UNIQUE (day_id, enrolment_id)
);
CREATE INDEX att_marks_enrolment ON att_marks (enrolment_id);
