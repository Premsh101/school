// Student attendance: shared types and the pure rules.
// A class-section is "marked" for a day once someone saves it. Everyone is present unless they
// have a mark for that day, so only the exceptions are stored.

import type { ReportDef } from './reports';

export const STUDENT_STATUSES = ['present', 'absent', 'late', 'half', 'leave'] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];
/** The statuses that are stored (present is the absence of a mark). */
export const EXCEPTION_STATUSES = ['absent', 'late', 'half', 'leave'] as const;
export type ExceptionStatus = (typeof EXCEPTION_STATUSES)[number];

export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  late: 'Late',
  half: 'Half day',
  leave: 'On leave',
};
export const STUDENT_STATUS_LETTERS: Record<StudentStatus, string> = {
  present: 'P',
  absent: 'A',
  late: 'Lt',
  half: 'H',
  leave: 'L',
};

/** Tapping a student moves to the next status; Absent comes first because it is the usual change. */
export const nextStatus = (status: StudentStatus): StudentStatus =>
  STUDENT_STATUSES[(STUDENT_STATUSES.indexOf(status) + 1) % STUDENT_STATUSES.length]!;

export interface AttendanceCounts {
  /** Days the class was marked. */
  days: number;
  absent: number;
  late: number;
  half: number;
  leave: number;
}

/**
 * Attendance percent. A late day counts as present, a half day as half, and a day absent or on
 * leave as not present. Null when the class has not been marked on any day.
 */
export function attendancePercent(c: AttendanceCounts): number | null {
  if (c.days <= 0) return null;
  const presentHalves = c.days * 2 - c.absent * 2 - c.leave * 2 - c.half;
  return Math.round((Math.max(0, presentHalves) * 100) / (c.days * 2));
}

export const LOW_ATTENDANCE = 75;

export interface SectionDay {
  section_id: number;
  class_id: number;
  label: string;
  students: number;
  marked: number;
  absent: number;
  late: number;
  half: number;
  leave: number;
}
export interface AttendanceOverview {
  date: string;
  branch_id: number;
  day_off: string | null;
  sections: SectionDay[];
}
export interface ClassDay {
  date: string;
  section_id: number;
  label: string;
  day_off: string | null;
  marked: boolean;
  marked_by: string | null;
  students: {
    enrolment_id: number;
    name: string;
    father_name: string;
    roll_no: number | null;
    phone: string;
    status: StudentStatus;
  }[];
}
export interface AttendanceToday {
  date: string;
  sections: number;
  marked: number;
  students: number;
  absent: number;
  percent: number | null;
}

export const ATTENDANCE_REPORTS = [
  {
    id: 'absentees',
    name: 'Absentees',
    description:
      'Students absent, late, on half day or on leave in a period, with parent phone numbers.',
    filters: ['dates', 'branch', 'class', 'section'],
    permission: 'attendance.view',
  },
  {
    id: 'register',
    name: 'Student attendance register',
    description: 'One class for a month as a grid, like the paper register. Choose the class.',
    filters: ['month', 'branch', 'class', 'section'],
    permission: 'attendance.view',
  },
  {
    id: 'percent',
    name: 'Attendance percentage',
    description: 'Days present and attendance % for each student. Below 75% is marked.',
    filters: ['dates', 'branch', 'class', 'section'],
    permission: 'attendance.view',
  },
  {
    id: 'classes',
    name: 'Class-wise attendance',
    description: 'Days marked and average attendance % for each class in a period.',
    filters: ['dates', 'branch'],
    permission: 'attendance.view',
  },
] as const satisfies readonly (ReportDef & { permission: string })[];
