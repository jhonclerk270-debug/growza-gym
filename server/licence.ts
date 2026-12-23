/**
 * Package locks and pause from Growza HQ (see packages/shared/src/licence.ts).
 * The server is the real protection: the admin only shows locks and an "Upgrade" button.
 */
import {
  DEFAULT_GYM_PACKAGES, GYM_FEATURES, GYM_PLANS, type GymFeature, type GymLicence, type GymPlan, type GymSettings, type Member, type StaffRole
} from '../packages/shared/src/index.js';
import { fetchLicence, type RawFields, type RawLicence } from '../api/_lib/licence.js';
import type { Deps, Input } from './def.js';
import { AppError } from './http.js';
import type { DocStore } from './store.js';

/** Raw HQ answer + package grid → this gym's licence (built-in defaults for anything missing). */
export function licenceOf(raw: RawLicence): GymLicence {
  const plan: GymPlan = (GYM_PLANS as string[]).includes(raw.plan) ? raw.plan as GymPlan : 'starter';
  const d = DEFAULT_GYM_PACKAGES[plan];
  const p = (raw.grid?.[plan] as RawFields | undefined)?.mapValue?.fields as RawFields | undefined;
  const f = p?.features?.mapValue?.fields as RawFields | undefined;
  const features = {} as Record<GymFeature, boolean>;
  for (const k of GYM_FEATURES) { const v = f?.[k]?.booleanValue; features[k] = typeof v === 'boolean' ? v : d.features[k]; }
  const n = Number(p?.maxMembers?.integerValue ?? p?.maxMembers?.doubleValue);
  return { hold: raw.hold, plan, features, maxMembers: Number.isFinite(n) && n >= 0 ? Math.floor(n) : d.maxMembers };
}

/** Live: read HQ (cached a minute). Tests and the demo pass no `licence` and run with no limits. */
export async function liveLicence(): Promise<GymLicence | null> {
  const raw = await fetchLicence();
  return raw ? licenceOf(raw) : null;
}
export const getLicence = (deps: Deps): Promise<GymLicence | null> => deps.licence ? deps.licence() : Promise.resolve(null);

/** Still allowed while the service is paused: signing in and out, own profile, and downloading a backup (the data is the gym's). */
const WHILE_PAUSED = new Set([
  'auth.status', 'auth.login', 'auth.logout', 'auth.forgot', 'me.update', 'me.password',
  'backup.info', 'backup.page', 'backup.done', 'desk.status', 'desk.logout', 'gate.status', 'gate.logout'
]);

/** Actions that belong to one feature. (Turning things off stays allowed: members.appOff, desk.pinOff.) */
const ACTION_FEATURE: Record<string, GymFeature> = {
  'website.get': 'website', 'website.save': 'website', 'website.image': 'website', 'site.lead': 'website',
  'leads.list': 'leads', 'leads.update': 'leads', 'leads.delete': 'leads',
  'members.app': 'memberApp', 'members.appInvite': 'memberApp', 'members.apps': 'memberApp',
  'requests.list': 'memberApp', 'requests.count': 'memberApp', 'requests.approve': 'memberApp', 'requests.reject': 'memberApp',
  'desk.login': 'counter', 'desk.add': 'counter', 'desk.newPin': 'counter', 'desk.pins': 'counter',
  'promos.save': 'promos', 'promos.check': 'promos',
  'pay.list': 'reports',
  'audit.list': 'auditLog'
};

const locked = () => new AppError(403, 'licence.locked');

/**
 * Throws when the package does not allow this call. `desk` = the call comes from a counter screen.
 * Runs after the permission check and before the action.
 */
export async function checkLicence(l: GymLicence | null, store: DocStore, action: string, input: Input, desk: boolean): Promise<void> {
  if (!l) return;
  if (l.hold) { if (!WHILE_PAUSED.has(action)) throw new AppError(402, 'licence.paused'); return; }
  const has = (k: GymFeature) => l.features[k] !== false;
  const f = ACTION_FEATURE[action];
  if (f && !has(f)) throw locked();
  if (desk && !has('counter') && action !== 'desk.status' && action !== 'desk.logout') throw locked();
  // attendance report (one member's own visits stay visible on their profile)
  if (action === 'checkin.range' && !input.memberId && !has('attendance')) throw locked();
  // a second branch
  if (action === 'branches.save' && !(typeof input.id === 'string' && input.id) && !has('branches')) throw locked();
  // staff roles: without them only receptionists can be added
  if ((action === 'staff.invite' || action === 'staff.update') && !has('staffRoles')) {
    const role = input.role as StaffRole | undefined;
    if (role && role !== 'receptionist' && action === 'staff.invite') throw locked();
    if (role && role !== 'receptionist' && action === 'staff.update') {
      const before = (await store.get<{ role: StaffRole }>(`users/${String(input.uid ?? '')}`))?.data;
      if (before && before.role !== role) throw locked();
    }
  }
  // own colours
  if (action === 'settings.save' && !has('branding') && typeof input.brandColor === 'string') {
    const cur = (await store.get<GymSettings>('settings/gym'))?.data;
    if (cur && cur.brandColor.toLowerCase() !== input.brandColor.toLowerCase()) throw locked();
  }
  // member limit
  if (l.maxMembers > 0 && (action === 'members.import' || (action === 'members.save' && !(typeof input.id === 'string' && input.id)))) {
    const have = (await store.query<Member>('members')).filter(d => !d.data.left).length;
    const adding = action === 'members.import' ? Math.min(300, Array.isArray(input.rows) ? input.rows.length : 0) : 1;
    if (have + adding > l.maxMembers) throw new AppError(403, 'licence.memberLimit', undefined, { max: l.maxMembers });
  }
}
