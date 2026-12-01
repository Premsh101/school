# Student attendance

Daily attendance of each class-section. Module id `attendance`. It uses the staff module's
Sundays and holidays.

## Who can do what

Admin and management mark and see attendance in the school chosen at sign-in. Accountants:
nothing. Teachers have no login yet, so the office marks.

## Rules

Pure rules in `src/shared/attendance.ts`, tested in `tests/attendance.test.ts`.

- **Everyone is present unless marked.** Open a class, tap the students who are not present,
  save. One tap = Absent; more taps go on to Late, Half day, On leave and back to Present.
  Saving again replaces the day. A class with everyone present is still "marked" once saved.
- No marking on a Sunday, a holiday or a day that has not come.
- The roll for a day is the students studying in that class-section, and those who left after
  that day.
- **Attendance %** = days present ÷ days the class was marked. Late counts as present, a half
  day as half, absent and on leave as not present. Below **75%** is flagged.
- Only the exceptions are stored (`att_marks`), plus one row per class per day (`att_days`), so
  a year of attendance stays small on the free database.

## Screens

Student attendance (date; every class with students: Marked / Not marked and who is away) ·
a class for a day (big rows, tap to change, Save) · home page tile "Attendance today".
Reports → Student attendance: absentees with phone numbers (today by default), the month
register for a class (grid like the paper register), percentage per student with the below-75%
flag, class-wise attendance.

## API (under `/api/attendance`)

| Route                                                           | Permission        |
| --------------------------------------------------------------- | ----------------- |
| `GET /overview`, `GET /day`, `GET /today`, `GET /reports/:name` | `attendance.view` |
| `PUT /day`                                                      | `attendance.mark` |

## Decided for the owner (change if wrong)

- No lock time and no teacher logins yet: the office can correct any past day.
- A student moved to another section mid-year is counted on the days of the new section only.
- "On leave" is a mark like the others; student leave notes are not built.
