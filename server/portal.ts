/**
 * Phase 3B — POST /api/portal {action, ...input}: the member app (/me).
 * - Its own signed cookie (gym_member, "member:" signature prefix): a staff cookie means nothing here and this cookie
 *   means nothing to /api/app. Members sign in with email + password (Firebase), made by the staff's invite.
 * - memberLogins/{uid} ties the login to one member; switching it off or a new invite (sv + 1) signs the member out.
 * - A member only ever reads their own member doc, their own payments and the gym's public settings/plans.
 * - "I paid" creates a payment with status pending_verification: it counts nowhere until staff approve it
 *   in Payment checks (pay.approve), which applies it exactly like a desk payment.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  API_HEADER, type GymSettings, type Language, LANGUAGES, loginSchema, type Member, type MemberLogin, memberStatus, type Payment,
  type PortalAction, PORTAL_ACTIONS, type PortalMember, type PortalPayment, portalPaySchema, type PortalMap, ROTATE_SECONDS,
  classicMonths, dayIn, type MemberRequest, paymentKind, paymentStatus, portalFreezeSchema, portalProfileSchema, type PortalRequest, REQUEST_FIELDS, toE164
} from '../packages/shared/src/index.js';
import { parse, type Deps } from './def.js';
import { checkFreeze, freezeDaysLeft } from './freeze.js';
import { branchOf, getMember, listPlans, memberId, planOf, rotatingCode } from './gym.js';
import { AppError, clientIp, cookie, header, readCookie, readJson, type Req, type Res, send, sendError } from './http.js';
import { IdentityError } from './identity.js';
import { getLicence } from './licence.js';
import { audit, clearFailures, countFailure, getSettings, lockedFor, MAIN_BRANCH, moneyMark } from './repo.js';
import { StoreConfigError, type DocStore } from './store.js';

/* ---------- the member cookie ---------- */
export const MEMBER_COOKIE = 'gym_member';
/** Phones stay signed in: 30 days without opening the app, or 90 days in all, then sign in again. */
export const MEMBER_IDLE_MS = 30 * 864e5;
export const MEMBER_MAX_MS = 90 * 864e5;
const REFRESH_MS = 6 * 3600_000;
interface MemberSession { uid: string; sv: number; start: number; iat: number }

const sign = (secret: string, p: string) => createHmac('sha256', secret).update(`member:${p}`).digest('base64url');
export const encodeMember = (secret: string, d: MemberSession) => { const p = Buffer.from(JSON.stringify(d)).toString('base64url'); return `${p}.${sign(secret, p)}`; };
export function decodeMember(secret: string, token: string, now: number): MemberSession | null {
  const [p, s] = token.split('.');
  if (!p || !s || secret.length < 32) return null;
  const want = Buffer.from(sign(secret, p)), got = Buffer.from(s);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let d: MemberSession;
  try { d = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as MemberSession; } catch { return null; }
  if (typeof d.uid !== 'string' || typeof d.sv !== 'number' || typeof d.start !== 'number' || typeof d.iat !== 'number') return null;
  if (now - d.iat > MEMBER_IDLE_MS || now - d.start > MEMBER_MAX_MS || d.iat > now + 60_000) return null;
  return d;
}
const maxAge = (d: MemberSession, now: number) => Math.min(MEMBER_IDLE_MS, d.start + MEMBER_MAX_MS - now) / 1000;

/* ---------- reading the member's own data ---------- */
const UID = /^[A-Za-z0-9]{6,128}$/;
export async function getLogin(store: DocStore, uid: string): Promise<MemberLogin | null> {
  return UID.test(uid) ? (await store.get<MemberLogin>(`memberLogins/${uid}`))?.data ?? null : null;
}
export async function loginByEmail(store: DocStore, email: string): Promise<MemberLogin | null> {
  return (await store.query<MemberLogin>('memberLogins', { where: [['email', '==', email]], limit: 1 }))[0]?.data ?? null;
}

function portalMember(m: Member, s: GymSettings, planName: string, day: string): PortalMember {
  const st = memberStatus(m, s, day);
  return {
    id: m.id, name: m.name, code: m.code ?? '', phone: m.phone ?? '', email: m.email ?? '', planId: m.planId, planName, fee: m.fee,
    joined: m.joined, dueDate: m.dueDate, dueAmount: m.dueAmount ?? 0, key: st.key, days: st.days, freeze: m.freeze ?? null,
    visits: m.visits ?? 0, lastIn: m.lastIn ?? 0, recent: (m.recent ?? []).slice(-62),
    address: m.address ?? '', emergencyName: m.emergencyName ?? '', emergencyPhone: m.emergencyPhone ?? '', freezeLeft: freezeDaysLeft(m, s)
  };
}
const portalPayment = (p: Payment): PortalPayment => ({
  id: p.id, amount: p.amount, method: p.method, plan: p.plan, from: p.from, to: p.to, at: p.at, day: p.day,
  status: paymentStatus(p), kind: paymentKind(p), reference: p.reference ?? '', rejectReason: p.rejectReason ?? '', invoiceNo: p.invoiceNo ?? ''
});
/** Money methods a member can use from their phone: the gym's own list, without cash. */
export const phoneMethods = (s: GymSettings) => s.paymentMethods.filter(m => m !== 'cash');
const MAX_PENDING = 3;

/* ---------- requests (Phase 3C) ---------- */
const requestsOf = async (store: DocStore, id: string) =>
  (await store.query<MemberRequest>('memberRequests', { where: [['memberId', '==', id]] })).map(d => d.data).sort((a, b) => b.at - a.at);
const portalRequest = (r: MemberRequest): PortalRequest => ({ id: r.id, kind: r.kind, status: r.status, at: r.at, from: r.from, days: r.days, changes: r.changes, reason: r.reason });

/** Saves a request: one waiting request of each kind, and at most 10 in 15 minutes. */
async function ask(ctx: PCtx, member: Member, r: Pick<MemberRequest, 'kind'> & Partial<MemberRequest>) {
  const { store } = ctx.deps, key = `mrequest|${member.id}`;
  const wait = await lockedFor(store, key, ctx.now);
  if (wait) throw new AppError(429, 'auth.locked', undefined, { minutes: wait });
  if ((await requestsOf(store, member.id)).some(x => x.kind === r.kind && x.status === 'pending')) throw new AppError(400, 'req.alreadyWaiting');
  await countFailure(store, key, 10, ctx.now);
  const full: MemberRequest = {
    id: memberId(12), memberId: member.id, name: member.name, code: member.code ?? '', branchId: branchOf(member), status: 'pending', at: ctx.now,
    note: '', from: '', days: 0, changes: {}, before: {}, reason: '', decidedAt: 0, decidedByName: '', ...r
  };
  if (!(await store.create(`memberRequests/${full.id}`, full))) throw new AppError(409, 'common.error');
  return { request: portalRequest(full) };
}

/* ---------- actions ---------- */
interface PCtx { deps: Deps; ip: string; now: number; login: MemberLogin | null; member: Member | null; signIn(l: MemberLogin | null): void }
type Run<A extends PortalAction> = (ctx: PCtx, input: Record<string, unknown>) => Promise<PortalMap[A][1]>;
interface PDef<A extends PortalAction> { public?: boolean; run: Run<A> }

const me = (ctx: PCtx) => {
  if (!ctx.login || !ctx.member) throw new AppError(401, 'portal.signedOut');
  return { login: ctx.login, member: ctx.member };
};

const PORTAL: { [A in PortalAction]: PDef<A> } = {
  'portal.status': {
    public: true,
    async run(ctx) {
      if (!ctx.deps.configured) return { configured: false, gym: '', language: 'en', signedIn: false };
      const s = await getSettings(ctx.deps.store);
      return { configured: true, gym: s.name, language: ctx.login?.language ?? s.language, signedIn: !!ctx.member };
    }
  },

  'portal.login': {
    public: true,
    async run(ctx, input) {
      const { store, identity } = ctx.deps;
      const f = parse(loginSchema, input);
      const ipKey = `mlogin-ip|${ctx.ip}`, emailKey = `mlogin-email|${f.email}`;
      const wait = Math.max(await lockedFor(store, ipKey, ctx.now), await lockedFor(store, emailKey, ctx.now));
      if (wait) throw new AppError(429, 'auth.locked', undefined, { minutes: wait });
      const hit = f.email === ctx.deps.serverEmail.toLowerCase() ? null : await identity.signIn(f.email, f.password);
      const login = hit ? await getLogin(store, hit.uid) : null;
      const member = login ? await getMember(store, login.memberId) : null;
      if (!hit || !login || !member) {
        await Promise.all([countFailure(store, ipKey, 20, ctx.now), countFailure(store, emailKey, 5, ctx.now)]);
        throw new AppError(401, 'auth.wrong');
      }
      if (!login.active) throw new AppError(403, 'portal.off');
      await clearFailures(store, emailKey);
      await store.mutate<MemberLogin>(`memberLogins/${login.uid}`, l => ({ data: l ? { ...l, lastLoginAt: ctx.now } : null }));
      ctx.signIn(login);
      return { ok: true };
    }
  },

  'portal.logout': { public: true, async run(ctx) { ctx.signIn(null); return { ok: true }; } },

  /** Always ok, so nobody learns which emails are members. */
  'portal.forgot': {
    public: true,
    async run(ctx, input) {
      const { store } = ctx.deps;
      const email = String(input.email ?? '').trim().toLowerCase().slice(0, 120);
      const key = `mforgot|${ctx.ip}`;
      if (await lockedFor(store, key, ctx.now)) return { ok: true };
      await countFailure(store, key, 10, ctx.now);
      const l = email.includes('@') ? await loginByEmail(store, email) : null;
      if (l?.active) await ctx.deps.identity.sendReset(l.email, '/me');
      return { ok: true };
    }
  },

  'portal.home': {
    async run(ctx) {
      const { login, member } = me(ctx);
      const { store } = ctx.deps;
      const [s, plans, pays, requests] = await Promise.all([
        getSettings(store), listPlans(store),
        store.query<Payment>('payments', { where: [['memberId', '==', member.id]] }).then(l => l.map(d => d.data)),
        requestsOf(store, member.id)
      ]);
      const day = dayIn(s.timeZone, ctx.now);
      return {
        member: portalMember(member, s, planOf(plans, member.planId)?.name ?? '', day),
        settings: s,
        plans: plans.filter(p => p.active && (p.visibleOnWebsite || p.id === member.planId)),
        payments: pays.filter(p => p.amount > 0).sort((a, b) => b.at - a.at).slice(0, 30).map(portalPayment),
        requests: requests.filter(r => r.status !== 'withdrawn').slice(0, 10).map(portalRequest),
        language: login.language ?? '', theme: login.theme ?? ''
      };
    }
  },

  'portal.code': {
    async run(ctx) {
      const { member } = me(ctx);
      const step = ROTATE_SECONDS * 1000;
      return { code: rotatingCode(ctx.deps.qrSecret, member.id, member.keyV || 1, ctx.now), next: step - (ctx.now % step) };
    }
  },

  'portal.pay': {
    async run(ctx, input) {
      const { login, member } = me(ctx);
      const { store } = ctx.deps;
      const f = parse(portalPaySchema, input);
      const s = await getSettings(store);
      if (!phoneMethods(s).includes(f.method as never)) throw new AppError(400, 'validation.invalid', 'method');
      const mine = (await store.query<Payment>('payments', { where: [['memberId', '==', member.id]] })).map(d => d.data);
      if (mine.filter(p => p.status === 'pending_verification').length >= MAX_PENDING) throw new AppError(400, 'portal.tooManyPending', undefined, { n: MAX_PENDING });
      if (mine.some(p => p.reference && p.reference.toLowerCase() === f.reference.toLowerCase() && p.status !== 'rejected')) throw new AppError(400, 'portal.refUsed', 'reference');
      const day = dayIn(s.timeZone, ctx.now);
      let p: Payment;
      if (f.kind === 'dues') {
        const owed = member.dueAmount ?? 0;
        if (owed <= 0) throw new AppError(400, 'portal.nothingOwed');
        if (f.amount > owed) throw new AppError(400, 'pay.tooMuch', 'amount', { max: owed });
        p = { id: memberId(12), memberId: member.id, name: member.name, amount: f.amount, method: f.method, plan: '', months: 0, from: '', to: '', at: ctx.now, day, month: day.slice(0, 7), kind: 'dues', status: 'pending_verification', planId: member.planId, reference: f.reference, notes: f.note, receivedBy: '', receivedByName: 'Member app', branchId: member.branchId || MAIN_BRANCH };
      } else {
        const plans = await listPlans(store);
        const plan = planOf(plans, f.planId || member.planId);
        if (!plan || !(plan.active || plan.id === member.planId)) throw new AppError(400, 'validation.required', 'planId');
        const max = plan.price + (plan.admissionFee ?? 0) + (member.dueAmount ?? 0);
        if (f.amount > max) throw new AppError(400, 'pay.tooMuch', 'amount', { max });
        p = { id: memberId(12), memberId: member.id, name: member.name, amount: f.amount, method: f.method, plan: plan.name, months: classicMonths(plan), from: '', to: '', at: ctx.now, day, month: day.slice(0, 7), kind: 'membership', status: 'pending_verification', planId: plan.id, reference: f.reference, notes: f.note, receivedBy: '', receivedByName: 'Member app', branchId: member.branchId || MAIN_BRANCH };
      }
      if (!(await store.create(`payments/${p.id}`, p))) throw new AppError(409, 'common.error');
      await store.commit([moneyMark()]);
      await audit(store, { uid: login.uid, name: `${member.name} (member app)`, role: 'system' }, { action: 'payment.submit', targetType: 'payment', targetId: p.id, branchId: p.branchId ?? MAIN_BRANCH, summary: `${member.name} says they paid ${p.amount} by ${p.method} (ref ${p.reference}); waiting for a check`, at: ctx.now });
      return { payment: portalPayment(p) };
    }
  },

  /** A member may take back their own submission while nobody has checked it yet. */
  'portal.cancelPay': {
    async run(ctx, input) {
      const { member } = me(ctx);
      const id = String(input.paymentId ?? '');
      if (!/^[a-z0-9]{12}$/.test(id)) throw new AppError(404, 'error.notFound');
      let ok = false;
      await ctx.deps.store.mutate<Payment>(`payments/${id}`, p => {
        if (!p || p.memberId !== member.id || p.status !== 'pending_verification') return { data: null };
        ok = true;
        return { data: { ...p, status: 'rejected', rejectReason: 'Taken back by the member', verifiedAt: ctx.now }, also: [moneyMark()] };
      });
      if (!ok) throw new AppError(404, 'error.notFound');
      return { ok: true };
    }
  },

  /** Asks for a freeze; the same rules as at the desk, so staff only get requests they can approve. */
  'portal.askFreeze': {
    async run(ctx, input) {
      const { member } = me(ctx);
      const f = parse(portalFreezeSchema, input);
      const s = await getSettings(ctx.deps.store);
      checkFreeze(member, s, dayIn(s.timeZone, ctx.now), f.from, f.days);
      return ask(ctx, member, { kind: 'freeze', from: f.from, days: f.days, note: f.note });
    }
  },

  'portal.askProfile': {
    async run(ctx, input) {
      const { member } = me(ctx);
      const f = parse(portalProfileSchema, input);
      const s = await getSettings(ctx.deps.store);
      if (f.phone !== (member.phone ?? '') && !toE164(f.phone, s.phoneCode)) throw new AppError(400, 'validation.phone', 'phone');
      const changes: MemberRequest['changes'] = {}, before: MemberRequest['before'] = {};
      for (const k of REQUEST_FIELDS) if (f[k] !== (member[k] ?? '')) { changes[k] = f[k]; before[k] = member[k] ?? ''; }
      if (!Object.keys(changes).length) throw new AppError(400, 'req.noChange');
      return ask(ctx, member, { kind: 'profile', changes, before });
    }
  },

  'portal.cancelRequest': {
    async run(ctx, input) {
      const { member } = me(ctx);
      const id = String(input.id ?? '');
      if (!/^[a-z0-9]{12}$/.test(id)) throw new AppError(404, 'error.notFound');
      let ok = false;
      await ctx.deps.store.mutate<MemberRequest>(`memberRequests/${id}`, r => {
        ok = !!r && r.memberId === member.id && r.status === 'pending';
        return { data: ok && r ? { ...r, status: 'withdrawn', decidedAt: ctx.now } : null };
      });
      if (!ok) throw new AppError(404, 'error.notFound');
      return { ok: true };
    }
  },

  'portal.prefs': {
    async run(ctx, input) {
      const { login } = me(ctx);
      const language = (LANGUAGES as readonly string[]).includes(String(input.language)) ? input.language as Language : login.language;
      const theme = input.theme === 'light' || input.theme === 'dark' ? input.theme : login.theme;
      await ctx.deps.store.mutate<MemberLogin>(`memberLogins/${login.uid}`, l => ({ data: l ? { ...l, ...(language ? { language } : {}), ...(theme ? { theme } : {}) } : null }));
      return { ok: true };
    }
  },

  'portal.password': { async run(ctx) { const { login } = me(ctx); await ctx.deps.identity.sendReset(login.email, '/me'); return { ok: true }; } }
};

const isPortalAction = (a: unknown): a is PortalAction => typeof a === 'string' && (PORTAL_ACTIONS as readonly string[]).includes(a);

export function createPortalHandler(getDeps: () => Deps) {
  return async function handler(req: Req, res: Res) {
    const cookies: string[] = [];
    try {
      if (req.method !== 'POST') throw new AppError(405, 'error.notFound');
      if (header(req, API_HEADER) !== '1') throw new AppError(403, 'error.forbidden');
      const deps = getDeps();
      const { action, ...input } = await readJson(req);
      if (!isPortalAction(action)) throw new AppError(400, 'error.notFound');
      if (!deps.configured && action !== 'portal.status') throw new AppError(503, 'error.notConfigured');
      const now = Date.now();
      // Growza HQ: paused service, or a package without the member app
      const lic = deps.configured && action !== 'portal.status' && action !== 'portal.logout' ? await getLicence(deps) : null;
      if (lic?.hold) throw new AppError(402, 'licence.paused');
      if (lic && !lic.features.memberApp) throw new AppError(403, 'licence.locked');

      let session: MemberSession | null = null, login: MemberLogin | null = null, member: Member | null = null;
      const raw = deps.configured ? readCookie(req, MEMBER_COOKIE) : '';
      if (raw) {
        session = decodeMember(deps.sessionSecret, raw, now);
        login = session ? await getLogin(deps.store, session.uid) : null;
        member = login?.active && login.sv === session?.sv ? await getMember(deps.store, login.memberId) : null;
        if (!member) { session = null; login = null; cookies.push(cookie(MEMBER_COOKIE, '', 0)); }
      }

      let signed: MemberLogin | null | undefined;
      const ctx: PCtx = { deps, ip: clientIp(req), now, login, member, signIn: l => { signed = l; } };
      const def = PORTAL[action] as PDef<PortalAction>;
      if (!def.public && !member) throw new AppError(401, raw ? 'portal.signedOut' : 'error.forbidden');
      const out = await def.run(ctx, input);

      if (signed === null) cookies.push(cookie(MEMBER_COOKIE, '', 0));
      else if (signed) {
        const d: MemberSession = { uid: signed.uid, sv: signed.sv, start: now, iat: now };
        cookies.push(cookie(MEMBER_COOKIE, encodeMember(deps.sessionSecret, d), maxAge(d, now)));
      } else if (session && member && now - session.iat > REFRESH_MS) {
        const d: MemberSession = { ...session, iat: now };
        cookies.push(cookie(MEMBER_COOKIE, encodeMember(deps.sessionSecret, d), maxAge(d, now)));
      }
      send(res, 200, out, cookies);
    } catch (e) {
      if (e instanceof AppError) return sendError(res, e, cookies);
      console.error('[api/portal]', e);
      if (e instanceof StoreConfigError) return sendError(res, new AppError(503, 'error.notConfigured'), cookies);
      if (e instanceof IdentityError) return sendError(res, new AppError(503, 'common.error'), cookies);
      return sendError(res, new AppError(503, 'common.offline'), cookies);
    }
  };
}
