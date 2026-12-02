# Decisions

Short, dated notes on technical choices. Newest first.

## 2026-11-20 — New look, logo, dashboards and reports

**Owner's request:** use the school logo, make the interface "ultra modern", and give the
dashboard proper graphs, filters and reports.

- **Logo.** The photo of the medal was cut out to a transparent circle and saved in the sizes
  browsers and phones need (`public/`): favicon, home-screen icon, an Android maskable icon on
  navy, and a 20 KB WebP for the app itself. It is the default logo everywhere; a logo
  uploaded in Settings still replaces it.
- **Look.** The v1 purple gave way to the blue of the logo, with a navy sidebar, a glass top
  bar and a floating bottom bar on phones. Plus Jakarta Sans for Latin text, Mukta kept as the
  fallback so Hindi still renders well. All colours remain tokens with light and dark sets.
- **Charts without a library.** Five small SVG components (area, bars with a target, donut,
  stacked bars, sparkline) instead of a chart package: about 10 KB instead of about 100 KB,
  and they follow our tokens and dark mode exactly. Series colours are the validated
  reference palette (blue, orange, aqua, yellow); checked with the palette validator, and
  because aqua and yellow are faint on white, every chart shows a legend with values and can
  switch to a table.
- **Dashboard filters live in the address** (`/fees?period=month&mode=cash`), so a filtered
  view can be bookmarked or sent. The money position is always as of today; the period only
  decides which collections are counted.
- **"Due by month"** counts students still studying; one-time charges fall in the first month.
  Said under the chart.
- **One Reports page** for every module. Each module lists its reports in its web manifest
  (`reports`), so attendance and others can add theirs later. Student reports (list, class
  strength, students who left) are new.

## 2026-12-01 — Every user journey walked through on a fresh database

Each role was walked through end to end at phone width on a database with only the migrations (as
the live site starts): admin's first day (new password, staff, students, fee collection, logins,
class teachers, exam, timetable, salary, reports, backup), the teacher's first sign-in by phone
(check in, attendance, marks, fee list, leave), management approving the leave, and the accountant at
the counter. No errors, dead ends or sideways scrolling. Smoothed on the way:

- **Getting started** on the admin's home page for a new school: staff, logins, students, class
  teachers, fee chart, each a link; it goes away when done or when hidden.
- A new student with no roll number typed gets the next one in the section (teachers' lists and
  marks entry go by roll number); it can still be changed.
- A new login starts with the school being worked in ticked (saving used to fail until one was).
- Date boxes no longer push past their column on narrow phones; "1 student" wording.

## 2026-12-01 — Subject teachers mark attendance too

Owner's request: a subject teacher marks attendance and enters marks in the classes they teach.
Attendance is still one register per class per day, so whoever marks last (class teacher or a subject
teacher, on the day itself) is the day's record, with their name shown. Fee reminders stay with the
class teacher. Subject teachers can now be set from the teacher as well (Class teachers → By teacher).

## 2026-12-01 — Review of the teacher features

An independent review found no way for a teacher to reach another class's or person's data, and
these bugs, all fixed with tests:

- From the 1st to the 17th the class teacher's fee list showed this month's fee (due on the 20th)
  as late; it now lists only those late in the current round, and a reminder for someone who is not
  late is refused.
- A teacher moved to another school kept the old school's classes; a teacher's classes now count
  only in their own staff member's school.
- A teacher login must be for someone on the staff and include that person's school.
- My leave counts requests still waiting against what is left (as the server already did).
- Checking in after the office marked the person absent is refused with a clear message.
- Editing an older login named like a phone number no longer renames it; wrong sign-in attempts
  count against the login actually found.
- The Logins page lists staff of every school for the admin.
- The arrangement and workload reports are for the office (`timetable.arrange`); a teacher sees
  their own day on My class.

## 2026-12-01 — Teacher features: gaps closed

Checked the teacher features against the brief before going live. Added: a comment when leave is
approved or rejected (the brief's "approve or reject with comment"), shown to the teacher in My
leave; **My periods today** on My class, so a teacher sees the classes they must cover for an absent
colleague (`GET /api/timetable/mine`, read only, the login's own staff member).

## 2026-12-01 — Check in and out, a teacher's own payslips and holidays

Owner's request: teachers mark their arrival and leaving on the app, and see their payslips, leave
and holidays; admin and management approve or reject leave.

- **Check-in is a time, not a location.** Times are stored per person per day; checking in marks the
  day present only if it is unmarked, so the office and approved leave keep the last word. Checking
  where the phone is would need the browser's location and a stored school position; left out
  until the owner wants it.
- Own data goes through `/api/hr/me/*`, which looks up the login's own staff member, so nobody can
  ask for another person's payslip by number.
- Approving and rejecting leave was already there for admin and management; a home tile now shows
  how many requests wait.

## 2026-12-01 — Teacher logins

Owner's request: teachers sign in with their phone number (first password from the admin, who can
reset it); the admin assigns classes and class teachers; a teacher may also be given the accountant
role; the class teacher sees the class's fee dues and reminds parents on WhatsApp and by phone.

- **Roles stay in code.** A fourth role, `teacher`, and a new column `users.extra_roles` for a role
  on top (only accountant, only for a teacher). `can()` takes the list of roles.
- **Scope by permission source.** A permission held only through the teacher role is limited to the
  teacher's classes (class teacher, or subject teacher for marks); the same permission from another
  role keeps that role's reach. So a teacher-accountant collects fees in the whole school but marks
  attendance only for their own class. One helper, `sectionLimit()`, used by attendance, marks and
  fee reminders; tests cover each.
- **Class and subject teachers are set per session**, explicitly (More → Class teachers), not read
  from the timetable, which may be incomplete; the timetable stays the place for periods.
- **Teachers mark attendance for today only** (the brief's "lock after a set time; principal can
  edit"): earlier days are for management and the admin.
- **Phone numbers as usernames** are stored as ten digits and read the same way at sign-in, however
  they are typed.
- Only the admin links a login to a staff member (management could otherwise hand a teacher's classes
  to another login).
- Reports open for anyone with at least one report group (a teacher sees attendance reports of their
  own classes).

## 2026-12-01 — Fee reminders on WhatsApp and by phone

Owner's request: WhatsApp reminders 2 days before, on the day and 2 days after the fee date, and
recorded calls, "free or very minimal". The owner did not answer which date or which way, so:

- **Due date = the 20th**, the day the late fee starts from; rounds on the 18th, 20th and 22nd.
  Each round's list stays open until the next one, so a missed day is not lost.
- **Click-to-chat (`wa.me`) from the office phone**, free and with no secret to store. The paid
  WhatsApp Business API would send by itself, but costs per message and needs a stored token; it
  can be added later behind `wrangler secret` if the owner wants it.
- **No automatic recorded calls**: every provider charges per minute. A one-tap call with a
  log of what the parent said covers the follow-up for free.
- Messages are Hindi first, then English, built in one pure function with tests.
- Teacher names and the timetable photo are still not loaded: parts of the handwriting are
  unclear, so they are entered in Staff and Timetable rather than guessed.

## 2026-11-30 — Exams and marks (module `marks`)

Owner's request: "students marks". The owner has not yet said how the school grades, so:

- **Subjects are per class per exam**, with full and pass marks, not a fixed school-wide list;
  a new exam offers the class's last set. Marks may be whole or half (stored as a number, not
  money).
- **Pass = every subject at or above its pass marks**; absent fails that subject and counts 0.
  Grades follow the common nine-point bands (A1 91+ ... D 33+, E below). Rank is within the
  class-section among those who passed. All of it is one pure module, so the school's own
  rule (for example grace marks, or pass on the total) is a small change.
- **Results are worked out when read**, never stored, so a corrected mark changes total, grade
  and rank everywhere at once. A class's sheet is 5 queries in one batch.
- Results have their own page with Excel and print rather than the general Reports page,
  because they need an exam to be chosen first.

## 2026-11-30 — Review of the staff, timetable and attendance modules

Two independent reviews (server, screens) found real bugs; all fixed, the server ones with tests.

- Server: an advance could be taken back twice by two payslips saved together; a person made
  inactive lost their last month's pay row; a holiday added after leave, or a leave type
  switched between paid and unpaid, changed past pay (the paid flag is now kept on each leave
  request); arrangements stayed after the timetable changed; days before the joining date were
  paid; weekday exceptions were left behind when the every-day entry changed; a period with
  classes could be turned into a break.
- Screens: the school picker now follows the top bar; the advance to take back follows what is
  owed; a clash warning is cleared when the choice changes; the timetable prints whole;
  `Button` keeps a class passed to it; an emptied date box is ignored; a reason field replaces
  the browser prompt when cancelling an advance.
- The local browser-check script now builds the app first; before that it could run against an
  old build.

## 2026-11-30 — Student attendance (module `attendance`)

- **Exceptions only.** One `att_days` row per class per day says the class was marked; `att_marks`
  holds only students who were not simply present. About 1,000 students × 250 days would be 250,000
  rows a year if every student had a row; this way it is a few thousand, well inside the free
  plan's daily read and write limits. Percentages count marked days minus exception rows.
- Days off come from the staff module's `dayOffName`, so one holiday list serves both.
- Tap-to-cycle (Present → Absent → Late → Half day → Leave) instead of five buttons a row, which
  do not fit 360 px; Absent is one tap because it is the usual change.

## 2026-11-30 — Timetable and arrangements (module `timetable`)

**Owner's request** ("next module"). Defaults are in `docs/modules/timetable.md`.

- **Weekday 0 = every day**, with per-weekday overrides resolved in one pure function
  (`resolveDay`). The owner's printed timetable has no weekdays, so the common case is one entry per
  cell; a different Saturday costs only the cells that differ.
- **Clashes are a warning, not a rule**, because the printed sheet shows one teacher with two
  classes in a period (combined classes).
- **Who is away comes from the staff module** through two functions exported by its service
  (`staffAwayOn`, `dayOffName`); the timetable never reads or writes its tables directly. `tt_away`
  holds teachers added by hand, so arrangements can be made before attendance is marked.
- The arrangement route recomputes the day on the server and refuses a substitute who is no longer
  free, so two people arranging at once cannot give one teacher two classes in a period.
- Subjects in cells are text, not ids of the core `subjects` table (which only feeds suggestions):
  the sheet uses combined names such as "Hin/Sans".

## 2026-11-30 — Staff attendance, leave and salary (module `hr`)

**Owner's request** ("start building", order: staff salary and leave, then timetable and
arrangements, then student marks and attendance, then WhatsApp fee reminders, then calls). The
six planning questions were not answered, so the defaults in `docs/modules/hr.md` were chosen.

- **One module, not three.** The brief had staff attendance in phase 2 and leave in phase 4; salary
  needs both, so they ship together as `hr`. Student attendance will be its own module.
- **Half-day units** (2 = a day) for leave and unpaid days keep everything an integer.
- **Leave writes attendance rows** on approval, so the register, salary and (later) timetable
  arrangements read one table. Unpaid days are derived from that table at pay time
  (`unpaidUnitsSql`, checked against the pure `unpaidUnits()` in a test) and frozen on the payslip.
- **A paid month is closed for that person** rather than re-opening payslips automatically.
- **No teacher role yet**: the office enters everything. A teacher role can be added when student
  attendance and marks need it (roles are checked in code).
- Report definitions can now carry their own permission (salary reports are admin only) and a
  Month filter.
- The staff names read from the owner's register photos were **not** loaded into the database: the
  handwriting is uncertain. The list is given to the owner to confirm; staff are added under Staff.

## 2026-11-29 — Transport without a rate card; audit fixes

Three independent reviews (sign-in and access, money and data logic, the web app) were read and
every finding checked in code before it was fixed. **Fixed:**

- _Restore takeover:_ with no logins, anyone could call restore and load their own admin. A restore
  now remembers the admin who started it (`restore_token_owner`, in the existing settings key
  family that backups and restores already skip) and can be resumed only with that login, with
  a try limit. Database error text is no longer returned by the restore.
- _Sign-in lockout:_ the 5-per-username rule let anyone lock the admin out. Now 5 per (username, place),
  20 per username overall, 30 per place. Unknown usernames are hashed too, so the reply time
  does not reveal which usernames exist.
- _Counter:_ a discount with no payment (my new feature) cleared dues for nothing and needed
  no permission; it now needs `fees.waive`. A receipt can be dated 7 days back by an accountant, not
  before the session. The late fee on a receipt is capped by what was owed on its date (a receipt dated
  in April for an overdue student collected ₹4,650 of late fee that was never owed), and checked inside
  the insert so two receipts at once cannot both take it.
- _Double receipts:_ a form now carries a one-time id (migration 0008), so a repeated save returns the
  first receipt.
- _Class change:_ changing a class, school or new/old left the old class's fees in place; the fees
  are now set up again (module hook `onEnrolmentPlaceChange`) or the change is refused once money has moved.
- Discounts report ignored transport for all months but one; "Cancelled on" used the UTC date; a blank
  New/Old in an import silently charged new-admission fees; roll-number and admission-number races
  were server errors; fee sync crashed on a bad body; a last-admin check; staff pages showed the
  username of a linked login to everyone; unknown /api addresses returned the web page with status 200.
- _Web:_ CSV files could run formulas in Excel (text cells starting `= + - @` are now written as text);
  no security headers (CSP, frame-ancestors, nosniff in `public/_headers`; `no-store` on every
  API answer); lists from another school or the previous person could show for a moment after a school
  switch or a 401 (the cache is emptied).
  **Not changed, for the owner to decide:**
- The first logins `admin@sps.com` / `admin@123` and `manager@sps.com` / `manager@123` are in the repository
  (owner's choice). Until each is used once, anyone who knows the address and the password can set a new
  one and take the login. Sign in to both and set your own passwords, or switch the manager login off.
- Accountants can edit a student's fees and give discounts while collecting (documented earlier, logged in the
  activity log). Taking `fees.edit` away from them, or capping counter discounts, is a policy choice.
- Passwords use PBKDF2 with 20,000 rounds (the free plan's 10 ms CPU limit); a backup file contains the
  password hashes and should be kept private.

**Owner's request:** no rate card for transport; it is a fee like the others, 0 a month by default
and changed per student. Source and destination stay, as two text boxes on the student's fees.
The route list (API, page, menu entry) was removed; the table `transport_routes` and the column
`student_fees.transport_route_id` stay in the schema, unused, because migration 0007 may already
have run and a migration must not be edited (they are still in the backup list so a backup
stays complete).

## 2026-11-27 — Late fee, transport, previous dues, cancelled registrations, report periods

**Owner's requests** (answers to the questions asked first): cancel the _student's registration_;
transport routes set by the admin; late fee with **no cap**; a period on **every** report.

- **Late fee is derived, not stored per month.** `lateFee()` in `src/shared/fees.ts` works out,
  from the student's receipts in date order, the day each month was fully paid under the
  oldest-first rule, then counts days after the 20th. What is stored is the running totals
  (`late_fee_paid`, `late_fee_waived`) and, on each receipt, the part that was a late fee
  (`receipts.late_fee`). Cancelling a receipt therefore brings the late fee back by itself.
  Lists (collect, pending, class-wise pending) compute it for the rows shown (`lateFeesFor`);
  the SQL position used by dashboards is unchanged, so dashboard "overdue" does not include late
  fees. A late fee was not made a "charge type" because it depends on payment dates.
- **Months before the student joined carry no late fee** (their 20th is before the enrolment date,
  India time). Otherwise a student admitted in September would owe ₹5 × 150 days for April. The same
  applies to students imported mid-year: months before the import carry none. Say if this should change.
- `receipts.amount` stays "money received" (cash tally, day-wise report), late fee included;
  `student_fees.paid` stays "money received for fees", so fee maths and `positionSql()` did not change.
- **Previous dues** and **transport** are two more charge types in `items` (nine now). Previous
  dues are one-time and first in the clearing order; transport is "monthly-kind" (`MONTHLY_TYPES`),
  added to the month's amount, so the month boxes, due-today and quick buttons needed no new rules.
  `loadStudentFees` fills the two in (at 0) for plans saved before they existed. Transport routes
  are per school; a student keeps a copy of start and end, so editing a route changes nobody's fee.
- **Overall discount while paying** reuses the receipt's counter discount fields; a new input
  `discount_basis` ('total' or 'payment') decides what the % is taken of and whether the discount is
  inside or on top of the money taken. Default stays 'payment', so older behaviour and tests are unchanged.
- **Cancelling a registration** sets the class record to `left` and adds `cancelled_at`,
  `cancel_reason`, `cancelled_by_name` (a CHECK on `enrolments.status` cannot be changed without
  rebuilding the table). Everything that already treats `left` correctly (no more fees, lists,
  late fee) therefore works with no change.
- **Reports:** the period is just `from`/`to`. Reports not about dates ignore it when empty, and add
  "Collected in period" when set, so existing links and downloads are unchanged.
- Migration 0007 adds the columns and tables; 0006 (Demo School) runs before it, which is fine
  because every new column has a default.
- Local demo seed: student ids now start at 1000 so `npm run seed` no longer clashes with the Demo
  School's students (it failed on a freshly migrated database after migration 0006).
- Months boxes on the student fee page no longer push the page sideways at 360 px.

## 2026-11-20 — Demo School on the live site; easier sign-out

**Owner's request:** demo data on the live site, but not counted in "All schools".

- `branches.is_demo` (migration 0005). For "All schools" the server now builds the scope as
  the list of non-demo schools, so every query that already used `scopeSql()`/`assertBranch()`
  leaves demo schools out with no other change. A demo school is opened by choosing it at
  sign-in or in the switcher. The admin can mark any school as demo or real under Branches.
- Migration 0006 loads the Demo School (code `DEMO`): Kamalganj's fee chart, 45 students in
  every class, 5 staff, discounts and 246 receipts (2 cancelled) from April to 20 Nov 2026.
  It is generated by `seed/demo/build.sh`, which enters the fees through the API so every
  money rule is the real one, then exports rows with ids replaced by lookups (admission
  number, school code, session name), so it loads beside any real data. It loads only when
  `admin@sps.com` and session 2026-27 exist and no school is coded DEMO yet.
- Receipts are never deleted, so the demo receipts stay; they have their own numbers
  (`DEMO-00001` ...) and never touch the real schools' numbering. Closing the school hides it.
- A backup can still be restored while only demo students exist (they do not count as live
  data); a restore replaces everything, the Demo School included.
- Sign out is now in the sidebar and on the More page, and always returns to the sign-in
  screen even if the network call fails. The "left" figures no longer use the sign-out icon.

## 2026-11-20 — A management login on the live site

**Owner's request:** a demo login for management on production. Migration 0004 adds
`manager@sps.com` / `manager@123` (role management, all schools), stored as a hash and marked
`must_change_password`, exactly like the admin login: the first person to sign in with it chooses
the real password and `manager@123` stops working. It is added only if the admin login exists and
no `manager@sps.com` login does, so it never overwrites anything. It sees real school data (there
is no separate demo data on the live site); the admin can switch it off under Logins.

## 2026-11-20 — Three roles, school chosen at sign-in, shipped admin login

**Owner's decisions:** roles are admin, management and accountant; there is sign-in only, no
sign-up; the sign-in screen asks for the school; the first admin is `admin@sps.com` with
password `admin@123`.

- **The admin password is in the repository** as a PBKDF2 hash inside migration 0003. This
  goes against the brief's "no secrets in the repo" rule, so it is made safe: the login is
  marked `must_change_password`, and the server refuses every request except "set a new
  password" until the admin has chosen their own. `admin@123` stops working at that moment.
  Until then, anyone who knows `admin@123` and the app's address could take the admin login,
  so the owner should sign in and change it right after the first deploy.
- **The same first-password rule applies to every login the admin makes** and to passwords
  the admin resets, so the admin never knows anyone's real password.
- **The school is part of the sign-in session** (`auth_sessions.branch_id`). Every query is
  limited through `scopeSql()`/`assertBranch()` exactly as before, now to the chosen school.
  `null` means all schools and is allowed only for admin and management. If an accountant
  loses access to the school (or it is closed), their session stops counting.
- **Roles are checked in code**, not by a database `CHECK`, so later phases can add teacher
  or staff without rebuilding the `users` table.
- **Migrations 0001 and 0003 were edited, not added to**, because nothing had been applied to
  a production database yet (the pull request was not merged). From the first deploy on, any
  change is a new numbered migration.
- **Restore** used to need a database with no logins. With the shipped admin there is always a
  login, so the rule is now: only the signed-in admin, and only before any students exist. It
  replaces everything, including logins. If a restore is started and not finished, there is
  no login left and the app shows only "finish restoring", never a sign-up.

## 2026-11-20 — The school ships with the first release

**Migration `0003_initial_school.sql`** loads the school name and address, the branches
Kamalganj (`KMG`) and Kannauj (`KNJ`), the session 2026-27 (current), section A in every
class, and the printed 2026-27 fee chart for both branches. It deploys with the first
release through the normal "apply migrations, then deploy" step, with nothing to do by hand.

- Every statement is `INSERT OR IGNORE` and guarded by "no login exists yet", so it never
  overwrites or adds to a school that was already set up, and running it twice changes
  nothing. It is a new numbered file; no applied migration was edited.
- (Superseded the same day: the admin login now ships too, and the setup screen is gone.
  See the entry above.)
- **Restore** clears the loaded school when it starts (only possible while there is no login),
  so a backup replaces it completely instead of mixing with it.
- The fee amounts are written out in the migration and a test compares every row with
  `DEFAULT_RATE_CHART` in `src/shared/fees.ts`, so the two cannot drift apart.
- The Kannauj code `KNJ` is a guess. It can be changed under Branches; receipts already made
  keep their old numbers, so change it before the first receipt.
- The normal tests leave this migration out so they start from an empty school; two test
  files apply it on purpose and check the first visit, the fee chart and restore.

## 2026-11-19 — Phase 1 (fees)

**One pure money module.** Every calculation (discounts, due today, overdue, oldest-first
allocation, receipt wording, amount in words) is in `src/shared/fees.ts` and unit-tested.
Lists and reports need the same position for thousands of students, so the rules are also
written once in SQL (`positionSql`); an API test compares the two.

**Student fees are stored as a JSON list plus totals** in `student_fees`, one row per
enrolment. The list keeps the type and value of each discount; the totals let SQL add up
a whole school without unpacking JSON. `paid` and `counter_discount` are recalculated from
the receipts table in the same batch as every receipt save or cancel, so they cannot drift.

**Receipt numbers** are taken inside the `INSERT` (`MAX(seq) + 1` for the branch) with a
unique index behind it, and the same statement refuses a payment that would exceed
pending, so two phones saving at once cannot clash or over-collect.

**Fees are copied at enrolment through a module hook** (`onEnrolmentsAdded`), in the same
batch that adds the student, so core code never writes to fees tables. Students who
arrive another way (a restored backup) get fees on first view or from "Set up their fees"
on the dashboard.

**Rate chart is per branch.** The owner has branches in different towns; one row per
session + branch + class + new/old.

**Rows read.** A collect search or dashboard reads one session's students (a few thousand
rows). At about 3,000 students that allows well over a thousand such requests a day
inside the free 5 million rows; the search waits for typing to pause to keep it low.

**Reports return at most 3,000 rows** and say so when cut; "Download for Excel" is a CSV
file made in the browser.

**Charts** are single-colour bars and meters with the numbers always written beside them,
so nothing depends on telling colours apart.

**Fee demo data goes through the API** (`npm run seed:fees`) instead of raw SQL, so the
demo follows exactly the rules of the fee counter.

## 2026-11-19 — Phase 0

**Free-plan limits checked (Cloudflare docs, 19 Nov 2026).** Workers: 10 ms CPU per
request, 100,000 requests a day. D1: 50 queries per request (a `batch()` counts as one),
500 MB per database, 5 million rows read and 100,000 rows written a day, 100 bound
parameters per query, 2 MB per string. How the app stays inside them:

- Each request makes 1 query to find the signed-in user plus 1–3 batches.
- Bulk work (import, promotion, restore) sends rows as one JSON parameter and unpacks it
  in SQL with `json_each`, so 100 students cost one statement, not 100.
- Import, backup and restore are driven by the browser in chunks (100–500 rows per
  request), so no single request does heavy work.
- Lists are paginated (30 students, 50 log entries per page). Only small tables
  (branches, sessions, classes, sections) are loaded whole.
- Student search uses `LIKE` over one session's students. At a few thousand students that
  is a few thousand rows read per search — fine against 5 million a day. If the school
  grows past roughly 20,000 students, add a search index.

**Password hashing: PBKDF2-SHA256, 20,000 iterations.** Measured in the Workers runtime
(workerd, the engine behind `wrangler dev`) on a 2.1 GHz Xeon:

| Iterations | Time per hash |
| ---------- | ------------- |
| 10,000     | 1.6 ms        |
| 20,000     | 2.9 ms        |
| 50,000     | 7.5 ms        |
| 100,000    | 15.3 ms       |

Changing a password needs two hashes in one request (check the old, store the new), so
20,000 (about 6 ms for that request) is the highest round number that stays safely under
10 ms. This is well below the usual recommendation for PBKDF2 (hundreds of thousands of
iterations) — that is the price of the free plan. What makes up for it: sign-in is limited
to 5 wrong tries per username and 30 per network address in 15 minutes, passwords need 8+
characters, and hashes never leave the database except inside an admin's backup file. The
iteration count is stored in each hash, so on a paid plan it can be raised by changing one
number; old hashes are upgraded at the next sign-in.

**Sign-in sessions.** A random 32-byte token in an httpOnly, Secure, SameSite=Lax cookie;
only its SHA-256 is stored in D1. Sessions last 30 days. Changing a password removes all of
the user's sessions and starts a new one for the device in use.

**Roles are fixed in code** (`src/shared/permissions.ts`), not editable tables: five roles
are enough, and code is easier to test. Modules add their own permissions to roles through
their manifest.

**One student, one enrolment per session.** Personal details live in `students`; class,
section, roll number, new/old, studying/left and the year-end result live in `enrolments`.
The promotion tool writes the result on this year's enrolment and creates next year's, so
history is never overwritten.

**Classes are school-wide, sections are per branch.** A new branch gets section A for every
class automatically.

**Typed raw SQL instead of Drizzle.** The queries are few and use SQLite features
(`json_each`, partial unique index, `UPDATE … FROM`) that are simpler written directly.
Keeps the Worker bundle small.

**Plain CSS with design tokens** instead of Tailwind. One stylesheet, light and dark mode
from the same tokens.

**i18n helper uses the English text as the key** (`t('Add student')`), so Hindi can be added
by filling one dictionary without touching screens.

**Backup format.** `{ format: "school-app-backup", version: 1, tables: { name: rows[] } }`.
Restore is open without sign-in only while the database has no users, and needs a one-hour
token issued by `/api/restore/begin`.

**`compatibility_date` is 2026-08-01**, the newest date the test runner's bundled runtime
accepts. Raise it when `@cloudflare/vitest-pool-workers` is updated.

**Test runner.** `@cloudflare/vitest-pool-workers` 0.23 with Vitest 4 prints a notice that
it will be renamed `@cloudflare/vitest-plugin`. Nothing to do now; switch when convenient.

**Lockfile.** npm 10 crashed while resolving the test tooling ("Cannot read properties of
null"), so `package-lock.json` was written with npm 11. `npm ci` works with both.

### Not done in phase 0, on purpose

- **Import of the v1 fees backup.** `reference/school-fees-v1/` is not in the repository,
  so the old format is unknown. To be built with phase 1 once the folder (and a sample
  backup file) is added.
- **Student photos.** Needs file storage (R2); the `photo_key` column is ready.
- **Teacher sees only own classes.** Teachers currently see all students of their branch;
  class-level scoping arrives with the timetable in phase 3.
