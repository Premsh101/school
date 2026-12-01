import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ClassDay } from '../../shared/attendance';
import type { MyTeaching } from '../../shared/teachers';
import type { MyTimetableDay } from '../../shared/timetable';
import { api, query } from '../app/api';
import { useBoot } from '../app/boot';
import { t } from '../app/i18n';
import { Icon } from '../components/icons';
import { Badge, Empty, ErrorNote, Loading, PageHead, SelectField } from '../components/ui';
import { ClassReminders } from '../modules/fees/Reminders';
import { CheckInCard } from '../modules/hr/Me';

export function useMyTeaching() {
  const boot = useBoot();
  return useQuery({
    queryKey: ['teachers', 'mine', boot.session?.id],
    queryFn: () => api.get<MyTeaching>(`/teachers/mine${query({ session_id: boot.session?.id })}`),
    enabled: !!boot.session,
  });
}

/** Today's attendance of a class: marked or not, with a button to mark it. */
function TodayAttendance({ sectionId }: { sectionId: number }) {
  const boot = useBoot();
  const day = useQuery({
    queryKey: ['attendance', 'day', String(sectionId), boot.today, boot.session?.id],
    queryFn: () =>
      api.get<ClassDay>(
        `/attendance/day${query({ section_id: sectionId, date: boot.today, session_id: boot.session?.id })}`,
      ),
  });
  const d = day.data;
  const away = d?.students.filter((s) => s.status === 'absent' || s.status === 'leave').length ?? 0;
  return (
    <Link to={`/attendance/class/${sectionId}?date=${boot.today}`} className="item">
      <Icon name="students" />
      <span className="grow">
        <span className="title" style={{ display: 'block' }}>
          {t('Attendance today')}
        </span>
        <span className="sub" style={{ display: 'block' }}>
          {!d
            ? '…'
            : d.day_off
              ? t('Day off: {name}', { name: t(d.day_off) })
              : d.marked
                ? t('{n} present · {a} absent', { n: d.students.length - away, a: away })
                : t('Not marked yet. Tap to mark.')}
        </span>
      </span>
      {d &&
        !d.day_off &&
        (d.marked ? <Badge tone="green">{t('Marked')}</Badge> : <Badge>{t('To do')}</Badge>)}
      <Icon name="chevron" />
    </Link>
  );
}

/** Today's periods: own classes, extra classes to cover for someone away, and classes given away. */
function MyDay() {
  const boot = useBoot();
  const day = useQuery({
    queryKey: ['timetable', 'mine', boot.today],
    queryFn: () => api.get<MyTimetableDay>(`/timetable/mine${query({ date: boot.today })}`),
  });
  const d = day.data;
  if (!d || d.day_off) return null;
  return (
    <section className="stack">
      <h2>{t('My periods today')}</h2>
      {d.away && (
        <p className="note info">{t('You are away today. The office arranges your classes.')}</p>
      )}
      {d.periods.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          {t('No periods for you in the timetable today.')}
        </p>
      ) : (
        <ul className="list">
          {d.periods.map((p, i) => (
            <li key={`${p.period_id}-${p.kind}-${i}`}>
              <div className="item" style={{ cursor: 'default' }}>
                <span className="period-no">{p.period}</span>
                <span className="grow">
                  <span className="title" style={{ display: 'block' }}>
                    {p.class}
                    {p.subject ? ` · ${p.subject}` : ''}
                  </span>
                  <span className="sub" style={{ display: 'block' }}>
                    {[
                      p.starts ? `${p.starts}${p.ends ? `–${p.ends}` : ''}` : '',
                      p.kind === 'extra'
                        ? t('Covering for {name}', { name: p.other ?? '' })
                        : p.kind === 'given'
                          ? p.other
                            ? t('{name} takes this class', { name: p.other })
                            : t('Not arranged yet')
                          : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {p.kind === 'extra' && <Badge tone="red">{t('Extra')}</Badge>}
                {p.kind === 'given' && <Badge tone="grey">{t('Away')}</Badge>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A teacher's own classes: attendance, marks, fee reminders, timetable and leave in one place. */
export function MyClassPage() {
  const boot = useBoot();
  const mine = useMyTeaching();
  const [picked, setPicked] = useState('');
  const m = mine.data;
  // Every class the teacher teaches: class-teacher classes first, then subject classes.
  const classes = [
    ...(m?.classes ?? []).map((c) => ({
      section_id: c.section_id,
      label: c.label,
      own: true,
      subjects: [] as string[],
    })),
    ...[...new Set((m?.subjects ?? []).map((s) => s.section_id))]
      .filter((id) => !(m?.classes ?? []).some((c) => c.section_id === id))
      .map((id) => {
        const list = (m?.subjects ?? []).filter((s) => s.section_id === id);
        return {
          section_id: id,
          label: list[0]!.label,
          own: false,
          subjects: list.map((s) => s.subject),
        };
      }),
  ];
  const current = classes.find((c) => String(c.section_id) === picked) ?? classes[0];
  const links = (
    <ul className="list">
      {boot.can('marks.view') && boot.modules.marks !== false && (
        <li>
          <Link to="/marks" className="item">
            <Icon name="report" />
            <span className="grow title">{t('Exams and marks')}</span>
            <Icon name="chevron" />
          </Link>
        </li>
      )}
      {m?.staff && boot.can('timetable.view') && boot.modules.timetable !== false && (
        <li>
          <Link to={`/timetable?teacher=${m.staff.id}`} className="item">
            <Icon name="calendar" />
            <span className="grow title">{t('My timetable')}</span>
            <Icon name="chevron" />
          </Link>
        </li>
      )}
      {boot.can('hr.me') && boot.modules.hr !== false && (
        <>
          <li>
            <Link to="/hr/me" className="item">
              <Icon name="calendar" />
              <span className="grow title">{t('My attendance and holidays')}</span>
              <Icon name="chevron" />
            </Link>
          </li>
          <li>
            <Link to="/hr/my-pay" className="item">
              <Icon name="wallet" />
              <span className="grow title">{t('My payslips')}</span>
              <Icon name="chevron" />
            </Link>
          </li>
        </>
      )}
      {boot.can('hr.leave.own') && boot.modules.hr !== false && (
        <li>
          <Link to="/hr/my-leave" className="item">
            <Icon name="clock" />
            <span className="grow title">{t('My leave')}</span>
            <Icon name="chevron" />
          </Link>
        </li>
      )}
    </ul>
  );
  return (
    <div className="stack">
      <PageHead
        title={
          current
            ? current.own
              ? t('My class: {name}', { name: current.label })
              : t('{name} · {subjects}', {
                  name: current.label,
                  subjects: current.subjects.join(', '),
                })
            : t('My class')
        }
        sub={
          current && !current.own
            ? t('You teach this class. Mark attendance and enter marks for your subject.')
            : undefined
        }
      />
      {m?.staff && <CheckInCard />}
      {m?.staff && boot.can('timetable.view') && boot.modules.timetable !== false && <MyDay />}
      <ErrorNote error={mine.error} />
      {mine.isPending ? (
        <Loading />
      ) : !m?.staff ? (
        <p className="note warn">
          {t(
            'Your login is not linked to a staff member yet. Ask the admin to link it under Logins.',
          )}
        </p>
      ) : (
        <>
          {classes.length > 1 && (
            <div className="card">
              <SelectField
                label={t('Class')}
                value={String(current?.section_id ?? '')}
                onChange={setPicked}
                options={classes.map((c) => ({
                  value: String(c.section_id),
                  label: c.own
                    ? t('{name} (class teacher)', { name: c.label })
                    : `${c.label} · ${c.subjects.join(', ')}`,
                }))}
              />
            </div>
          )}
          {!current ? (
            <Empty icon="students">
              {t(
                'No class is given to you this session. Ask the admin to make you a class teacher or subject teacher.',
              )}
            </Empty>
          ) : (
            <>
              <ul className="list">
                {boot.can('attendance.mark') && boot.modules.attendance !== false && (
                  <li>
                    <TodayAttendance sectionId={current.section_id} />
                  </li>
                )}
              </ul>
              {links}
              {current.own && boot.can('fees.remind') && boot.modules.fees !== false && (
                <ClassReminders sectionId={current.section_id} />
              )}
            </>
          )}
          {!current && links}
        </>
      )}
    </div>
  );
}
