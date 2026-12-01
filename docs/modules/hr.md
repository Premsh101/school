# Staff: attendance, leave and salary

Daily staff attendance, holidays, leave with yearly limits, monthly salary with payslips and
advances. Module id `hr`. Money is whole rupees; days are counted in half-day units so nothing
is a fraction. Payslips and advances are never deleted, only cancelled with a reason.

## Who can do what

| Role       | Attendance, holidays | Leave (enter, approve, cancel, balances) | Salary, payslips, advances | Leave types |
| ---------- | -------------------- | ---------------------------------------- | -------------------------- | ----------- |
| Admin      | yes                  | yes                                      | yes                        | yes         |
| Management | yes                  | yes                                      | no                         | no          |
| Accountant | no                   | no                                       | no                         | no          |

Everything is limited to the school chosen at sign-in, like the rest of the app. Teachers have
no login yet: the office enters attendance and leave.

## Rules

All in `src/shared/hr.ts` (pure, tested in `tests/hr.test.ts`); the server recomputes.

- **Days off:** every Sunday, plus the holidays entered per school (More → Staff attendance →
  Holidays). Nothing is marked, and no leave is counted, on a day off.
- **Attendance:** Present, Absent or Half day per person per day, for one school at a time. Not
  for a day that has not come. Days covered by approved leave show the leave and cannot be
  marked by hand.
- **Leave types:** Casual leave (CL, 12 days a year, paid), Sick leave (SL, 6, paid) and Leave
  without pay (LWP, no limit, unpaid) come with the app; the admin can change them or add more.
  The limit is per session (April to March). Unused leave does not carry over.
- **Entering leave:** staff member, type, dates (or one half day), reason. Only working days
  inside the dates are counted. Refused if it overlaps other leave, crosses 31 March, or needs
  more days than are left of that type. "Approve it now" is ticked by default (the office usually
  enters leave that is already agreed); otherwise it waits and can be approved or rejected.
- **Approved leave** is written into the attendance register for those days (replacing marks made
  by hand). **Cancelling** leave needs a reason, gives the days back and clears those days.
- **Salary:** a monthly amount per person. Pay for a month = monthly salary − cut for unpaid days
  − advance taken back − other deduction + extra pay. The cut is one day's pay (monthly ÷ days in
  that month) for each unpaid day: a day absent, half for a half day, and days of unpaid leave.
  Paid leave, Sundays and holidays are not cut. Rounded to the rupee, never more than the salary.
- **Days with no mark are paid in full.** The salary screen warns how many working days of the
  month have no mark, so they can be marked first.
- **Advances:** money given ahead of salary, taken back from a later month's pay (any part of it).
- **Payslip:** one per person per month; shows every amount, the amount in words, and prints.
  Cancelling it needs a reason; the month can then be paid again.
- **A paid month is closed for that person:** their attendance and leave in that month cannot
  change until the payslip is cancelled (saving the same marks again is fine).

## Screens

Staff attendance (date, P / A / H per person, "Mark the rest present") · Holidays · Staff leave
(Leave, Balances, Leave types) · Salary (month sheet; tap a name to set the salary, give an
advance, pay or cancel) · Payslip. Reports (Reports → Staff): attendance register (the month as a
grid like the paper register), leave taken, leave balances, salary register, salary advances.

## Data (migration 0009)

`holidays`, `leave_types`, `leave_requests` (with `units` in half days and the session),
`staff_attendance` (one row per person per day; `leave_request_id` when it came from leave),
`staff_pay`, `salary_advances`, `salary_slips` (unique per person and month while not cancelled).

## API (under `/api/hr`)

| Route                                                                                                                                                                                         | Permission      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `GET/PUT /attendance`, `GET/POST /holidays`, `DELETE /holidays/:id`                                                                                                                           | `hr.attendance` |
| `GET /leave/types`, `GET/POST /leave/requests`, `POST /leave/requests/:id/decide`, `.../cancel`, `GET /leave/balances`                                                                        | `hr.leave`      |
| `POST /leave/types`, `PUT /leave/types/:id`                                                                                                                                                   | `hr.settings`   |
| `PUT /salary/staff/:id`, `GET /salary/sheet`, `POST /salary/slips`, `GET /salary/slips/:id`, `POST /salary/slips/:id/cancel`, `GET/POST /salary/advances`, `POST /salary/advances/:id/cancel` | `hr.salary`     |
| `GET /reports/:name`                                                                                                                                                                          | per report      |

## Decided for the owner (change if wrong)

- Salary is a fixed monthly amount; the cut per unpaid day is monthly ÷ days in the month.
- No PF, ESI or tax lines: "Other deduction" and "Extra pay" cover anything else.
- Leave: CL 12, SL 6, LWP; no carry-over; half days allowed.
- Salaries are visible to the admin only.
- Teachers do not sign in yet.

## Check in and out (owner's request, 2026-12-01)

Staff with a login (teachers) tap **Check in** when they reach school and **Check out** when they
leave, once each a day (table `staff_checkins`, migration `0015_staff_checkins.sql`). Not on a
Sunday, a holiday or a day of approved leave. Checking in marks the day **present** if the office
has not marked it; the office's own mark, or approved leave, always wins. The office sees the times
beside each name on Staff attendance, and in Reports → Staff → **Check-in times** (month, school:
date, name, in, out, hours). The app does not check where the phone is.

Staff also see their own days, the holidays and their payslips (**My attendance**, **My
payslips**; permission `hr.me`). Leave waiting for an answer shows on the office's home page.
