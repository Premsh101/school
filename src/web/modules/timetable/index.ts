import { TIMETABLE_REPORTS } from '../../../shared/timetable';
import type { WebModule } from '../index';
import { ArrangementsPage } from './Arrangements';
import { PeriodsPage } from './Periods';
import { TimetablePage } from './Timetable';

export const timetableWebModule: WebModule = {
  id: 'timetable',
  name: 'Timetable and arrangements',
  icon: 'table',
  routes: [
    { path: '', component: TimetablePage, permission: 'timetable.view' },
    { path: 'periods', component: PeriodsPage, permission: 'timetable.edit' },
    { path: 'arrangements', component: ArrangementsPage, permission: 'timetable.arrange' },
  ],
  navItems: [
    {
      to: '/timetable',
      label: 'Timetable',
      icon: 'table',
      permission: 'timetable.view',
      group: 'school',
    },
    {
      to: '/timetable/arrangements',
      label: 'Arrangements',
      icon: 'users',
      permission: 'timetable.arrange',
      group: 'school',
    },
  ],
  permissions: ['timetable.view', 'timetable.edit', 'timetable.arrange'],
  reports: {
    title: 'Timetable',
    endpoint: '/timetable/reports',
    permission: 'timetable.arrange',
    icon: 'table',
    list: TIMETABLE_REPORTS,
  },
  dashboardWidgets: [],
};
