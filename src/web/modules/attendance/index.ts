import { ATTENDANCE_REPORTS } from '../../../shared/attendance';
import type { WebModule } from '../index';
import { AttendanceHomeWidget, ClassAttendancePage, StudentAttendancePage } from './Attendance';

export const attendanceWebModule: WebModule = {
  id: 'attendance',
  name: 'Student attendance',
  icon: 'students',
  routes: [
    { path: '', component: StudentAttendancePage, permission: 'attendance.view' },
    { path: 'class/:id', component: ClassAttendancePage, permission: 'attendance.view' },
  ],
  navItems: [
    {
      to: '/attendance',
      label: 'Student attendance',
      icon: 'students',
      permission: 'attendance.view',
      // Under "School work", so the phone's bottom bar keeps Home, Fees, Collect fee and Students.
      group: 'school',
    },
  ],
  permissions: ['attendance.view', 'attendance.mark'],
  reports: {
    title: 'Student attendance',
    endpoint: '/attendance/reports',
    permission: 'attendance.view',
    icon: 'students',
    list: ATTENDANCE_REPORTS,
  },
  dashboardWidgets: [
    { id: 'attendance-today', component: AttendanceHomeWidget, permission: 'attendance.view' },
  ],
};
