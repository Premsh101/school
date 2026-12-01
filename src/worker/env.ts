import type { Context } from 'hono';
import type { Role } from '../shared/permissions';

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  role: Role;
  /** The main role and any extra roles (a teacher who also works the fee counter). */
  roles: Role[];
  /** Branches assigned to the user (accountants). Admin and management may use every branch. */
  assigned_branch_ids: number[];
  /** The school chosen at sign-in; null = all schools. */
  session_branch_id: number | null;
  /** The branches this request may touch ("All schools" = every non-demo school). Always use branchScope(). */
  scope: number[] | null;
  must_change_password: boolean;
  session_id: number;
}

export type AppEnv = {
  Bindings: { DB: D1Database; ASSETS?: Fetcher };
  Variables: { user: AuthUser };
};
export type Ctx = Context<AppEnv>;
