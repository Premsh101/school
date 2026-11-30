import type { WebModule } from '../index';
import { EnterMarksPage, ExamPage, ExamSectionPage, ExamsPage, ReportCardPage } from './Marks';

export const marksWebModule: WebModule = {
  id: 'marks',
  name: 'Exams and marks',
  icon: 'report',
  routes: [
    { path: '', component: ExamsPage, permission: 'marks.view' },
    { path: 'exam/:id', component: ExamPage, permission: 'marks.view' },
    { path: 'exam/:id/section/:sectionId', component: ExamSectionPage, permission: 'marks.view' },
    {
      path: 'exam/:id/section/:sectionId/paper/:paperId',
      component: EnterMarksPage,
      permission: 'marks.view',
    },
    { path: 'card/:enrolmentId', component: ReportCardPage, permission: 'marks.view' },
  ],
  navItems: [
    {
      to: '/marks',
      label: 'Exams and marks',
      icon: 'report',
      permission: 'marks.view',
      group: 'school',
    },
  ],
  permissions: ['marks.view', 'marks.enter', 'marks.setup'],
  studentLinks: [
    {
      to: (enrolmentId) => `/marks/card/${enrolmentId}`,
      label: 'Report card',
      permission: 'marks.view',
    },
  ],
  dashboardWidgets: [],
};
