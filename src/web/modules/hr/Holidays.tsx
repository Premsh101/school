import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatDate } from '../../../shared/dates';
import type { Holiday } from '../../../shared/hr';
import { api } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Icon } from '../../components/icons';
import {
  Button,
  Check,
  Empty,
  ErrorNote,
  fieldErrors,
  Loading,
  PageHead,
  Sheet,
  TextField,
  useToast,
} from '../../components/ui';

/** Days off besides Sundays, per school. Leave and salary do not count them. */
export function HolidaysPage() {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: ['hr', 'holidays'],
    queryFn: () => api.get<Holiday[]>('/hr/holidays'),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.del(`/hr/holidays/${id}`),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['hr'] });
      toast(t('Holiday removed'));
    },
    onError: (e) => toast(e instanceof Error ? e.message : t('Could not remove it')),
  });
  return (
    <div className="stack">
      <PageHead
        title={t('Holidays')}
        back="/hr/attendance"
        sub={t('Sundays are always off. Add the other days the school is closed.')}
      >
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          {t('Add holiday')}
        </Button>
      </PageHead>
      <ErrorNote error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : list.data && list.data.length > 0 ? (
        <ul className="list">
          {list.data.map((h) => (
            <li key={h.id}>
              <div className="item" style={{ cursor: 'default' }}>
                <span className="kpi-icon" aria-hidden="true">
                  <Icon name="calendar" />
                </span>
                <span className="grow">
                  <span className="title" style={{ display: 'block' }}>
                    {h.name}
                  </span>
                  <span className="sub" style={{ display: 'block' }}>
                    {formatDate(h.date)}
                    {boot.branches.length > 1 ? ` · ${boot.branchName(h.branch_id)}` : ''}
                  </span>
                </span>
                <Button
                  small
                  variant="danger"
                  onClick={() => remove.mutate(h.id)}
                  aria-label={t('Remove {name}', { name: h.name })}
                >
                  {t('Remove')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon="calendar">{t('No holidays yet. Tap Add holiday.')}</Empty>
      )}
      {adding && <HolidaySheet onClose={() => setAdding(false)} />}
    </div>
  );
}

function HolidaySheet({ onClose }: { onClose: () => void }) {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [schools, setSchools] = useState<number[]>(boot.activeBranches.map((b) => b.id));
  const save = useMutation({
    mutationFn: () => api.post('/hr/holidays', { branch_ids: schools, date, name }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['hr'] });
      toast(t('Holiday added'));
      onClose();
    },
  });
  const err = fieldErrors(save.error);
  return (
    <Sheet title={t('Add holiday')} onClose={onClose}>
      <TextField label={t('Date')} type="date" value={date} onChange={setDate} error={err.date} />
      <TextField
        label={t('Name')}
        hint={t('For example Deepawali')}
        value={name}
        onChange={setName}
        error={err.name}
        maxLength={60}
      />
      {boot.activeBranches.length > 1 &&
        boot.activeBranches.map((b) => (
          <Check
            key={b.id}
            label={b.name}
            checked={schools.includes(b.id)}
            onChange={(on) =>
              setSchools((old) => (on ? [...old, b.id] : old.filter((x) => x !== b.id)))
            }
          />
        ))}
      <ErrorNote error={save.error} />
      <Button
        variant="primary"
        block
        busy={save.isPending}
        disabled={!date || !name.trim() || schools.length === 0}
        onClick={() => save.mutate()}
      >
        {t('Save')}
      </Button>
    </Sheet>
  );
}
