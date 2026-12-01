-- Exams and marks (owner's request, 2026-11-30).
-- An exam belongs to one school and session. Each class has its own papers (subject, maximum
-- and pass marks) in an exam, and each student has one mark, or "absent", for a paper.
CREATE TABLE exams (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
  name TEXT NOT NULL COLLATE NOCASE,
  start_date TEXT,                    -- YYYY-MM-DD, optional
  created_at TEXT NOT NULL,
  UNIQUE (branch_id, session_id, name)
);

CREATE TABLE exam_papers (
  id INTEGER PRIMARY KEY,
  exam_id INTEGER NOT NULL REFERENCES exams(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  subject TEXT NOT NULL COLLATE NOCASE,
  max_marks INTEGER NOT NULL CHECK (max_marks > 0),
  pass_marks INTEGER NOT NULL CHECK (pass_marks >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (exam_id, class_id, subject)
);

CREATE TABLE exam_marks (
  paper_id INTEGER NOT NULL REFERENCES exam_papers(id),
  enrolment_id INTEGER NOT NULL REFERENCES enrolments(id),
  marks REAL,                         -- half marks allowed; NULL when absent
  absent INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (paper_id, enrolment_id)
);
CREATE INDEX exam_marks_enrolment ON exam_marks (enrolment_id);
