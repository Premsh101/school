import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate } from '../../../shared/dates';
import { formatINR as inr } from '../../../shared/format';
import {
  ATTENDANCE_LABELS,
  istTime,
  type MyAttendance,
  type MyDay,
  type MySlipRow,
} from '../../../shared/hr';
import { api, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Icon } from '../../components/icons';
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  Loading,
  PageHead,
  SelectField,
  useToast,
} from '../../components/ui';
import { monthLabel, monthOptions } from './shared';

function useMe(month?: string) {
  return useQuery({
    queryKey: ['hr', 'me', month ?? ''],
    queryFn: () => api.get<MyAttendance>(`/hr/me${query({ month })}`),
    retry: false,
  });
}

/** Big check-in / check-out buttons for today. Shows nothing for logins without a staff member. */
export function CheckInCard() {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const act = useMutation({
    mutationFn: (what: 'in' | 'out') => api.post(`/hr/me/check-${what}`, {}),
    onSuccess: async (_d, what) => {
      await client.invalidateQueries({ queryKey: ['hr', 'me'] });
      toast(
        what === 'in' ? t('Checked in. Have a good day!') : t('Checked out. See you tomorrow!'),
      );
    },
  });
  if (!boot.can('hr.me') || boot.modules.hr === false || !me.data) return null;
  const d = me.data.today;
  return (
    <section className="card stack checkin">
      <div className="row">
        <strong className="grow">{t('Today, {date}', { date: formatDate(d.date) })}</strong>
        {d.status && (
          <Badge tone={d.status === 'present' ? 'green' : 'grey'}>
            {t(ATTENDANCE_LABELS[d.status])}
          </Badge>
        )}
      </div>
      {d.day_off ? (
        <p className="muted" style={{ margin: 0 }}>
          {t('Day off: {name}. No need to check in.', { name: t(d.day_off) })}
        </p>
      ) : d.status === 'leave' ? (
        <p className="muted" style={{ margin: 0 }}>
          {t('You are on leave today ({leave}).', { leave: d.leave ?? '' })}
        </p>
      ) : (
        <>
          <p className="muted" style={{ margin: 0 }}>
            {d.in_at
              ? [
                  t('Checked in at {time}', { time: istTime(d.in_at) }),
                  d.out_at ? t('checked out at {time}', { time: istTime(d.out_at) }) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : t('Check in when you reach school, and check out when you leave.')}
          </p>
          <ErrorNote error={act.error} />
          {!d.in_at ? (
            <Button variant="primary" block busy={act.isPending} onClick={() => act.mutate('in')}>
              <Icon name="clock" />
              {t('Check in')}
            </Button>
          ) : !d.out_at ? (
            <Button block busy={act.isPending} onClick={() => act.mutate('out')}>
              <Icon name="logout" />
              {t('Check out')}
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}

const dayText = (d: MyDay): string => {
  if (d.day_off) return t(d.day_off);
  if (d.status === 'leave' || d.status === 'half_leave')
    return `${t(ATTENDANCE_LABELS[d.status])}${d.leave ? `: ${d.leave}` : ''}`;
  if (d.status) return t(ATTENDANCE_LABELS[d.status]);
  return t('Not marked');
};

/** My attendance: check in or out, the month day by day, and the school's holidays. */
export function MyAttendancePage() {
  const boot = useBoot();
  const [month, setMonth] = useState(boot.today.slice(0, 7));
  const me = useMe(month);
  const m = me.data;
  const upcoming = m?.holidays.filter((h) => h.date >= boot.today) ?? [];
  const past = m?.holidays.filter((h) => h.date < boot.today) ?? [];
  return (
    <div className="stack">
      <PageHead title={t('My attendance')} sub={t('Your days, check-in times and the holidays.')} />
      <CheckInCard />
      <ErrorNote error={me.error} />
      {me.isPending ? (
        <Loading />
      ) : !m ? null : (
        <>
          <section className="stack">
            <div className="row">
              <h2 className="grow">{monthLabel(m.month)}</h2>
            </div>
            <SelectField
              label={t('Month')}
              value={month}
              onChange={(v) => v && setMonth(v)}
              options={monthOptions(boot.today)}
            />
            <p className="muted small" style={{ margin: 0 }}>
              {t('{p} present · {a} absent · {l} on leave', {
                p: m.days.filter((d) => d.status === 'present').length,
                a: m.days.filter((d) => d.status === 'absent').length,
                l: m.days.filter((d) => d.status === 'leave' || d.status === 'half_leave').length,
              })}
            </p>
            {m.days.length === 0 ? (
              <Empty icon="calendar">{t('Nothing yet for this month.')}</Empty>
            ) : (
              <ul className="list">
                {m.days.map((d) => (
                  <li key={d.date}>
                    <div className="item" style={{ cursor: 'default' }}>
                      <span className="grow">
                        <span className="title" style={{ display: 'block' }}>
                          {formatDate(d.date)}
                        </span>
                        <span className="sub" style={{ display: 'block' }}>
                          {[
                            d.in_at ? t('In {time}', { time: istTime(d.in_at) }) : '',
                            d.out_at ? t('Out {time}', { time: istTime(d.out_at) }) : '',
                          ]
                            .filter(Boolean)
                            .join(' · ') || ' '}
                        </span>
                      </span>
                      <Badge
                        tone={
                          d.day_off
                            ? 'grey'
                            : d.status === 'present'
                              ? 'green'
                              : d.status === 'absent'
                                ? 'red'
                                : undefined
                        }
                      >
                        {dayText(d)}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="stack">
            <h2>{t('Holidays this session')}</h2>
            {m.holidays.length === 0 ? (
              <Empty icon="calendar">{t('No holidays entered yet. Sundays are always off.')}</Empty>
            ) : (
              <ul className="list">
                {[...upcoming, ...past].map((h) => (
                  <li key={h.date}>
                    <div
                      className={`item ${h.date < boot.today ? 'past' : ''}`}
                      style={{ cursor: 'default' }}
                    >
                      <span className="grow title">{h.name}</span>
                      <span className="sub">{formatDate(h.date)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** My payslips: every month paid, newest first; tap one to see and print it. */
export function MyPayPage() {
  const slips = useQuery({
    queryKey: ['hr', 'my-pay'],
    queryFn: () => api.get<MySlipRow[]>('/hr/me/payslips'),
  });
  return (
    <div className="stack">
      <PageHead title={t('My payslips')} sub={t('Tap a month to see and print the payslip.')} />
      <ErrorNote error={slips.error} />
      {slips.isPending ? (
        <Loading />
      ) : !slips.data || slips.data.length === 0 ? (
        slips.error ? null : (
          <Empty icon="wallet">{t('No salary has been paid through the app yet.')}</Empty>
        )
      ) : (
        <ul className="list">
          {slips.data.map((s) => (
            <li key={s.id}>
              <Link to={`/hr/my-payslip/${s.id}`} className="item">
                <span className="grow">
                  <span
                    className={`title ${s.cancelled_at ? 'strike' : ''}`}
                    style={{ display: 'block' }}
                  >
                    {monthLabel(s.month)}
                  </span>
                  <span className="sub" style={{ display: 'block' }}>
                    {t('Paid on {date}', { date: formatDate(s.paid_date) })}
                  </span>
                </span>
                {s.cancelled_at ? (
                  <Badge tone="grey">{t('Cancelled')}</Badge>
                ) : (
                  <strong>{inr(s.net)}</strong>
                )}
                <Icon name="chevron" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Home page for the office: leave waiting for an answer. */
export function LeaveWaitingWidget() {
  const boot = useBoot();
  const waiting = useQuery({
    queryKey: ['hr', 'leave', 'waiting', boot.user.branch_id],
    queryFn: () => api.get<unknown[]>('/hr/leave/requests?status=pending'),
  });
  const n = waiting.data?.length ?? 0;
  if (n === 0) return null;
  return (
    <ul className="list" style={{ marginTop: 14 }}>
      <li>
        <Link to="/hr/leave" className="item">
          <Icon name="clock" />
          <span className="grow">
            <span className="title" style={{ display: 'block' }}>
              {n === 1
                ? t('1 leave request is waiting')
                : t('{n} leave requests are waiting', { n })}
            </span>
            <span className="sub" style={{ display: 'block' }}>
              {t('Tap to approve or reject.')}
            </span>
          </span>
          <Icon name="chevron" />
        </Link>
      </li>
    </ul>
  );
}
