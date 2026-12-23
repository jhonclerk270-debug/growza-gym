/** Shared pieces of every action: dependencies, request context, the action shape and input parsing. */
import type { z } from 'zod';
import { type DeskScreen, type GymLicence, type Permission, type StaffUser, firstError } from '../packages/shared/src/index.js';
import { AppError } from './http.js';
import type { Identity } from './identity.js';
import type { Actor } from './repo.js';
import type { DocStore } from './store.js';

export interface Deps {
  store: DocStore;
  identity: Identity;
  sessionSecret: string;
  /** Signs member QR cards (same secret and format as the classic app). */
  qrSecret: string;
  adminPin: string;
  /** The server's own Firebase login: never allowed as a staff account. */
  serverEmail: string;
  configured: boolean;
  /** Growza HQ package + pause (live only; tests and the demo leave it out = no limits). */
  licence?: () => Promise<GymLicence | null>;
}

export interface Ctx {
  deps: Deps;
  ip: string;
  now: number;
  user: StaffUser | null;
  /** Start a session for this user (null = sign out). */
  signIn(user: StaffUser | null): void;
  /** True when the caller is the check-in screen (signed in with the check-in PIN, not a staff account). */
  gateDevice: boolean;
  /** Sign the check-in screen in with this PIN version (null = sign out). */
  gateSignIn(v: number | null): void;
  /** The person signed in on a staff screen (/reception, /cashier, /manager) when the call comes from one. */
  deskUser: StaffUser | null;
  /** Sign a staff screen in (null = sign this screen out). */
  deskSignIn(s: { user: StaffUser; pv: number; screen: DeskScreen } | null): void;
}
export type Input = Record<string, unknown>;
/** gate: the check-in screen may call it too (with no staff account). */
export interface Def { public?: boolean; perm?: Permission; gate?: boolean; run(ctx: Ctx, input: Input, user: StaffUser): Promise<unknown> }

export function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (!r.success) { const e = firstError(r.error); throw new AppError(400, e.key as never, e.field); }
  return r.data;
}
export const actorOf = (u: StaffUser): Actor => ({ uid: u.uid, name: u.name, role: u.role });
