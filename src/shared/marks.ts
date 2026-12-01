// Exams and marks: shared types and the pure rules for a result.

/** Grade bands by percent (the CBSE nine-point pattern, with E for below the pass line). */
export const GRADE_BANDS: readonly (readonly [number, string])[] = [
  [91, 'A1'],
  [81, 'A2'],
  [71, 'B1'],
  [61, 'B2'],
  [51, 'C1'],
  [41, 'C2'],
  [33, 'D'],
];
export const gradeFor = (percent: number): string =>
  GRADE_BANDS.find(([from]) => percent >= from)?.[1] ?? 'E';

export interface PaperMark {
  max_marks: number;
  pass_marks: number;
  /** Null when no mark is entered yet (or the student was absent). */
  marks: number | null;
  absent: boolean;
}
export type ResultStatus = 'pass' | 'fail' | 'pending';
export interface ExamResult {
  total: number;
  max: number;
  /** One decimal place; null when there are no papers. */
  percent: number | null;
  grade: string;
  /** Pending until every paper has a mark or is marked absent. */
  result: ResultStatus;
  /** Papers failed: below the pass marks, or absent. */
  failed: number;
}

/**
 * A student's result in one exam. Absent counts as 0 and as a failed paper. The percent is of
 * the full marks of every paper, so a result with marks still missing shows what is in so far.
 */
export function resultFor(papers: readonly PaperMark[]): ExamResult {
  let total = 0;
  let max = 0;
  let failed = 0;
  let missing = 0;
  for (const p of papers) {
    max += p.max_marks;
    if (p.absent) failed++;
    else if (p.marks === null) missing++;
    else {
      total += p.marks;
      if (p.marks < p.pass_marks) failed++;
    }
  }
  const percent = max > 0 ? Math.round((total * 1000) / max) / 10 : null;
  return {
    total,
    max,
    percent,
    grade: percent === null ? '' : gradeFor(percent),
    result: papers.length === 0 || missing ? 'pending' : failed ? 'fail' : 'pass',
    failed,
  };
}

/**
 * Rank in the class by total marks, for students who passed: equal totals share a rank and the
 * next rank is skipped (1, 1, 3). Students who failed or are pending get no rank.
 */
export function rankOf<K>(
  rows: readonly { key: K; total: number; result: ResultStatus }[],
): Map<K, number> {
  const passed = rows.filter((r) => r.result === 'pass').sort((a, b) => b.total - a.total);
  const out = new Map<K, number>();
  passed.forEach((r, i) => {
    const prev = passed[i - 1];
    out.set(r.key, prev && prev.total === r.total ? out.get(prev.key)! : i + 1);
  });
  return out;
}

/** "17.5" or "18": marks without a trailing ".0". */
export const showMarks = (marks: number): string => String(Math.round(marks * 10) / 10);

// ── API shapes ──────────────────────────────────────────────────────────────

export interface Exam {
  id: number;
  branch_id: number;
  session_id: number;
  name: string;
  start_date: string | null;
  /** Classes that have papers, and marks entered so far. */
  classes: number;
  marks: number;
}
export interface ExamPaper {
  id: number;
  class_id: number;
  subject: string;
  max_marks: number;
  pass_marks: number;
}
export interface ExamDetail {
  exam: Exam;
  sections: {
    section_id: number;
    class_id: number;
    label: string;
    students: number;
    papers: number;
    /** Marks (or absent) entered for this section, out of students × papers. */
    entered: number;
  }[];
}
export interface MarkCell {
  marks: number | null;
  absent: boolean;
}
export interface ExamSheet {
  exam: Exam;
  section_id: number;
  class_id: number;
  label: string;
  papers: ExamPaper[];
  /** Papers the signed-in person may enter marks for; null = all of them. */
  my_papers: number[] | null;
  /** Subject names to offer when setting the papers. */
  suggestions: string[];
  /** The same class's papers in the school's latest other exam, to start from. */
  previous: Omit<ExamPaper, 'id' | 'class_id'>[];
  students: (ExamResult & {
    enrolment_id: number;
    roll_no: number | null;
    name: string;
    father_name: string;
    /** By paper id. */
    marks: Record<number, MarkCell>;
    rank: number | null;
  })[];
}
export interface ReportCard {
  student: {
    enrolment_id: number;
    name: string;
    father_name: string;
    mother_name: string;
    admission_no: string;
    dob: string | null;
    roll_no: number | null;
    label: string;
    branch_id: number;
    session: string;
  };
  exams: (ExamResult & {
    id: number;
    name: string;
    start_date: string | null;
    rank: number | null;
    papers: (PaperMark & { subject: string })[];
  })[];
}
