# Timetable and arrangements

The weekly timetable of each school, and who takes a class when its teacher is away.
Module id `timetable`. It reads who is away from the staff module (`hr`).

## Who can do what

Admin and management: everything here, in the school chosen at sign-in. Accountants: nothing.
Teachers have no login yet.

## Rules

Pure rules in `src/shared/timetable.ts`, tested in `tests/timetable.test.ts`.

- **Periods** belong to a school. A new school starts with I to IX and an Intermission after IV
  (as on the printed sheet); they can be renamed, given times, moved, added or removed (only
  while unused). A break takes no classes.
- **A cell** is one class-section in one period: a subject (free text, with suggestions) and one
  or two teachers (two when the class splits, for example Hindi / Sanskrit).
- **Every day or one weekday.** The printed sheet is the same every day, so cells are saved for
  "Every day" by default. Choose Mon to Sat to save a cell for that day only: it replaces the
  every-day cell on that day ("Free on this day" makes the period free that day).
- **Clash warning.** If a teacher already has another class in that period, saving is refused
  with the class named, and "Save anyway (the classes sit together)" lets combined classes through.
- **Arrangements** are for one date. A teacher is away if staff attendance says Absent or Half
  day, if they are on approved leave, or if they are added by hand on the arrangements screen
  (useful before attendance is marked). For each of their classes that day the screen offers the
  teachers who are **free**: teaching staff of the school who are not away, have no class of
  their own in that period and are not already covering another class in it. Those with the
  fewest arrangements this month come first. Choosing a name saves at once; "Nobody yet" leaves
  the class open. Nothing to arrange on Sundays and holidays.

## Screens

Timetable (By class: the whole grid like the paper sheet, or one class as a list; By teacher:
their week and periods a week; Print) · Periods · Arrangements (date, away teachers, a "Taken
by" list per class, Print). Reports → Timetable: arrangement register, teacher workload.

## Data (migration 0010)

`tt_periods`, `tt_entries` (weekday 0 = every day; unique per session, weekday, period and
section), `tt_arrangements` (unique per date, period, section and absent teacher), `tt_away`.

## API (under `/api/timetable`)

| Route                                                      | Permission          |
| ---------------------------------------------------------- | ------------------- |
| `GET /grid`, `GET /reports/:name`                          | `timetable.view`    |
| `PUT /entries`, `POST /periods`, `PUT/DELETE /periods/:id` | `timetable.edit`    |
| `GET/PUT /arrangements`, `POST /away`, `POST /away/remove` | `timetable.arrange` |

## Decided for the owner (change if wrong)

- The timetable is not loaded from the photo of the printed sheet: parts of it are hard to read
  and every cell names a teacher. It is entered on the Timetable screen (about one tap per cell).
- Subjects are free text, so "Hin/Sans" or "GK/Art" can be written as on the sheet.
- No rooms, lecture log or syllabus tracking yet (phase 3 in the brief).
