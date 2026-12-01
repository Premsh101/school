import { Hono } from 'hono';
import type { AuditRow, Paged } from '../../shared/types';
import type { AppEnv, Ctx } from '../env';
import { modules } from '../modules';
import { audit } from './audit';
import { can } from '../../shared/permissions';
import { currentUser, requirePermission } from './auth';
import { AppError } from './errors';
import { MAX_FAILS_PER_USERNAME_AND_IP } from './auth-routes';
import { newToken, verifyPassword } from './password';

/** Core tables in the order they must be restored (parents before children). */
const CORE_TABLES = [
  'branches',
  'academic_sessions',
  'classes',
  'sections',
  'subjects',
  'users',
  'user_branches',
  'students',
  'enrolments',
  'staff',
  'class_teachers',
  'teacher_subjects',
  'settings',
  'audit_log',
];
export const backupTables = () => [...CORE_TABLES, ...modules.flatMap((m) => m.backupTables)];
export const BACKUP_FORMAT = 'school-app-backup';
export const BACKUP_VERSION = 1;
const CHUNK = 500;
const RESTORE_TOKEN_MINUTES = 60;

function assertTable(name: string): string {
  if (!backupTables().includes(name))
    throw new AppError(400, `"${name}" is not a table in this app.`);
  return name;
}

// ── Signed-in routes: audit log and backup download ─────────────────────────

export const platformRoutes = new Hono<AppEnv>();

platformRoutes.get('/audit', requirePermission('audit.view'), async (c) => {
  const db = c.env.DB;
  const page = Math.max(1, Number(c.req.query('page')) || 1);
  const size = 50;
  const [rows, count] = await db.batch([
    db
      .prepare(
        'SELECT id, at, user_name, action, entity, entity_id, branch_id, summary FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?',
      )
      .bind(size, (page - 1) * size),
    db.prepare('SELECT COUNT(*) AS n FROM audit_log'),
  ]);
  return c.json<Paged<AuditRow>>({
    rows: rows!.results as AuditRow[],
    page,
    page_size: size,
    total: (count!.results[0] as { n: number }).n,
  });
});

/** Table names and row counts, so the browser can download the backup piece by piece. */
platformRoutes.get('/backup', requirePermission('backup.manage'), async (c) => {
  const db = c.env.DB;
  const tables = backupTables();
  const [, ...counts] = await db.batch([
    audit(c, { action: 'export', entity: 'backup', summary: 'Downloaded a backup' }),
    ...tables.map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`)),
  ]);
  return c.json({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    tables: tables.map((name, i) => ({ name, rows: (counts[i]!.results[0] as { n: number }).n })),
  });
});

/** One page of a table. Small pages keep each request far inside the free CPU limit. */
platformRoutes.get('/backup/:table', requirePermission('backup.manage'), async (c) => {
  const table = assertTable(c.req.param('table'));
  const after = Number(c.req.query('after')) || 0;
  const { results } = await c.env.DB.prepare(
    `SELECT rowid AS _rowid, * FROM ${table} WHERE rowid > ? ${table === 'settings' ? "AND key NOT LIKE 'restore_token%'" : ''} ORDER BY rowid LIMIT ${CHUNK}`,
  )
    .bind(after)
    .all<Record<string, unknown>>();
  const next = results.length === CHUNK ? (results[results.length - 1]!._rowid as number) : null;
  return c.json({ rows: results.map(({ _rowid, ...row }) => (void _rowid, row)), next });
});

// ── Restore: only into an empty database (no users yet), so it needs no sign-in ──

export const restoreRoutes = new Hono<AppEnv>();

/**
 * Starts a restore. Allowed only before the school has any real students (demo schools do not
 * count), so live data can never be overwritten by mistake: by the signed-in admin on a new
 * installation, or, when no login exists because a restore was started and not finished, by
 * whoever started it: they must give that admin's username and password again. Otherwise
 * anyone on the internet could finish the restore with a login of their own.
 */
restoreRoutes.post('/restore/begin', async (c) => {
  const db = c.env.DB;
  const body = (await c.req.json().catch(() => ({}))) as { username?: unknown; password?: unknown };
  let owner: { username: string; password_hash: string } | null = null;
  const [users, students] = await db.batch([
    db.prepare('SELECT COUNT(*) AS n FROM users'),
    // Students of demo schools are sample data and do not count.
    db.prepare(
      `SELECT COUNT(*) AS n FROM students s WHERE NOT EXISTS (
         SELECT 1 FROM enrolments e JOIN branches b ON b.id = e.branch_id
          WHERE e.student_id = s.id AND b.is_demo = 1)`,
    ),
  ]);
  const noLogins = (users!.results[0] as { n: number }).n === 0;
  if (noLogins) {
    const started = await db
      .prepare("SELECT value FROM settings WHERE key = 'restore_token_owner'")
      .first<{ value: string }>();
    if (started) {
      owner = JSON.parse(started.value) as { username: string; password_hash: string };
      await assertRestoreOwner(c, owner, body);
    }
  } else {
    const user = await currentUser(c);
    if (!user || user.must_change_password || !can(user.roles, 'backup.manage')) {
      throw new AppError(403, 'Only the admin can restore a backup. Sign in as the admin first.');
    }
    if ((students!.results[0] as { n: number }).n > 0) {
      throw new AppError(
        403,
        'A backup can only be restored before any students are added, so that live data is never overwritten.',
      );
    }
    // Remember who started it: only they can pick it up again if it is not finished.
    const row = await db
      .prepare('SELECT username, password_hash FROM users WHERE id = ?')
      .bind(user.id)
      .first<{ username: string; password_hash: string }>();
    owner = row ?? null;
  }
  const token = newToken();
  // Everything that came with the app (school, branches, session, fee chart, the admin login)
  // is cleared first, so the backup replaces it completely instead of mixing with it. The
  // logins in the backup are the ones to use afterwards. Classes are fixed and stay.
  const keep = ['classes', 'audit_log'];
  const clear = [...backupTables()].reverse().filter((t) => !keep.includes(t));
  await db.batch([
    db.prepare('DELETE FROM auth_sessions'),
    db.prepare('DELETE FROM login_attempts'),
    ...clear.map((t) => db.prepare(`DELETE FROM ${t}`)),
    db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('restore_token', ?)")
      .bind(token),
    db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('restore_token_at', ?)")
      .bind(String(Date.now())),
    ...(owner
      ? [
          db
            .prepare(
              "INSERT OR REPLACE INTO settings (key, value) VALUES ('restore_token_owner', ?)",
            )
            .bind(JSON.stringify(owner)),
        ]
      : []),
  ]);
  return c.json({ token, tables: backupTables() });
});

/** Checks the admin login that started an unfinished restore, with the same limit as sign-in. */
async function assertRestoreOwner(
  c: Ctx,
  owner: { username: string; password_hash: string },
  body: { username?: unknown; password?: unknown },
): Promise<void> {
  const db = c.env.DB;
  const ip = c.req.header('cf-connecting-ip') ?? 'local';
  const now = Math.floor(Date.now() / 1000);
  const tries = await db
    .prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND at > ?')
    .bind(ip, now - 15 * 60)
    .first<{ n: number }>();
  if ((tries?.n ?? 0) >= MAX_FAILS_PER_USERNAME_AND_IP)
    throw new AppError(429, 'Too many wrong attempts. Wait 15 minutes and try again.');
  const ok =
    typeof body.username === 'string' &&
    typeof body.password === 'string' &&
    body.username.trim().toLowerCase() === owner.username.toLowerCase() &&
    (await verifyPassword(body.password, owner.password_hash));
  if (!ok) {
    await db
      .prepare('INSERT INTO login_attempts (username, ip, at) VALUES (?, ?, ?)')
      .bind(owner.username.toLowerCase(), ip, now)
      .run();
    throw new AppError(
      403,
      'To finish this restore, enter the username and password of the admin login that started it.',
    );
  }
}

async function assertRestoreToken(db: D1Database, token: unknown): Promise<void> {
  const { results } = await db
    .prepare("SELECT key, value FROM settings WHERE key LIKE 'restore_token%'")
    .all<{ key: string; value: string }>();
  const map = Object.fromEntries(results.map((r) => [r.key, r.value]));
  const fresh = Date.now() - Number(map.restore_token_at ?? 0) < RESTORE_TOKEN_MINUTES * 60_000;
  if (typeof token !== 'string' || !map.restore_token || map.restore_token !== token || !fresh) {
    throw new AppError(
      403,
      'The restore has timed out or was not started. Start the restore again.',
    );
  }
}

restoreRoutes.post('/restore/chunk', async (c) => {
  const db = c.env.DB;
  const body = (await c.req.json()) as {
    token?: string;
    table?: string;
    rows?: Record<string, unknown>[];
  };
  await assertRestoreToken(db, body.token);
  const table = assertTable(String(body.table));
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) return c.json({ ok: true });
  if (rows.length > CHUNK) throw new AppError(400, 'Too many rows in one piece.');
  const columns = Object.keys(rows[0]!);
  if (columns.length === 0 || columns.some((col) => !/^[a-z][a-z0-9_]*$/.test(col))) {
    throw new AppError(
      400,
      `The backup file has a column this app does not understand in "${table}".`,
    );
  }
  const clean =
    table === 'settings' ? rows.filter((r) => !String(r.key).startsWith('restore_token')) : rows;
  try {
    await db
      .prepare(
        `INSERT OR REPLACE INTO ${table} (${columns.join(', ')})
         SELECT ${columns.map((col) => `j.value->>'${col}'`).join(', ')} FROM json_each(?) j`,
      )
      .bind(JSON.stringify(clean))
      .run();
  } catch (e) {
    // The database's own message is kept out of the answer: it names tables and columns.
    console.error(e);
    throw new AppError(
      400,
      `Could not restore "${table}". Check that the file is a backup from this app, then start the restore again.`,
    );
  }
  return c.json({ ok: true });
});

restoreRoutes.post('/restore/finish', async (c) => {
  const db = c.env.DB;
  const body = (await c.req.json()) as { token?: string };
  await assertRestoreToken(db, body.token);
  await db.batch([
    db.prepare("DELETE FROM settings WHERE key LIKE 'restore_token%'"),
    db.prepare('DELETE FROM auth_sessions'),
    db
      .prepare(
        `INSERT INTO audit_log (at, user_name, action, entity, summary) VALUES (?, 'System', 'restore', 'backup', 'Restored from a backup file')`,
      )
      .bind(new Date().toISOString()),
  ]);
  return c.json({ ok: true });
});
