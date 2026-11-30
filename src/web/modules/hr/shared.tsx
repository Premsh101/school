import { useState } from 'react';
import { MONTH_NAMES } from '../../../shared/fees';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { SelectField } from '../../components/ui';

/** "2026-10" → "October 2026". */
export const monthLabel = (month: string): string =>
  `${t(MONTH_NAMES[Number(month.slice(5, 7)) - 1]!)} ${month.slice(0, 4)}`;

/** This month and the 23 before it, newest first (a list works on every phone, unlike a month box). */
export function monthOptions(today: string): { value: string; label: string }[] {
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  const out = [];
  for (let i = 0; i < 24; i++) {
    const value = `${year}-${String(month).padStart(2, '0')}`;
    out.push({ value, label: monthLabel(value) });
    month--;
    if (month === 0) {
      month = 12;
      year--;
    }
  }
  return out;
}

/** The school being worked on: the one chosen at sign-in, or a choice among the person's schools. */
export function useSchool() {
  const boot = useBoot();
  const schools = boot.activeBranches;
  const [picked, setChosen] = useState<number | ''>('');
  // With one school (the one chosen at sign-in, or in the top bar) there is nothing to choose,
  // and a choice made under "All schools" is dropped once that school is no longer in the list.
  const chosen: number | '' =
    schools.length === 1 ? schools[0]!.id : schools.some((b) => b.id === picked) ? picked : '';
  const field =
    schools.length > 1 ? (
      <SelectField
        label={t('School')}
        value={chosen}
        placeholder={t('Choose a school')}
        onChange={(v) => setChosen(v ? Number(v) : '')}
        options={schools.map((b) => ({ value: b.id, label: b.name }))}
      />
    ) : null;
  return { branchId: chosen, field, schools };
}
