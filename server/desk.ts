/**
 * Staff screens: today one, /reception (the counter: receptionist + cashier). A page of its own for the counter PC or tablet.
 * Each person signs in with their OWN 6-digit PIN, made by the owner in the admin (Staff screens),
 * so every payment and check-in still shows who did it.
 *
 * - PINs live in secure/desks {list: [{uid, pin, v, at}]}. Only the owner (settings.edit) can see or change them.
 * - A screen session is its own signed cookie (gym_desk_<screen>, signed with a different prefix than the admin login),
 *   so a screen never becomes an admin login and the owner's own /app login on the same PC is untouched.
 * - The cookie holds {uid, sv, pv, screen}: switching the person off, changing their role, or a new PIN signs the screen out.
 * - On a screen the server allows only DESK_ACTIONS, and the person's role must match the screen.
 *   Their role's permissions still apply on top (a cashier can never see reports, etc.).
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  type Action, DESK_ROLE, DESK_SCREENS, type DeskPin, type DeskScreen, type Session, type StaffUser,
  deskAddSchema, deskOf
} from '../packages/shared/src/index.js';
import { actorOf, type Def, parse } from './def.js';
import { AppError } from './http.js';
import { audit, clearFailures, countFailure, getSettings, getUser, listBranches, lockedFor, newId, staffView } from './repo.js';
import type { DocStore } from './store.js';

/** One cookie per screen, so a PC can have the reception and cashier screens open side by side. */
export const deskCookie = (s: DeskScreen) => `gym_desk_${s}`;
/** A screen signs out after 12 hours without use, and 7 days after the PIN was typed at the latest. */
export const DESK_IDLE_MS = 12 * 3600_000;
export const DESK_MAX_MS = 7 * 864e5;

export interface DeskEntry { uid: string; pin: string; v: number; at: number }
interface DesksDoc { list: DeskEntry[] }
export interface DeskSession { uid: string; sv: number; pv: number; screen: DeskScreen; start: number; iat: number }

export const isDeskScreen = (s: unknown): s is DeskScreen => typeof s === 'string' && (DESK_SCREENS as readonly string[]).includes(s);

/** What a staff screen may call at all. Everything else (staff, settings, website, audit, PINs) stays in the owner's admin. */
export const DESK_ACTIONS: ReadonlySet<Action> = new Set<Action>([
  'desk.status', 'desk.login', 'desk.logout', 'branches.list', 'dash.summary', 'staff.trainers',
  'members.list', 'members.get', 'members.save', 'members.cancel', 'members.restore', 'members.freeze', 'members.unfreeze',
  'members.card', 'members.newCard', 'members.photo', 'members.reminded',
  'plans.list', 'promos.check',
  'pay.sale', 'pay.upgradeQuote', 'pay.upgrade', 'pay.dues', 'pay.duesList', 'receipt.get',
  'checkin.scan', 'checkin.find', 'checkin.enter', 'checkin.day', 'checkin.checkout', 'checkin.range', 'alerts.list', 'alerts.since', 'alerts.seen',
  'leads.list', 'leads.update', 'leads.delete',
  'requests.list', 'requests.count', 'requests.approve', 'requests.reject'
]);

const getDesks = async (store: DocStore): Promise<DeskEntry[]> => (await store.get<DesksDoc>('secure/desks'))?.data.list ?? [];
export const deskEntry = async (store: DocStore, uid: string) => (await getDesks(store)).find(d => d.uid === uid) ?? null;

const sign = (secret: string, p: string) => createHmac('sha256', secret).update(`desk:${p}`).digest('base64url');
export function encodeDesk(secret: string, d: DeskSession): string {
  const p = Buffer.from(JSON.stringify(d)).toString('base64url');
  return `${p}.${sign(secret, p)}`;
}
/** The screen session, or null when missing, forged, idle too long or too old. */
export function decodeDesk(secret: string, token: string, now = Date.now()): DeskSession | null {
  const [p, s] = token.split('.');
  if (!p || !s || secret.length < 32) return null;
  const want = Buffer.from(sign(secret, p)), got = Buffer.from(s);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as DeskSession;
    if (typeof d.uid !== 'string' || typeof d.sv !== 'number' || typeof d.pv !== 'number' || !isDeskScreen(d.screen)) return null;
    if (typeof d.start !== 'number' || typeof d.iat !== 'number') return null;
    if (now - d.iat > DESK_IDLE_MS || now - d.start > DESK_MAX_MS || d.iat > now + 60_000) return null;
    return d;
  } catch { return null; }
}
export const deskMaxAge = (d: DeskSession, now = Date.now()) => Math.min(DESK_IDLE_MS, d.start + DESK_MAX_MS - now) / 1000;

/** The person behind a screen cookie, if it is still valid for this screen. */
export async function deskUser(store: DocStore, d: DeskSession, screen: DeskScreen): Promise<StaffUser | null> {
  if (d.screen !== screen) return null;
  const [user, entry] = await Promise.all([getUser(store, d.uid), deskEntry(store, d.uid)]);
  if (!user || !entry || !user.active || user.sv !== d.sv || entry.v !== d.pv || DESK_ROLE[screen] !== user.role) return null;
  return user;
}

async function deskSession(store: DocStore, user: StaffUser): Promise<Session> {
  const [settings, branches] = await Promise.all([getSettings(store), listBranches(store)]);
  return { user: staffView(user), settings, branches: branches.filter(b => user.branchIds.includes(b.id)) };
}

/** A new PIN for this person, different from every other screen PIN. */
async function makePin(store: DocStore, uid: string, now: number): Promise<DeskEntry> {
  let made: DeskEntry | null = null;
  await store.mutate<DesksDoc>('secure/desks', cur => {
    const list = cur?.list ?? [];
    const old = list.find(d => d.uid === uid);
    let pin = '';
    do pin = String(randomInt(100000, 1000000)); while (list.some(d => d.pin === pin));
    made = { uid, pin, v: (old?.v ?? 0) + 1, at: now };
    return { data: { list: [...list.filter(d => d.uid !== uid), made] } };
  });
  return made!;
}
const view = (e: DeskEntry): DeskPin => ({ uid: e.uid, pin: e.pin, at: e.at });

/** Only people of a screen role (receptionist) can have a PIN. */
async function screenPerson(store: DocStore, uid: string): Promise<StaffUser> {
  const u = await getUser(store, uid);
  if (!u) throw new AppError(404, 'error.notFound');
  if (!deskOf(u.role)) throw new AppError(400, 'error.forbidden', 'role');
  return u;
}

export const DESK_OPS = {
  /** What the screen needs on load. The session only when this screen is signed in. */
  'desk.status': {
    public: true,
    async run(ctx, input) {
      if (!ctx.deps.configured) return { configured: false, gym: '', session: null };
      if (!isDeskScreen(input.screen)) throw new AppError(400, 'error.notFound');
      const s = await getSettings(ctx.deps.store);
      return { configured: true, gym: s.name, session: ctx.deskUser ? await deskSession(ctx.deps.store, ctx.deskUser) : null };
    }
  },

  /** The person's own 6-digit PIN. 5 wrong tries from one network lock the screens for 15 minutes. */
  'desk.login': {
    public: true,
    async run(ctx, input) {
      const { store } = ctx.deps;
      const screen = input.screen;
      if (!isDeskScreen(screen)) throw new AppError(400, 'error.notFound');
      const key = `desk|${ctx.ip}`;
      const wait = await lockedFor(store, key, ctx.now);
      if (wait) throw new AppError(429, 'auth.locked', undefined, { minutes: wait });
      const pin = String(input.pin ?? '').replace(/\D/g, '');
      const given = Buffer.from(pin.padEnd(6, 'x').slice(0, 6));
      let hit: DeskEntry | null = null;
      for (const d of await getDesks(store)) if (timingSafeEqual(given, Buffer.from(d.pin.padEnd(6, 'x').slice(0, 6))) && pin.length === 6) hit = d;
      const user = hit && await getUser(store, hit.uid);
      if (!hit || !user || !user.active) {
        await countFailure(store, key, 5, ctx.now);
        throw new AppError(401, 'desk.wrongPin', 'pin');
      }
      const theirs = deskOf(user.role);
      if (theirs !== screen) throw new AppError(403, 'desk.wrongScreen', 'pin', { screen: theirs ?? '' });
      await clearFailures(store, key);
      await store.mutate<StaffUser>(`users/${user.uid}`, u => ({ data: u ? { ...u, lastLoginAt: ctx.now } : null }));
      ctx.deskSignIn({ user, pv: hit.v, screen });
      return { session: await deskSession(store, user) };
    }
  },

  'desk.logout': { public: true, async run(ctx) { ctx.deskSignIn(null); return { ok: true as const }; } },

  /* ----- owner only (admin → Staff screens) ----- */
  'desk.pins': {
    perm: 'settings.edit',
    async run(ctx) { return { pins: (await getDesks(ctx.deps.store)).map(view) }; }
  },

  /** A person who signs in only with a PIN (no email, no admin login). */
  'desk.add': {
    perm: 'settings.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(deskAddSchema, input);
      const known = new Set((await listBranches(store)).map(b => b.id));
      if (f.branchIds.some(id => !known.has(id))) throw new AppError(400, 'validation.oneBranch', 'branchIds');
      const user: StaffUser = { uid: `desk${newId(16)}`, email: '', name: f.name, phone: f.phone, role: 'receptionist', branchIds: f.branchIds, active: true, sv: 1, createdAt: ctx.now, updatedAt: ctx.now, invitedBy: me.uid };
      await store.set(`users/${user.uid}`, user);
      const pin = await makePin(store, user.uid, ctx.now);
      await audit(store, actorOf(me), { action: 'staff.create', targetType: 'user', targetId: user.uid, branchId: f.branchIds[0] ?? '', summary: `${user.name} (${user.role}) added with a screen PIN`, at: ctx.now });
      return { user: staffView(user), pin: view(pin) };
    }
  },

  /** A new PIN (also the first PIN for a person who already has an admin login). The old PIN and screen sign out. */
  'desk.newPin': {
    perm: 'settings.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const u = await screenPerson(store, String(input.uid ?? ''));
      const pin = await makePin(store, u.uid, ctx.now);
      await audit(store, actorOf(me), { action: 'staff.pin', targetType: 'user', targetId: u.uid, branchId: u.branchIds[0] ?? '', summary: `New screen PIN for ${u.name}`, at: ctx.now });
      return { pin: view(pin) };
    }
  },

  'desk.pinOff': {
    perm: 'settings.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const uid = String(input.uid ?? '');
      const u = await getUser(store, uid);
      if (!u) throw new AppError(404, 'error.notFound');
      await store.mutate<DesksDoc>('secure/desks', cur => ({ data: { list: (cur?.list ?? []).filter(d => d.uid !== uid) } }));
      await audit(store, actorOf(me), { action: 'staff.pin', targetType: 'user', targetId: uid, branchId: u.branchIds[0] ?? '', summary: `Screen PIN of ${u.name} removed`, at: ctx.now });
      return { ok: true as const };
    }
  }
} satisfies Partial<Record<Action, Def>>;
