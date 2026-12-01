-- Teacher logins, class teachers and subject teachers (owner's request, 2026-12-01).

-- Roles on top of the main one: a teacher who also works the fee counter has role 'teacher'
-- and extra_roles 'accountant'. Comma-separated; checked in code (src/shared/permissions.ts).
ALTER TABLE users ADD COLUMN extra_roles TEXT NOT NULL DEFAULT '';

-- The class teacher of each class-section, per session.
CREATE TABLE class_teachers (
  session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  PRIMARY KEY (session_id, section_id)
);
CREATE INDEX class_teachers_staff ON class_teachers (staff_id, session_id);

-- Who teaches which subject in a class-section, per session (used to enter that subject's marks).
CREATE TABLE teacher_subjects (
  id INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  subject TEXT NOT NULL COLLATE NOCASE,
  staff_id INTEGER NOT NULL REFERENCES staff(id),
  UNIQUE (session_id, section_id, subject)
);
CREATE INDEX teacher_subjects_staff ON teacher_subjects (staff_id, session_id);
