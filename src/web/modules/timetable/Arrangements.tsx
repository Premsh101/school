import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, formatDate } from '../../../shared/dates';
import type { ArrangementDay } from '../../../shared/timetable';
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
  TextField,
  useToast,
} from '../../components/ui';
import { useSchool } from '../hr/shared';

/** For each teacher who is away on a day: their classes, and who takes each one. */
export function ArrangementsPage() {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const { branchId, field } = useSchool();
  const [date, setDateRaw] = useState(boot.today);
  // Clearing the date box keeps the day that was showing.
  const setDate = (v: string) => {
    if (v) setDateRaw(v);
  };
  const [adding, setAdding] = useState('');
  const day = useQuery({
    queryKey: ['timetable', 'arrangements', branchId, date],
    queryFn: () =>
      api.get<ArrangementDay>(`/timetable/arrangements${query({ branch_id: branchId, date })}`),
    enabled: !!branchId,
  });
  const refresh = () => client.invalidateQueries({ queryKey: ['timetable'] });
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : t('Could not save'));
  const away = useMutation({
    mutationFn: (v: { staff_id: number; remove?: boolean }) =>
      api.post(v.remove ? '/timetable/away/remove' : '/timetable/away', {
        branch_id: branchId,
        date,
        staff_id: v.staff_id,
      }),
    onSuccess: async () => {
      setAdding('');
      await refresh();
    },
    onError: fail,
  });
  const arrange = useMutation({
    mutationFn: (v: {
      period_id: number;
      section_id: number;
      absent_staff_id: number;
      substitute_staff_id: number | null;
    }) => api.put('/timetable/arrangements', { branch_id: branchId, date, ...v }),
    onSuccess: async () => {
      await refresh();
      toast(t('Arrangement saved'));
    },
    onError: async (e) => {
      fail(e);
      await refresh();
    },
  });
  const d = day.data;
  const open = d?.away.reduce((n, a) => n + a.periods.filter((p) => !p.substitute_id).length, 0);

  return (
    <div className="stack">
      <PageHead
        title={t('Arrangements')}
        back="/timetable"
        sub={t('Who takes the classes of teachers who are away.')}
      >
        <Button onClick={() => window.print()}>
          <Icon name="print" />
          {t('Print')}
        </Button>
      </PageHead>
      <div className="card stack no-print">
        {field}
        <div className="day-pick">
          <Button onClick={() => setDate(addDays(date, -1))} aria-label={t('Day before')}>
            <Icon name="back" />
          </Button>
          <TextField label={t('Date')} type="date" value={date} onChange={setDate} />
          <Button onClick={() => setDate(addDays(date, 1))} aria-label={t('Next day')}>
            <span className="flip">
              <Icon name="back" />
            </span>
          </Button>
        </div>
      </div>
      <ErrorNote error={day.error} />
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school.')}</Empty>
      ) : day.isPending || !d ? (
        <Loading />
      ) : d.day_off ? (
        <p className="note info">
          {t('{date} is a day off ({name}).', { date: formatDate(date), name: t(d.day_off) })}
        </p>
      ) : (
        <>
          <p className="print-only">
            <strong>{t('Arrangements for {date}', { date: formatDate(date) })}</strong>
          </p>
          {d.away.length === 0 ? (
            <Empty icon="staff">
              {t(
                'Nobody is marked absent or on leave on this day. Mark staff attendance, or add a teacher below.',
              )}
            </Empty>
          ) : (
            <p className="muted small no-print">
              {open
                ? t('{n} classes still need someone.', { n: open })
                : t('Every class is arranged.')}
            </p>
          )}
          {d.away.map((a) => (
            <section key={a.staff_id} className="card stack">
              <div className="row">
                <h2>{a.name}</h2>
                <Badge tone="grey">{t(a.reason)}</Badge>
                {a.reason === 'Added by hand' && (
                  <Button
                    small
                    className="right no-print"
                    onClick={() => away.mutate({ staff_id: a.staff_id, remove: true })}
                  >
                    {t('Not away')}
                  </Button>
                )}
              </div>
              {a.periods.length === 0 ? (
                <p className="muted">{t('No classes in the timetable on this day.')}</p>
              ) : (
                <ul className="arr-list">
                  {a.periods.map((p) => (
                    <li key={`${p.period_id}-${p.section_id}`}>
                      <span className="arr-what">
                        <strong>
                          {t('Period {period}', { period: p.period })} · {p.class}
                        </strong>
                        <span className="muted small">{p.subject}</span>
                      </span>
                      <SelectField
                        label={t('Taken by')}
                        hideLabel
                        value={p.substitute_id ? String(p.substitute_id) : ''}
                        placeholder={p.free.length ? t('Nobody yet') : t('Nobody is free')}
                        disabled={arrange.isPending}
                        onChange={(v) =>
                          arrange.mutate({
                            period_id: p.period_id,
                            section_id: p.section_id,
                            absent_staff_id: a.staff_id,
                            substitute_staff_id: v ? Number(v) : null,
                          })
                        }
                        options={p.free.map((f) => ({
                          value: String(f.id),
                          label: f.arrangements
                            ? t('{name} ({n} this month)', { name: f.name, n: f.arrangements })
                            : f.name,
                        }))}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          <div className="card stack no-print">
            <SelectField
              label={t('Add a teacher who is away')}
              hint={t(
                'Use this before attendance is marked. Absent and on-leave staff appear by themselves.',
              )}
              value={adding}
              placeholder={t('Choose a teacher')}
              onChange={setAdding}
              options={d.teachers.map((x) => ({ value: String(x.id), label: x.name }))}
            />
            <Button
              disabled={!adding}
              busy={away.isPending}
              onClick={() => away.mutate({ staff_id: Number(adding) })}
            >
              {t('Add')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
