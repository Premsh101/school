import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  nextStatus,
  STUDENT_STATUS_LABELS,
  type AttendanceOverview,
  type AttendanceToday,
  type ClassDay,
  type StudentStatus,
} from '../../../shared/attendance';
import { addDays, formatDate, isValidDate } from '../../../shared/dates';
import { api, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Kpi } from '../../components/dash';
import { Icon } from '../../components/icons';
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  Loading,
  PageHead,
  TextField,
  useToast,
} from '../../components/ui';
import { useSchool } from '../hr/shared';

function DayPicker({ date, onChange }: { date: string; onChange: (date: string) => void }) {
  const boot = useBoot();
  return (
    <div className="day-pick">
      <Button onClick={() => onChange(addDays(date, -1))} aria-label={t('Day before')}>
        <Icon name="back" />
      </Button>
      <TextField
        label={t('Date')}
        type="date"
        value={date}
        onChange={(v) => v && onChange(v)}
        max={boot.today}
      />
      <Button
        onClick={() => onChange(addDays(date, 1))}
        disabled={date >= boot.today}
        aria-label={t('Next day')}
      >
        <span className="flip">
          <Icon name="back" />
        </span>
      </Button>
    </div>
  );
}

/** Every class for one day: which are marked, and how many students are away. */
export function StudentAttendancePage() {
  const boot = useBoot();
  const { branchId, field } = useSchool();
  const [params, setParams] = useSearchParams();
  const date = isValidDate(params.get('date') ?? '') ? params.get('date')! : boot.today;
  const day = useQuery({
    queryKey: ['attendance', 'overview', branchId, date, boot.session?.id],
    queryFn: () =>
      api.get<AttendanceOverview>(
        `/attendance/overview${query({ branch_id: branchId, date, session_id: boot.session?.id })}`,
      ),
    enabled: !!branchId,
  });
  const d = day.data;
  const left = d?.sections.filter((s) => !s.marked).length ?? 0;
  return (
    <div className="stack">
      <PageHead
        title={t('Student attendance')}
        sub={t('Tap a class to mark it. Everyone starts as present.')}
      >
        <Link to="/reports?g=attendance" className="btn">
          <Icon name="report" />
          {t('Reports')}
        </Link>
      </PageHead>
      <div className="card stack no-print">
        {field}
        <DayPicker
          date={date}
          onChange={(v) => setParams(v ? { date: v } : {}, { replace: true })}
        />
      </div>
      <ErrorNote error={day.error} />
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school to mark its classes.')}</Empty>
      ) : day.isPending || !d ? (
        <Loading />
      ) : d.day_off ? (
        <p className="note info">
          {t('{date} is a day off ({name}). There is nothing to mark.', {
            date: formatDate(date),
            name: t(d.day_off),
          })}
        </p>
      ) : d.sections.length === 0 ? (
        <Empty icon="students">{t('No class has students in this session yet.')}</Empty>
      ) : (
        <>
          <p className="muted small">
            {left
              ? t('{n} classes are not marked yet.', { n: left })
              : t('Every class is marked for this day.')}
          </p>
          <ul className="list">
            {d.sections.map((s) => {
              const away = s.absent + s.leave;
              return (
                <li key={s.section_id}>
                  <Link to={`/attendance/class/${s.section_id}?date=${date}`} className="item">
                    <span className="grow">
                      <span className="title" style={{ display: 'block' }}>
                        {s.label}
                      </span>
                      <span className="sub" style={{ display: 'block' }}>
                        {s.marked
                          ? [
                              t('{n} present', { n: s.students - away }),
                              away ? t('{n} absent', { n: away }) : '',
                              s.half ? t('{n} half day', { n: s.half }) : '',
                              s.late ? t('{n} late', { n: s.late }) : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : t('{n} students', { n: s.students })}
                      </span>
                    </span>
                    {s.marked ? (
                      <Badge tone="green">{t('Marked')}</Badge>
                    ) : (
                      <Badge>{t('Not marked')}</Badge>
                    )}
                    <Icon name="chevron" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

const TONE: Record<StudentStatus, string> = {
  present: 'present',
  absent: 'absent',
  late: 'late',
  half: 'half',
  leave: 'leave',
};

/** One class for one day: tap a student to change Present → Absent → Late → Half day → Leave. */
export function ClassAttendancePage() {
  const { id } = useParams();
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const date = isValidDate(params.get('date') ?? '') ? params.get('date')! : boot.today;
  const [status, setStatus] = useState<Record<number, StudentStatus>>({});
  const day = useQuery({
    queryKey: ['attendance', 'day', id, date, boot.session?.id],
    queryFn: () =>
      api.get<ClassDay>(
        `/attendance/day${query({ section_id: id, date, session_id: boot.session?.id })}`,
      ),
  });
  useEffect(() => {
    if (day.data)
      setStatus(Object.fromEntries(day.data.students.map((s) => [s.enrolment_id, s.status])));
  }, [day.data]);
  const save = useMutation({
    mutationFn: () =>
      api.put('/attendance/day', {
        session_id: boot.session?.id,
        section_id: Number(id),
        date,
        marks: Object.entries(status)
          .filter(([, s]) => s !== 'present')
          .map(([enrolment, s]) => ({ enrolment_id: Number(enrolment), status: s })),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['attendance'] });
      toast(t('Attendance saved'));
    },
  });
  const d = day.data;
  // A teacher (not the office) marks the day itself only; earlier days are corrected by the office.
  const officeMarks = boot.user.roles.some((r) => r === 'admin' || r === 'management');
  const canMark = boot.can('attendance.mark') && (officeMarks || date === boot.today);
  const away = Object.values(status).filter((s) => s !== 'present' && s !== 'late').length;
  return (
    <div className="stack">
      <PageHead title={d?.label ?? t('Class')} back={`/attendance?date=${date}`} />
      <div className="card no-print">
        <DayPicker
          date={date}
          onChange={(v) => setParams(v ? { date: v } : {}, { replace: true })}
        />
      </div>
      <ErrorNote error={day.error ?? save.error} />
      {day.isPending || !d ? (
        <Loading />
      ) : d.day_off ? (
        <p className="note info">
          {t('{date} is a day off ({name}). There is nothing to mark.', {
            date: formatDate(date),
            name: t(d.day_off),
          })}
        </p>
      ) : d.students.length === 0 ? (
        <Empty icon="students">{t('No students in this class.')}</Empty>
      ) : (
        <>
          <p className="muted small">
            {d.marked
              ? t('Marked by {name}. Tap a student to change, then save again.', {
                  name: d.marked_by ?? '',
                })
              : t('Not marked yet. Tap the students who are not present, then save.')}
          </p>
          {!canMark && boot.can('attendance.mark') && (
            <p className="note info">
              {t('Teachers mark today only. Ask the office to change an earlier day.')}
            </p>
          )}
          <ul className="att-students">
            {d.students.map((s) => {
              const now = status[s.enrolment_id] ?? 'present';
              return (
                <li key={s.enrolment_id}>
                  <button
                    type="button"
                    className={`att-student ${TONE[now]}`}
                    disabled={!canMark}
                    onClick={() =>
                      setStatus((old) => ({ ...old, [s.enrolment_id]: nextStatus(now) }))
                    }
                    aria-label={t('{name}: {status}. Tap to change.', {
                      name: s.name,
                      status: t(STUDENT_STATUS_LABELS[now]),
                    })}
                  >
                    <span className="roll">{s.roll_no ?? '–'}</span>
                    <span className="grow">
                      <strong>{s.name}</strong>
                      {s.father_name && <small>{t('F: {name}', { name: s.father_name })}</small>}
                    </span>
                    <span className="state">{t(STUDENT_STATUS_LABELS[now])}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {canMark && (
            <div className="att-save no-print">
              <span className="muted small">
                {t('{p} present · {a} not present', { p: d.students.length - away, a: away })}
              </span>
              <Button variant="primary" block busy={save.isPending} onClick={() => save.mutate()}>
                {t('Save attendance')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Home page: today's student attendance. */
export function AttendanceHomeWidget() {
  const boot = useBoot();
  const today = useQuery({
    queryKey: ['attendance', 'today', boot.user.branch_id, boot.session?.id],
    queryFn: () =>
      api.get<AttendanceToday>(`/attendance/today${query({ session_id: boot.session?.id })}`),
  });
  const a = today.data;
  if (!a || a.sections === 0) return null;
  return (
    <div className="kpis" style={{ marginTop: 14 }}>
      <Kpi
        label={t('Attendance today')}
        icon="students"
        value={a.percent === null ? '–' : `${a.percent}%`}
        sub={
          a.marked
            ? t('{n} absent · {m} of {t} classes marked', {
                n: a.absent,
                m: a.marked,
                t: a.sections,
              })
            : t('No class marked yet')
        }
        to="/attendance"
      />
    </div>
  );
}
