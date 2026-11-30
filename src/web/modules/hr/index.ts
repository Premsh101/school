import { HR_REPORTS } from '../../../shared/hr';
import type { WebModule } from '../index';
import { StaffAttendancePage } from './Attendance';
import { HolidaysPage } from './Holidays';
import { LeavePage } from './Leave';
import { PayslipPage, SalaryPage } from './Salary';

export const hrWebModule: WebModule = {
  id: 'hr',
  name: 'Staff attendance, leave and salary',
  icon: 'staff',
  routes: [
    { path: 'attendance', component: StaffAttendancePage, permission: 'hr.attendance' },
    { path: 'holidays', component: HolidaysPage, permission: 'hr.attendance' },
    { path: 'leave', component: LeavePage, permission: 'hr.leave' },
    { path: 'salary', component: SalaryPage, permission: 'hr.salary' },
    { path: 'payslip/:id', component: PayslipPage, permission: 'hr.salary' },
  ],
  navItems: [
    {
      to: '/hr/attendance',
      label: 'Staff attendance',
      icon: 'calendar',
      permission: 'hr.attendance',
      group: 'school',
    },
    {
      to: '/hr/leave',
      label: 'Staff leave',
      icon: 'clock',
      permission: 'hr.leave',
      group: 'school',
    },
    { to: '/hr/salary', label: 'Salary', icon: 'wallet', permission: 'hr.salary', group: 'school' },
  ],
  permissions: ['hr.attendance', 'hr.leave', 'hr.salary', 'hr.settings'],
  reports: {
    title: 'Staff',
    endpoint: '/hr/reports',
    permission: 'hr.attendance',
    icon: 'staff',
    list: HR_REPORTS,
  },
  dashboardWidgets: [],
};
