/** The contract of POST /api/app {action, ...input}. Browser and server both use these types. */
import type { z } from 'zod';
import type { branchSchema, loginSchema, profileSchema, settingsSchema, setupSchema, staffInviteSchema, staffUpdateSchema } from './schemas.js';
import type { AuditEntry, Branch, GymSettings, StaffView } from './types.js';

/** Everything the admin needs after sign-in. */
export interface Session { user: StaffView; settings: GymSettings; branches: Branch[] }

export interface ApiMap {
  'auth.status': [Record<string, never>, { configured: boolean; setupNeeded: boolean; session: Session | null }];
  'auth.setup': [z.input<typeof setupSchema>, { session: Session }];
  'auth.login': [z.input<typeof loginSchema>, { session: Session }];
  'auth.logout': [Record<string, never>, { ok: true }];
  'auth.forgot': [{ email: string }, { ok: true }];
  'me.update': [z.input<typeof profileSchema>, { user: StaffView }];
  'me.password': [Record<string, never>, { ok: true }];
  'settings.save': [z.input<typeof settingsSchema>, { settings: GymSettings }];
  'branches.list': [Record<string, never>, { branches: Branch[] }];
  'branches.save': [z.input<typeof branchSchema> & { id?: string }, { branch: Branch }];
  'branches.setActive': [{ id: string; active: boolean }, { branch: Branch }];
  'staff.list': [Record<string, never>, { staff: StaffView[] }];
  'staff.invite': [z.input<typeof staffInviteSchema>, { user: StaffView }];
  'staff.update': [z.input<typeof staffUpdateSchema> & { uid: string }, { user: StaffView }];
  'staff.resend': [{ uid: string }, { ok: true }];
  'audit.list': [{ from?: string; to?: string; uid?: string; type?: string }, { entries: AuditEntry[] }];
}
export type Action = keyof ApiMap;
export type ApiInput<A extends Action> = ApiMap[A][0];
export type ApiOutput<A extends Action> = ApiMap[A][1];

/** Error body. `code` is an i18n key (validation.*, auth.*, error.*), `field` names the bad form field. */
export interface ApiErrorBody { error: string; code: string; field?: string; vars?: Record<string, string | number> }

/** Header the admin sends on every call; the server refuses calls without it (blocks cross-site form posts). */
export const API_HEADER = 'X-Gym-App';
