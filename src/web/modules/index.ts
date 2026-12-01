import type { ComponentType } from 'react';
import type { Role } from '../../shared/permissions';
import type { ReportDef } from '../../shared/reports';
import { attendanceWebModule } from './attendance';
import { feesWebModule } from './fees';
import { hrWebModule } from './hr';
import { marksWebModule } from './marks';
import { timetableWebModule } from './timetable';

/**
 * What every feature module (fees, attendance, lectures, leave) gives the web shell.
 * The shell builds navigation, routes and the home page from this list, so adding a
 * module never means editing shell code.
 */
export interface WebModule {
  id: string;
  name: string;
  icon: string;
  /** Pages, mounted under /<id>/<path>. */
  routes: { path: string; component: ComponentType; permission?: string }[];
  /** `group` says where the entry sits in the menu; 'main' also puts it in the phone's bottom bar. */
  navItems: {
    to: string;
    label: string;
    icon: string;
    permission?: string;
    group?: 'main' | 'school' | 'admin' | 'me';
    /** Shown only to people with one of these roles (e.g. a teacher's own pages). */
    roles?: Role[];
  }[];
  permissions: string[];
  /** Links shown beside each year on a student's page, e.g. to that year's fees. */
  studentLinks?: { to: (enrolmentId: number) => string; label: string; permission?: string }[];
  /** Cards shown on the home page. */
  dashboardWidgets: { id: string; component: ComponentType; permission?: string }[];
  /** Reports shown on the Reports page, fetched from `${endpoint}/:id`. */
  reports?: {
    title: string;
    endpoint: string;
    permission: string;
    icon: string;
    list: readonly ReportDef[];
  };
}

/** Add modules here as they are built. */
export const webModules: WebModule[] = [
  feesWebModule,
  attendanceWebModule,
  hrWebModule,
  timetableWebModule,
  marksWebModule,
];
