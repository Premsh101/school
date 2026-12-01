import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ROLE_HINTS,
  ROLE_LABELS,
  ROLES,
  seesAllBranches,
  type Role,
} from '../../shared/permissions';
import type { StaffRow, UserRow } from '../../shared/types';
import { api } from '../app/api';
import { useBoot } from '../app/boot';
import { t } from '../app/i18n';
import { Icon } from '../components/icons';
import {
  Badge,
  Button,
  Check,
  Empty,
  ErrorNote,
  fieldErrors,
  Loading,
  PageHead,
  SelectField,
  Sheet,
  TextField,
  useToast,
} from '../components/ui';

export function UsersPage() {
  const boot = useBoot();
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null);
  const list = useQuery({ queryKey: ['users'], queryFn: () => api.get<UserRow[]>('/users') });
  return (
    <div>
      <PageHead title={t('Logins')}>
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Icon name="plus" />
          {t('Add login')}
        </Button>
      </PageHead>
      <ErrorNote error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : list.data && list.data.length > 0 ? (
        <ul className="list">
          {list.data.map((u) => (
            <li key={u.id}>
              <button type="button" className="item" onClick={() => setEditing(u)}>
                <span className="grow">
                  <span className="title" style={{ display: 'block' }}>
                    {u.name} <span className="muted">({u.username})</span>
                  </span>
                  <span className="sub" style={{ display: 'block' }}>
                    {[u.role, ...u.extra_roles].map((r) => t(ROLE_LABELS[r])).join(' + ')}
                    {seesAllBranches(u.role)
                      ? ` · ${t('All schools')}`
                      : ` · ${u.branch_ids.map(boot.branchName).join(', ')}`}
                  </span>
                </span>
                {!u.active && <Badge tone="grey">{t('Switched off')}</Badge>}
                {!!u.active && !!u.must_change_password && <Badge>{t('Not signed in yet')}</Badge>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>{t('No logins yet. Add one for each person who will use the app.')}</Empty>
      )}
      {editing && (
        <UserSheet user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function UserSheet({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const schools = boot.myBranches.filter((b) => b.active);
  const [f, setF] = useState({
    name: user?.name ?? '',
    username: user?.username ?? '',
    role: (user?.role ?? 'accountant') as Role,
    collects_fees: user?.extra_roles.includes('accountant') ?? false,
    staff_id: user?.staff_id ? String(user.staff_id) : '',
    // A new login starts with the school being worked in (or the only one) ticked.
    branch_ids:
      user?.branch_ids ??
      (boot.user.branch_id ? [boot.user.branch_id] : schools.length === 1 ? [schools[0]!.id] : []),
    password: '',
    active: user ? !!user.active : true,
  });
  const set =
    <K extends keyof typeof f>(key: K) =>
    (value: (typeof f)[K]) =>
      setF((old) => ({ ...old, [key]: value }));
  const save = useMutation({
    mutationFn: () => {
      const { collects_fees, staff_id, ...rest } = f;
      const body = {
        ...rest,
        branch_ids: seesAllBranches(f.role) ? [] : f.branch_ids,
        extra_roles: f.role === 'teacher' && collects_fees ? ['accountant'] : [],
        staff_id: staff_id ? Number(staff_id) : null,
      };
      return user ? api.put(`/users/${user.id}`, body) : api.post('/users', body);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['users'] });
      toast(t('Saved'));
      onClose();
    },
  });
  const err = fieldErrors(save.error);
  // Staff members without a login (and this login's own), for linking.
  const staff = useQuery({
    queryKey: ['staff', 'for-logins', 'all'],
    queryFn: () => api.get<StaffRow[]>('/staff?all=1'),
  });
  const staffOptions = (staff.data ?? [])
    .filter((s) => s.active && (s.user_id === null || s.user_id === user?.id))
    .map((s) => ({
      value: String(s.id),
      label: `${s.name}${s.phone ? ` · ${s.phone}` : ''} · ${boot.branchName(s.branch_id)}`,
    }));
  const chooseStaff = (id: string) => {
    const person = staff.data?.find((s) => String(s.id) === id);
    setF((old) => ({
      ...old,
      staff_id: id,
      // A teacher signs in with their phone number.
      name: old.name || person?.name || '',
      username:
        !old.username && person?.phone ? person.phone.replace(/\D/g, '').slice(-10) : old.username,
      branch_ids: old.branch_ids.length || !person ? old.branch_ids : [person.branch_id],
    }));
  };
  return (
    <Sheet title={user ? t('Edit login') : t('Add login')} onClose={onClose}>
      <SelectField
        label={t('Role')}
        value={f.role}
        hint={t(ROLE_HINTS[f.role])}
        onChange={(v) => set('role')(v as Role)}
        options={ROLES.map((r) => ({ value: r, label: t(ROLE_LABELS[r]) }))}
        error={err.role}
      />
      {f.role === 'teacher' && (
        <>
          <SelectField
            label={t('Staff member')}
            hint={t('Add the teacher under Staff first, with their phone number.')}
            value={f.staff_id}
            placeholder={t('Choose the teacher')}
            onChange={chooseStaff}
            options={staffOptions}
            error={err.staff_id}
          />
          <Check
            label={t('Also works the fee counter (accountant)')}
            checked={f.collects_fees}
            onChange={set('collects_fees')}
          />
        </>
      )}
      <TextField
        label={t('Name')}
        value={f.name}
        onChange={set('name')}
        error={err.name}
        required
      />
      <TextField
        label={f.role === 'teacher' ? t('Phone number (used to sign in)') : t('Username')}
        hint={
          f.role === 'teacher'
            ? t('The teacher signs in with this number and the first password below.')
            : t('An email like name@sps.com, or small letters and numbers')
        }
        value={f.username}
        onChange={set('username')}
        error={err.username}
        autoCapitalize="none"
        autoComplete="off"
        required
      />
      {!seesAllBranches(f.role) && (
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ fontWeight: 600, fontSize: '0.92rem' }}>
            {t('Schools this login works in')}
          </legend>
          {schools.map((b) => (
            <Check
              key={b.id}
              label={b.name}
              checked={f.branch_ids.includes(b.id)}
              onChange={(on) =>
                set('branch_ids')(
                  on ? [...f.branch_ids, b.id] : f.branch_ids.filter((x) => x !== b.id),
                )
              }
            />
          ))}
          {err.branch_ids && <span className="err">{t('Tick at least one school')}</span>}
        </fieldset>
      )}
      <TextField
        label={user ? t('New first password') : t('First password')}
        hint={
          user
            ? t(
                'Leave empty to keep the current password. A new one signs the person out, and they choose their own at the next sign-in.',
              )
            : t(
                'At least 8 characters. Tell it to the person; they must choose their own password the first time they sign in.',
              )
        }
        type="password"
        value={f.password}
        onChange={set('password')}
        error={err.password}
        autoComplete="new-password"
      />
      {user && (
        <Check label={t('Login is switched on')} checked={f.active} onChange={set('active')} />
      )}
      <ErrorNote error={save.error} />
      <Button variant="primary" block busy={save.isPending} onClick={() => save.mutate()}>
        {t('Save')}
      </Button>
    </Sheet>
  );
}
