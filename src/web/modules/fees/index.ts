import type { WebModule } from '../index';
import './fees.css';
import { CollectPage } from './Collect';
import { DashboardPage, FeesHomeWidget } from './Dashboard';
import { EditFeesPage } from './EditFees';
import { RateChartPage } from './RateChart';
import { ReceiptPage } from './Receipt';
import { RemindersHomeWidget, RemindersPage } from './Reminders';
import { REPORTS } from '../../../shared/fees-api';
import { FeeReportsRedirect } from './Dashboard';
import { StudentFeesPage } from './StudentFees';

export const feesWebModule: WebModule = {
  id: 'fees',
  name: 'Fees',
  icon: 'rupee',
  routes: [
    { path: '', component: DashboardPage, permission: 'fees.view' },
    { path: 'collect', component: CollectPage, permission: 'fees.collect' },
    { path: 'reminders', component: RemindersPage, permission: 'fees.remind' },
    { path: 'student/:id', component: StudentFeesPage, permission: 'fees.view' },
    { path: 'student/:id/edit', component: EditFeesPage, permission: 'fees.edit' },
    { path: 'receipt/:id', component: ReceiptPage, permission: 'fees.view' },
    // Old address of the fee reports; they now live on the Reports page.
    { path: 'reports', component: FeeReportsRedirect, permission: 'fees.view' },
    { path: 'rates', component: RateChartPage, permission: 'fees.view' },
  ],
  navItems: [
    { to: '/fees', label: 'Fees', icon: 'rupee', permission: 'fees.view' },
    { to: '/fees/collect', label: 'Collect fee', icon: 'collect', permission: 'fees.collect' },
    {
      to: '/fees/reminders',
      label: 'Fee reminders',
      icon: 'phone',
      permission: 'fees.remind',
      group: 'school',
    },
    {
      to: '/fees/rates',
      label: 'Fee rate chart',
      icon: 'classes',
      permission: 'fees.view',
      group: 'school',
    },
  ],
  permissions: [
    'fees.view',
    'fees.collect',
    'fees.edit',
    'fees.cancel',
    'fees.rates.edit',
    'fees.waive',
    'fees.remind',
  ],
  reports: {
    title: 'Fees',
    endpoint: '/fees/reports',
    permission: 'fees.view',
    icon: 'rupee',
    list: REPORTS,
  },
  dashboardWidgets: [
    { id: 'fees-summary', component: FeesHomeWidget, permission: 'fees.view' },
    { id: 'fees-reminders', component: RemindersHomeWidget, permission: 'fees.remind' },
  ],
  studentLinks: [
    { to: (enrolmentId) => `/fees/student/${enrolmentId}`, label: 'Fees', permission: 'fees.view' },
  ],
};
