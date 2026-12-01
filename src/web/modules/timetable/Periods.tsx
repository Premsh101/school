import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Period, TimetableGrid } from '../../../shared/timetable';
import { api, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Icon } from '../../components/icons';
import {
  Badge,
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
import { useSchool } from '../hr/shared';

/** The periods and breaks of the school day, in order. */
export function PeriodsPage() {
  const boot = useBoot();
  const { branchId, field } = useSchool();
  const [editing, setEditing] = useState<Period | 'new' | null>(null);
  const grid = useQuery({
    queryKey: ['timetable', 'grid', branchId, boot.session?.id],
    queryFn: () =>
      api.get<TimetableGrid>(
        `/timetable/grid${query({ branch_id: branchId, session_id: boot.session?.id })}`,
      ),
    enabled: !!branchId,
  });
  return (
    <div className="stack">
      <PageHead
        title={t('Periods')}
        back="/timetable"
        sub={t('The periods and breaks of the day, in order. Times are optional.')}
      >
        {branchId && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Icon name="plus" />
            {t('Add period')}
          </Button>
        )}
      </PageHead>
      {field && <div className="card">{field}</div>}
      <ErrorNote error={grid.error} />
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school.')}</Empty>
      ) : grid.isPending ? (
        <Loading />
      ) : (
        <ul className="list">
          {(grid.data?.periods ?? []).map((p) => (
            <li key={p.id}>
              <button type="button" className="item" onClick={() => setEditing(p)}>
                <span className="grow">
                  <span className="title" style={{ display: 'block' }}>
                    {p.label}
                  </span>
                  <span className="sub" style={{ display: 'block' }}>
                    {p.starts ? `${p.starts}${p.ends ? ` – ${p.ends}` : ''}` : t('No time set')}
                  </span>
                </span>
                {!!p.is_break && <Badge tone="grey">{t('Break')}</Badge>}
                <Icon name="chevron" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && branchId && (
        <PeriodSheet
          branchId={branchId}
          period={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function PeriodSheet({
  branchId,
  period,
  onClose,
}: {
  branchId: number;
  period: Period | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    label: period?.label ?? '',
    is_break: period ? !!period.is_break : false,
    starts: period?.starts ?? '',
    ends: period?.ends ?? '',
  });
  const done = async (message: string) => {
    await client.invalidateQueries({ queryKey: ['timetable'] });
    toast(message);
    onClose();
  };
  const save = useMutation({
    mutationFn: (move: number) =>
      period
        ? api.put(`/timetable/periods/${period.id}`, { ...f, move })
        : api.post('/timetable/periods', { ...f, branch_id: branchId }),
    onSuccess: () => done(t('Saved')),
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/timetable/periods/${period!.id}`),
    onSuccess: () => done(t('Period removed')),
  });
  const err = fieldErrors(save.error);
  return (
    <Sheet title={period ? t('Edit period') : t('Add period')} onClose={onClose}>
      <TextField
        label={t('Name')}
        hint={t('For example I, II or Lunch')}
        value={f.label}
        onChange={(v) => setF((o) => ({ ...o, label: v }))}
        error={err.label}
        maxLength={20}
      />
      <Check
        label={t('This is a break (no classes)')}
        checked={f.is_break}
        onChange={(v) => setF((o) => ({ ...o, is_break: v }))}
      />
      <div className="grid2">
        <TextField
          label={t('Starts')}
          type="time"
          value={f.starts}
          onChange={(v) => setF((o) => ({ ...o, starts: v }))}
          error={err.starts}
        />
        <TextField
          label={t('Ends')}
          type="time"
          value={f.ends}
          onChange={(v) => setF((o) => ({ ...o, ends: v }))}
          error={err.ends}
        />
      </div>
      <ErrorNote error={save.error ?? remove.error} />
      <Button
        variant="primary"
        block
        busy={save.isPending}
        disabled={!f.label.trim()}
        onClick={() => save.mutate(0)}
      >
        {t('Save')}
      </Button>
      {period && (
        <>
          <div className="grid2">
            <Button onClick={() => save.mutate(-1)}>{t('Move earlier')}</Button>
            <Button onClick={() => save.mutate(1)}>{t('Move later')}</Button>
          </div>
          <Button variant="danger" block busy={remove.isPending} onClick={() => remove.mutate()}>
            {t('Remove this period')}
          </Button>
        </>
      )}
    </Sheet>
  );
}
