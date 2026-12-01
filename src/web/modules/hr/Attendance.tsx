import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { addDays, formatDate } from '../../../shared/dates';
import { istTime, type AttendanceDay, type MarkableStatus } from '../../../shared/hr';
import { api, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Icon } from '../../components/icons';
import {
  avatarTone,
  Badge,
  Button,
  Empty,
  ErrorNote,
  initials,
  Loading,
  PageHead,
  TextField,
  useToast,
} from '../../components/ui';
import { useSchool } from './shared';

const CHOICES: { value: MarkableStatus; label: string; tone: string }[] = [
  { value: 'present', label: 'P', tone: 'pass' },
  { value: 'absent', label: 'A', tone: 'fail' },
  { value: 'half', label: 'H', tone: 'left' },
];
const WORDS: Record<MarkableStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  half: 'Half day',
};

/** Marks the staff of one school for one day: tap P, A or H beside each name, then Save. */
export function StaffAttendancePage() {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const { branchId, field } = useSchool();
  const [date, setDateRaw] = useState(boot.today);
  // Clearing the date box keeps the day that was showing.
  const setDate = (v: string) => {
    if (v) setDateRaw(v);
  };
  const [marks, setMarks] = useState<Record<number, MarkableStatus>>({});
  const day = useQuery({
    queryKey: ['hr', 'attendance', branchId, date],
    queryFn: () => api.get<AttendanceDay>(`/hr/attendance${query({ branch_id: branchId, date })}`),
    enabled: !!branchId,
  });
  // Start from what is saved for that day.
  useEffect(() => {
    if (!day.data) return;
    const saved: Record<number, MarkableStatus> = {};
    for (const r of day.data.rows)
      if (r.status === 'present' || r.status === 'absent' || r.status === 'half')
        saved[r.staff_id] = r.status;
    setMarks(saved);
  }, [day.data]);

  const save = useMutation({
    mutationFn: () =>
      api.put('/hr/attendance', {
        branch_id: branchId,
        date,
        marks: Object.entries(marks).map(([id, status]) => ({ staff_id: Number(id), status })),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['hr'] });
      toast(t('Attendance saved'));
    },
  });
  const rows = day.data?.rows ?? [];
  const open = rows.filter((r) => r.status !== 'leave' && r.status !== 'half_leave');
  const counts = Object.values(marks).reduce<Record<string, number>>(
    (n, s) => ({ ...n, [s]: (n[s] ?? 0) + 1 }),
    {},
  );

  return (
    <div className="stack">
      <PageHead title={t('Staff attendance')} sub={t('Tap P, A or H beside each name, then Save.')}>
        <Link to="/hr/holidays" className="btn">
          <Icon name="calendar" />
          {t('Holidays')}
        </Link>
        <Link to="/reports?r=hr.register" className="btn">
          <Icon name="table" />
          {t('Month register')}
        </Link>
      </PageHead>
      <div className="card stack no-print">
        {field}
        <div className="day-pick">
          <Button onClick={() => setDate(addDays(date, -1))} aria-label={t('Day before')}>
            <Icon name="back" />
          </Button>
          <TextField
            label={t('Date')}
            type="date"
            value={date}
            onChange={setDate}
            max={boot.today}
          />
          <Button
            onClick={() => setDate(addDays(date, 1))}
            disabled={date >= boot.today}
            aria-label={t('Next day')}
          >
            <span className="flip">
              <Icon name="back" />
            </span>
          </Button>
        </div>
      </div>
      <ErrorNote error={day.error ?? save.error} />
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school to mark its staff.')}</Empty>
      ) : day.isPending ? (
        <Loading />
      ) : day.data?.day_off ? (
        <p className="note info">
          {t('{date} is a day off ({name}). There is nothing to mark.', {
            date: formatDate(date),
            name: t(day.data.day_off),
          })}
        </p>
      ) : rows.length === 0 ? (
        <Empty icon="staff">{t('No staff in this school yet. Add them under Staff.')}</Empty>
      ) : (
        <>
          <div className="row no-print">
            <Button
              small
              onClick={() =>
                setMarks((old) => ({
                  ...Object.fromEntries(open.map((r) => [r.staff_id, 'present' as const])),
                  ...old,
                }))
              }
            >
              {t('Mark the rest present')}
            </Button>
            <span className="muted small right">
              {t('{p} present · {a} absent · {h} half day · {n} not marked', {
                p: counts.present ?? 0,
                a: counts.absent ?? 0,
                h: counts.half ?? 0,
                n: open.length - Object.keys(marks).length,
              })}
            </span>
          </div>
          <ul className="list">
            {rows.map((r) => (
              <li key={r.staff_id}>
                <div className="item att-row" style={{ cursor: 'default' }}>
                  <span className={`avatar ${avatarTone(r.name)}`} aria-hidden="true">
                    {initials(r.name)}
                  </span>
                  <span className="grow">
                    <span className="title" style={{ display: 'block' }}>
                      {r.name}
                    </span>
                    <span className="sub" style={{ display: 'block' }}>
                      {[
                        r.designation,
                        r.in_at ? t('In {time}', { time: istTime(r.in_at) }) : '',
                        r.out_at ? t('Out {time}', { time: istTime(r.out_at) }) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  {r.status === 'leave' || r.status === 'half_leave' ? (
                    <Badge tone="grey">
                      {r.status === 'half_leave'
                        ? t('Half day: {leave}', { leave: r.leave ?? '' })
                        : r.leave}
                    </Badge>
                  ) : (
                    <div
                      className="seg"
                      role="group"
                      aria-label={t('Attendance of {name}', { name: r.name })}
                    >
                      {CHOICES.map((choice) => (
                        <button
                          key={choice.value}
                          type="button"
                          className={choice.tone}
                          aria-pressed={marks[r.staff_id] === choice.value}
                          aria-label={t(WORDS[choice.value])}
                          title={t(WORDS[choice.value])}
                          onClick={() =>
                            setMarks((old) => ({ ...old, [r.staff_id]: choice.value }))
                          }
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Button
            variant="primary"
            block
            busy={save.isPending}
            disabled={Object.keys(marks).length === 0}
            onClick={() => save.mutate()}
          >
            {t('Save attendance for {date}', { date: formatDate(date) })}
          </Button>
        </>
      )}
    </div>
  );
}
