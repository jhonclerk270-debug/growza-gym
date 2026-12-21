/** Every action of POST /api/app. `perm` is checked before `run`; `public` actions need no session. */
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import {
  type Action, type AuditEntry, type Branch, type GymSettings, type Session, type StaffUser,
  addDays, assignableRoles, branchSchema, can, canManageStaff, dayIn, dayStart, defaultSettings, isDay, loginSchema,
  profileSchema, REGIONS, settingsSchema, setupSchema, staffInviteSchema, staffUpdateSchema, zoneOffsetMinutes
} from '../packages/shared/src/index.js';
import { type Ctx, type Def, type Deps, type Input, actorOf, parse } from './def.js';
import { AppError } from './http.js';
import { OPS } from './ops.js';
import { activeOwners, audit, clearFailures, countFailure, diff, getSettings, getUser, listBranches, lockedFor, MAIN_BRANCH, newId, slug, staffView } from './repo.js';
import type { DocStore, Write } from './store.js';

/* ---------- helpers ---------- */
const sameText = (a: string, b: string) => {
  const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
};
const randomPassword = () => randomBytes(24).toString('base64url');

async function buildSession(store: DocStore, user: StaffUser): Promise<Session> {
  const [settings, branches] = await Promise.all([getSettings(store), listBranches(store)]);
  return { user: staffView(user), settings, branches: user.role === 'owner' ? branches : branches.filter(b => user.branchIds.includes(b.id)) };
}
async function userByEmail(store: DocStore, email: string) {
  return (await store.query<StaffUser>('users', { where: [['email', '==', email]], limit: 1 }))[0]?.data ?? null;
}

/* ---------- actions ---------- */
export type { Ctx, Def, Deps, Input };

const PHASE1 = {
  'auth.status': {
    public: true,
    async run(ctx) {
      if (!ctx.deps.configured) return { configured: false, setupNeeded: false, session: null };
      const setupNeeded = (await activeOwners(ctx.deps.store)).length === 0;
      return { configured: true, setupNeeded, session: ctx.user ? await buildSession(ctx.deps.store, ctx.user) : null };
    }
  },

  /** First owner account. Needs the ADMIN_PIN, works only while the gym has no owner. */
  'auth.setup': {
    public: true,
    async run(ctx, input) {
      const { store, identity } = ctx.deps;
      const key = `setup|${ctx.ip}`;
      const wait = await lockedFor(store, key, ctx.now);
      if (wait) throw new AppError(429, 'auth.locked', undefined, { minutes: wait });
      const f = parse(setupSchema, input);
      if ((await activeOwners(store)).length) throw new AppError(409, 'error.setupDone');
      if (!ctx.deps.adminPin || !sameText(f.pin, ctx.deps.adminPin)) { await countFailure(store, key, 5, ctx.now); throw new AppError(401, 'error.wrongPin', 'pin'); }
      if (f.email === ctx.deps.serverEmail.toLowerCase()) throw new AppError(400, 'staff.emailUsed', 'email');
      let made = await identity.createUser(f.email, f.password);
      if (made === 'exists') {
        const again = await identity.signIn(f.email, f.password);
        if (!again) throw new AppError(409, 'auth.emailTaken', 'email');
        made = again;
      }
      // One setup only, even if two people press the button at the same moment.
      if (!(await store.create('secure/setup', { uid: made.uid, at: ctx.now }))) throw new AppError(409, 'error.setupDone');
      await clearFailures(store, key);
      const region = f.region;
      const current = await getSettings(store);
      const settings: GymSettings = { ...(current.region === region ? current : { ...defaultSettings(region), name: current.name, city: current.city, phone: current.phone, whatsapp: current.whatsapp }), name: f.gymName, region, updatedAt: ctx.now };
      const branch: Branch = { id: MAIN_BRANCH, name: f.gymName, address: '', phone: settings.phone, capacity: 0, hours: '', active: true, createdAt: ctx.now, updatedAt: ctx.now };
      const user: StaffUser = { uid: made.uid, email: f.email, name: f.name, phone: '', role: 'owner', branchIds: [MAIN_BRANCH], active: true, sv: 1, language: REGIONS[region].language, theme: 'dark', createdAt: ctx.now, updatedAt: ctx.now, lastLoginAt: ctx.now };
      const writes: Write[] = [{ set: 'settings/gym', data: settings }, { set: `users/${user.uid}`, data: user }];
      if (!(await store.get(`branches/${MAIN_BRANCH}`))) writes.push({ set: `branches/${MAIN_BRANCH}`, data: branch });
      await store.commit(writes);
      await audit(store, actorOf(user), { action: 'auth.setup', targetType: 'user', targetId: user.uid, branchId: MAIN_BRANCH, summary: `Gym set up; owner account ${user.email} created`, at: ctx.now });
      ctx.signIn(user);
      return { session: await buildSession(store, user) };
    }
  },

  'auth.login': {
    public: true,
    async run(ctx, input) {
      const { store, identity } = ctx.deps;
      const f = parse(loginSchema, input);
      const ipKey = `login-ip|${ctx.ip}`, emailKey = `login-email|${f.email}`;
      const wait = Math.max(await lockedFor(store, ipKey, ctx.now), await lockedFor(store, emailKey, ctx.now));
      if (wait) throw new AppError(429, 'auth.locked', undefined, { minutes: wait });
      const hit = f.email === ctx.deps.serverEmail.toLowerCase() ? null : await identity.signIn(f.email, f.password);
      const user = hit && await getUser(store, hit.uid);
      if (!hit || !user) {
        await Promise.all([countFailure(store, ipKey, 20, ctx.now), countFailure(store, emailKey, 5, ctx.now)]);
        throw new AppError(401, 'auth.wrong');
      }
      if (!user.active) throw new AppError(403, 'auth.inactive');
      await clearFailures(store, emailKey);
      await store.mutate<StaffUser>(`users/${user.uid}`, u => ({ data: u ? { ...u, lastLoginAt: ctx.now } : null }));
      ctx.signIn(user);
      return { session: await buildSession(store, user) };
    }
  },

  'auth.logout': { public: true, async run(ctx) { ctx.signIn(null); return { ok: true }; } },

  /** Always answers ok, so nobody can find out which emails have accounts. */
  'auth.forgot': {
    public: true,
    async run(ctx, input) {
      const { store } = ctx.deps;
      const email = String(input.email ?? '').trim().toLowerCase().slice(0, 120);
      const key = `forgot|${ctx.ip}`;
      if (await lockedFor(store, key, ctx.now)) return { ok: true };
      await countFailure(store, key, 10, ctx.now); // at most 9 reset emails per 15 minutes per network
      const u = email.includes('@') ? await userByEmail(store, email) : null;
      if (u && u.active) await ctx.deps.identity.sendReset(u.email, '/app');
      return { ok: true };
    }
  },

  'me.update': {
    async run(ctx, input, me) {
      const f = parse(profileSchema, input);
      const next: StaffUser = { ...me, ...f, updatedAt: ctx.now };
      await ctx.deps.store.set(`users/${me.uid}`, next);
      const changes = diff(me, next, ['name', 'phone']);
      if (Object.keys(changes).length) await audit(ctx.deps.store, actorOf(me), { action: 'staff.update', targetType: 'user', targetId: me.uid, branchId: me.branchIds[0] ?? '', summary: `${me.name} updated their profile`, changes, at: ctx.now });
      return { user: staffView(next) };
    }
  },

  'me.password': { async run(ctx, _i, me) { if (me.email) await ctx.deps.identity.sendReset(me.email, '/app'); return { ok: true }; } },

  'settings.save': {
    perm: 'settings.edit',
    async run(ctx, input, me) {
      const f = parse(settingsSchema, input);
      const before = await getSettings(ctx.deps.store);
      const next: GymSettings = { ...before, ...f, updatedAt: ctx.now };
      await ctx.deps.store.set('settings/gym', next);
      await mirrorClassicSettings(ctx.deps.store, next, ctx.now);
      const changes = diff(before, next, Object.keys(f) as (keyof GymSettings)[]);
      if (Object.keys(changes).length) await audit(ctx.deps.store, actorOf(me), { action: 'settings.update', targetType: 'settings', targetId: 'gym', branchId: '', summary: `Settings changed: ${Object.keys(changes).join(', ')}`, changes, at: ctx.now });
      return { settings: next };
    }
  },

  'branches.list': {
    async run(ctx, _i, me) {
      const all = await listBranches(ctx.deps.store);
      return { branches: me.role === 'owner' ? all : all.filter(b => me.branchIds.includes(b.id)) };
    }
  },

  'branches.save': {
    perm: 'branches.manage',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(branchSchema, input);
      const id = typeof input.id === 'string' ? input.id : '';
      if (id) {
        const before = (await store.get<Branch>(`branches/${id}`))?.data;
        if (!before) throw new AppError(404, 'error.notFound');
        const next: Branch = { ...before, ...f, updatedAt: ctx.now };
        await store.set(`branches/${id}`, next);
        const changes = diff(before, next, ['name', 'address', 'phone', 'hours', 'capacity']);
        if (Object.keys(changes).length) await audit(store, actorOf(me), { action: 'branch.update', targetType: 'branch', targetId: id, branchId: id, summary: `Branch “${next.name}” changed`, changes, at: ctx.now });
        return { branch: next };
      }
      let newIdStr = slug(f.name);
      for (let i = 2; await store.get(`branches/${newIdStr}`); i++) newIdStr = `${slug(f.name).slice(0, 20)}-${i}`;
      const branch: Branch = { id: newIdStr, ...f, active: true, createdAt: ctx.now, updatedAt: ctx.now };
      if (!(await store.create(`branches/${branch.id}`, branch))) throw new AppError(409, 'common.error');
      await audit(store, actorOf(me), { action: 'branch.create', targetType: 'branch', targetId: branch.id, branchId: branch.id, summary: `Branch “${branch.name}” added`, at: ctx.now });
      return { branch };
    }
  },

  'branches.setActive': {
    perm: 'branches.manage',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const id = String(input.id ?? ''), active = input.active === true;
      const all = await listBranches(store);
      const b = all.find(x => x.id === id);
      if (!b) throw new AppError(404, 'error.notFound');
      if (!active && all.filter(x => x.active && x.id !== id).length === 0) throw new AppError(400, 'branches.lastOne');
      const next = { ...b, active, updatedAt: ctx.now };
      await store.set(`branches/${id}`, next);
      await audit(store, actorOf(me), { action: active ? 'branch.open' : 'branch.close', targetType: 'branch', targetId: id, branchId: id, summary: `Branch “${b.name}” ${active ? 'opened again' : 'closed'}`, at: ctx.now });
      return { branch: next };
    }
  },

  'staff.list': {
    perm: 'staff.view',
    async run(ctx, _i, me) {
      const all = (await ctx.deps.store.query<StaffUser>('users')).map(d => d.data);
      const mine = me.role === 'owner' ? all : all.filter(u => u.uid === me.uid || u.branchIds.some(b => me.branchIds.includes(b)));
      return { staff: mine.sort((a, b) => a.createdAt - b.createdAt).map(staffView) };
    }
  },

  'staff.invite': {
    perm: 'staff.manage',
    async run(ctx, input, me) {
      const { store, identity } = ctx.deps;
      const f = parse(staffInviteSchema, input);
      if (!assignableRoles(me).includes(f.role)) throw new AppError(403, 'error.forbidden', 'role');
      await checkBranches(store, me, f.branchIds);
      if (f.email === ctx.deps.serverEmail.toLowerCase() || await userByEmail(store, f.email)) throw new AppError(409, 'staff.emailUsed', 'email');
      const made = await identity.createUser(f.email, randomPassword());
      if (made === 'exists') throw new AppError(409, 'staff.emailUsed', 'email');
      const user: StaffUser = { uid: made.uid, email: f.email, name: f.name, phone: f.phone, role: f.role, branchIds: f.branchIds, active: true, sv: 1, createdAt: ctx.now, updatedAt: ctx.now, invitedBy: me.uid };
      await store.set(`users/${user.uid}`, user);
      await identity.sendReset(user.email, '/app');
      await audit(store, actorOf(me), { action: 'staff.create', targetType: 'user', targetId: user.uid, branchId: f.branchIds[0] ?? '', summary: `${user.name} (${user.role}) added`, at: ctx.now });
      return { user: staffView(user) };
    }
  },

  'staff.update': {
    perm: 'staff.manage',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const target = await getUser(store, String(input.uid ?? ''));
      if (!target) throw new AppError(404, 'error.notFound');
      if (!canManageStaff(me, target)) throw new AppError(403, 'staff.noRights');
      const f = parse(staffUpdateSchema, input);
      if (f.role !== target.role && !assignableRoles(me).includes(f.role)) throw new AppError(403, 'error.forbidden', 'role');
      await checkBranches(store, me, f.branchIds);
      const losesOwner = target.role === 'owner' && target.active && (f.role !== 'owner' || !f.active);
      if (losesOwner && (await activeOwners(store)).length <= 1) throw new AppError(400, 'staff.lastOwner');
      const next: StaffUser = { ...target, ...f, updatedAt: ctx.now };
      // A new role, new branches or switching off signs the person out everywhere.
      if (f.role !== target.role || f.active !== target.active || JSON.stringify(f.branchIds) !== JSON.stringify(target.branchIds)) next.sv = target.sv + 1;
      await store.set(`users/${target.uid}`, next);
      const changes = diff(target, next, ['name', 'phone', 'role', 'branchIds', 'active']);
      if (Object.keys(changes).length) await audit(store, actorOf(me), { action: 'staff.update', targetType: 'user', targetId: target.uid, branchId: next.branchIds[0] ?? '', summary: `${next.name}: ${Object.keys(changes).join(', ')} changed`, changes, at: ctx.now });
      return { user: staffView(next) };
    }
  },

  'staff.resend': {
    perm: 'staff.manage',
    async run(ctx, input, me) {
      const target = await getUser(ctx.deps.store, String(input.uid ?? ''));
      if (!target) throw new AppError(404, 'error.notFound');
      if (target.uid !== me.uid && !canManageStaff(me, target)) throw new AppError(403, 'staff.noRights');
      if (!target.email) throw new AppError(400, 'error.forbidden'); // a PIN-only person has no email
      await ctx.deps.identity.sendReset(target.email, '/app');
      return { ok: true };
    }
  },

  'audit.list': {
    perm: 'audit.view',
    async run(ctx, input) {
      const { store } = ctx.deps;
      const s = await getSettings(store);
      const today = dayIn(s.timeZone, ctx.now);
      const from = isDay(input.from) ? input.from : today, to = isDay(input.to) ? input.to : today;
      const lo = dayStart(from, s.timeZone), hi = dayStart(addDays(to, 1), s.timeZone);
      let entries = (await store.query<AuditEntry>('auditLogs', { where: [['at', '>=', lo], ['at', '<', hi]], orderBy: ['at', 'desc'], limit: 500 })).map(d => d.data);
      if (typeof input.uid === 'string' && input.uid) entries = entries.filter(e => e.uid === input.uid);
      if (typeof input.type === 'string' && input.type) entries = entries.filter(e => e.action.startsWith(`${input.type}.`));
      return { entries };
    }
  }
} satisfies Partial<Record<Action, Def>>;

export const ACTIONS: Record<Action, Def> = { ...PHASE1, ...OPS } satisfies Record<Action, Def>;

/** The classic screens (gate, member card, old admin) read config/main: keep its shared fields in step. */
async function mirrorClassicSettings(store: DocStore, s: GymSettings, now: number) {
  await store.mutate<Record<string, unknown>>('config/main', cur => ({
    data: {
      ...(cur ?? {}), name: s.name, city: s.city, phone: s.phone, country: s.region === 'in' ? 'in' : 'pk', tz: zoneOffsetMinutes(s.timeZone, now),
      soonDays: Math.min(15, s.soonDays), graceDays: Math.min(30, s.graceDays), gayabDays: Math.min(60, Math.max(3, s.gayabDays))
    }
  }));
}

/** Branch ids must exist, and a manager may only use their own branches. */
async function checkBranches(store: DocStore, me: StaffUser, ids: string[]) {
  const known = new Set((await listBranches(store)).map(b => b.id));
  if (ids.some(id => !known.has(id))) throw new AppError(400, 'validation.oneBranch', 'branchIds');
  if (me.role !== 'owner' && ids.some(id => !me.branchIds.includes(id))) throw new AppError(403, 'error.forbidden', 'branchIds');
}

export const isAction = (a: unknown): a is Action => typeof a === 'string' && Object.hasOwn(ACTIONS, a);
export const allowed = (def: Def, user: StaffUser | null): user is StaffUser => !!user && (!def.perm || can(user, def.perm));
export const newRequestId = () => newId(8);
