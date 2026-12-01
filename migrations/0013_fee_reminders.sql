-- Fee reminders on WhatsApp and by phone (owner's request, 2026-11-30).
-- The office sends each reminder from its own phone (free); this table records who was reminded,
-- when, how, and for calls what the parent said, so nobody is reminded twice for the same round.
CREATE TABLE fee_reminders (
  id INTEGER PRIMARY KEY,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  session_id INTEGER NOT NULL REFERENCES academic_sessions(id),
  enrolment_id INTEGER NOT NULL REFERENCES enrolments(id),
  month TEXT NOT NULL,                -- YYYY-MM: the month whose fee the round is about
  stage TEXT NOT NULL CHECK (stage IN ('before', 'due', 'after')),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'call')),
  outcome TEXT NOT NULL DEFAULT '',   -- calls only: will_pay, no_answer, busy, wrong_number, other
  promised_date TEXT,                 -- YYYY-MM-DD, when the parent said they will pay
  note TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL,            -- rupees due when reminded
  by_user_id INTEGER REFERENCES users(id),
  by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX fee_reminders_round ON fee_reminders (enrolment_id, month, stage);
CREATE INDEX fee_reminders_date ON fee_reminders (branch_id, created_at);
