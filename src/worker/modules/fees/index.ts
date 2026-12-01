import type { WorkerModule } from '../index';
import { FEES_PERMISSIONS, FEES_ROLE_PERMISSIONS } from './permissions';
import { routes } from './routes';
import { AppError } from '../../core/errors';
import { afterEnrolments, ensureRates } from './service';

export const feesModule: WorkerModule = {
  id: 'fees',
  name: 'Fees',
  routes,
  permissions: FEES_PERMISSIONS,
  rolePermissions: FEES_ROLE_PERMISSIONS,
  backupTables: [
    'fee_rates',
    'transport_routes',
    'student_fees',
    'receipts',
    'late_fee_waivers',
    'fee_reminders',
  ],
  // A new session starts with each branch's previous chart (or the printed one).
  onSessionOpened: (c, _from, to) =>
    ensureRates(
      c.env.DB,
      '(SELECT id FROM academic_sessions WHERE start_year = ?1)',
      to.start_year,
    ),
  // New students get their fees copied from the chart straight away.
  onEnrolmentsAdded: (c, sessionId) => afterEnrolments(c.env.DB, sessionId),
  // A new class, school or new/old means a different fee chart row. Fees are copied from the chart
  // again, but only while nothing has been paid or waived (receipts, even cancelled ones, carry the
  // school's receipt number), so money is never left standing on the wrong fees.
  onEnrolmentPlaceChange: async (c, enrolmentId, sessionId) => {
    const used = await c.env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM receipts WHERE enrolment_id = ?1)
            + (SELECT COUNT(*) FROM late_fee_waivers WHERE enrolment_id = ?1) AS n`,
    )
      .bind(enrolmentId)
      .first<{ n: number }>();
    if (used && used.n > 0)
      throw new AppError(
        409,
        'This student already has receipts for this year, so the class, school or new/old cannot be changed. Cancel the registration and add the student again, or ask the admin.',
      );
    return [
      c.env.DB.prepare('DELETE FROM student_fees WHERE enrolment_id = ?').bind(enrolmentId),
      ...afterEnrolments(c.env.DB, sessionId),
    ];
  },
};
