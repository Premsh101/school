import { Hono } from 'hono';
import { ROLE_LABELS, rolesOf, seesAllBranches } from '../../shared/permissions';
import { userInput, type UserInput } from '../../shared/schemas';
import type { UserRow } from '../../shared/types';
import type { AppEnv } from '../env';
import { audit } from './audit';
import { requirePermission } from './auth';
import { AppError, intParam, notFound, parse } from './errors';
import { hashPassword } from './password';

// Logins are created only here, by the admin. There is no sign-up.
export const userRoutes = new Hono<AppEnv>();
userRoutes.use('/users/*', requirePermission('users.manage'));
userRoutes.use('/users', requirePermission('users.manage'));

type Row = Omit<UserRow, 'branch_ids' | 'extra_roles'> & {
  branch_ids: string | null;
  extra_roles: string;
};
const toUser = (r: Row): UserRow => ({
  ...r,
  extra_roles: rolesOf(r.role, r.extra_roles).slice(1),
  branch_ids: r.branch_ids ? r.branch_ids.split(',').map(Number) : [],
});

const SELECT = `SELECT u.id, u.username, u.name, u.role, u.extra_roles, u.active, u.must_change_password,
  (SELECT id FROM staff WHERE user_id = u.id) AS staff_id,
  (SELECT group_concat(branch_id) FROM user_branches WHERE user_id = u.id) AS branch_ids FROM users u`;

/**
 * Admin and management work in every school, so only accountants and teachers are given
 * schools. A teacher with no school ticked works in their own staff member's school.
 */
function schoolsFor(input: UserInput, staffBranch: number | null): number[] {
  if (seesAllBranches(input.role)) return [];
  if (input.branch_ids.length === 0 && staffBranch) return [staffBranch];
  if (input.branch_ids.length === 0) {
    throw new AppError(400, 'Tick at least one school for this login.', {
      branch_ids: 'Required',
    });
  }
  return input.branch_ids;
}

/** Checks the staff member to link (needed for a teacher) and returns their school. */
async function staffFor(db: D1Database, input: UserInput, userId: number | null) {
  if (input.role !== 'teacher' && input.extra_roles.length > 0)
    throw new AppError(400, 'Only a teacher can be given the accountant role as well.', {
      extra_roles: 'Teachers only',
    });
  if (input.staff_id === null) {
    if (input.role === 'teacher')
      throw new AppError(400, 'Choose the staff member this teacher login is for.', {
        staff_id: 'Required',
      });
    return null;
  }
  const staff = await db
    .prepare('SELECT id, name, branch_id, user_id, active FROM staff WHERE id = ?')
    .bind(input.staff_id)
    .first<{
      id: number;
      name: string;
      branch_id: number;
      user_id: number | null;
      active: number;
    }>();
  if (!staff) throw notFound('Staff member');
  if (!staff.active && input.role === 'teacher')
    throw new AppError(
      400,
      `${staff.name} is no longer on the staff. Switch them on under Staff first.`,
      {
        staff_id: 'Not on the staff',
      },
    );
  if (
    input.role === 'teacher' &&
    input.branch_ids.length > 0 &&
    !input.branch_ids.includes(staff.branch_id)
  )
    throw new AppError(400, `Tick ${staff.name}'s own school for this teacher login.`, {
      branch_ids: 'Their school is not ticked',
    });
  if (staff.user_id !== null && staff.user_id !== userId)
    throw new AppError(409, `${staff.name} already has another login.`, {
      staff_id: 'Already has a login',
    });
  return staff;
}

/** Statements that link the login to its staff member (and unlink any earlier one). */
function linkStaff(db: D1Database, userRef: string, staffId: number | null, bind: unknown) {
  return [
    db.prepare(`UPDATE staff SET user_id = NULL WHERE user_id = ${userRef}`).bind(bind),
    db.prepare(`UPDATE staff SET user_id = ${userRef} WHERE id = ?2`).bind(bind, staffId ?? 0),
  ];
}

const uniqueError = (e: unknown, username: string) => {
  if (e instanceof Error && /UNIQUE constraint/i.test(e.message)) {
    return new AppError(409, `Username ${username} is already taken. Choose another.`, {
      username: 'Already taken',
    });
  }
  if (e instanceof Error && /FOREIGN KEY/i.test(e.message)) return notFound('School');
  return e;
};

userRoutes.get('/users', async (c) => {
  const { results } = await c.env.DB.prepare(
    `${SELECT} ORDER BY u.active DESC, u.name LIMIT 500`,
  ).all<Row>();
  return c.json(results.map(toUser));
});

userRoutes.post('/users', async (c) => {
  const db = c.env.DB;
  const input = parse(userInput, await c.req.json());
  if (!input.password)
    throw new AppError(400, 'Enter a first password for the new login.', { password: 'Required' });
  const staff = await staffFor(db, input, null);
  const schools = schoolsFor(input, staff?.branch_id ?? null);
  const now = new Date().toISOString();
  try {
    await db.batch([
      db
        .prepare(
          // must_change_password = 1: the person chooses their own password at first sign-in.
          `INSERT INTO users (username, name, password_hash, role, extra_roles, active, must_change_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(
          input.username,
          input.name,
          await hashPassword(input.password),
          input.role,
          input.extra_roles.join(','),
          input.active ? 1 : 0,
          now,
          now,
        ),
      audit(c, {
        action: 'create',
        entity: 'user',
        entity_id: 'last',
        summary: `Added login ${input.username} (${ROLE_LABELS[input.role]})`,
      }),
      db
        .prepare(
          'INSERT INTO user_branches (user_id, branch_id) SELECT (SELECT id FROM users WHERE username = ?1), value FROM json_each(?2)',
        )
        .bind(input.username, JSON.stringify(schools)),
      ...linkStaff(
        db,
        '(SELECT id FROM users WHERE username = ?1)',
        staff?.id ?? null,
        input.username,
      ),
    ]);
  } catch (e) {
    throw uniqueError(e, input.username);
  }
  return c.json({ ok: true });
});

userRoutes.put('/users/:id', async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = intParam(c.req.param('id'), 'Login');
  const body = (await c.req.json()) as { username?: unknown };
  const input = parse(userInput, body);
  const existing = await db.prepare(`${SELECT} WHERE u.id = ?`).bind(id).first<Row>();
  if (!existing) throw notFound('Login');
  // An older username written like a phone number (09876543210) is kept as it is unless changed.
  if (
    String(body.username ?? '')
      .trim()
      .toLowerCase() === existing.username.toLowerCase()
  )
    input.username = existing.username;
  const self = id === actor.id;
  if (self && (input.role !== actor.role || !input.active)) {
    throw new AppError(400, 'You cannot change your own role or switch off your own login.');
  }
  if (existing.role === 'admin' && (input.role !== 'admin' || !input.active)) {
    const others = await db
      .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?")
      .bind(id)
      .first<{ n: number }>();
    if (!others || others.n === 0)
      throw new AppError(
        400,
        'There must always be one admin who is switched on. Make someone else an admin first.',
      );
  }
  const staff = await staffFor(db, input, id);
  const schools = schoolsFor(input, staff?.branch_id ?? null);
  const now = new Date().toISOString();
  const statements = [
    db
      .prepare(
        'UPDATE users SET username = ?, name = ?, role = ?, extra_roles = ?, active = ?, updated_at = ? WHERE id = ?',
      )
      .bind(
        input.username,
        input.name,
        input.role,
        input.extra_roles.join(','),
        input.active ? 1 : 0,
        now,
        id,
      ),
    ...linkStaff(db, '?1', staff?.id ?? null, id),
    db.prepare('DELETE FROM user_branches WHERE user_id = ?').bind(id),
    db
      .prepare('INSERT INTO user_branches (user_id, branch_id) SELECT ?1, value FROM json_each(?2)')
      .bind(id, JSON.stringify(schools)),
    audit(c, {
      action: 'update',
      entity: 'user',
      entity_id: id,
      summary: `Edited login ${input.username}${input.password ? ' and reset password' : ''}`,
      details: {
        role: input.role,
        extra_roles: input.extra_roles,
        staff_id: staff?.id ?? null,
        active: input.active,
        branch_ids: schools,
      },
    }),
  ];
  if (input.password) {
    statements.push(
      db
        // Someone else's reset password is only a first password: they must choose their own.
        .prepare('UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?')
        .bind(await hashPassword(input.password), self ? 0 : 1, id),
    );
  }
  // A new password, or switching the login off, signs that person out everywhere.
  // An admin changing their own password here stays signed in on this device only.
  if (input.password && self) {
    statements.push(
      db
        .prepare('DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?')
        .bind(id, actor.session_id),
    );
  } else if (input.password || !input.active) {
    statements.push(db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(id));
  }
  try {
    await db.batch(statements);
  } catch (e) {
    throw uniqueError(e, input.username);
  }
  return c.json({ ok: true });
});
