/**
 * Gym data on the same Firestore documents as the classic app:
 *   members/{id}, payments/{id}, checkins/{day}_{memberId}, alerts/{day}_{memberId}, config/main, config/plans
 * plus new ones: plans/{id}, promos/{CODE}, invoices/{id}, memberPhotos/{id}, counters/{name}, stats/{key}.
 * Nothing classic is renamed or removed; classic fields keep their meaning so both apps can run side by side.
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  type DueRow, type GymSettings, type Member, type MemberRow, type MemberView, type Plan, type Promo, type StaffUser, type Templates,
  classicMonths, dayIn, daysBetween, duesBucket, inScope, isDay, isGayab, memberStatus, ROTATE_SECONDS, tokenFromText
} from '../packages/shared/src/index.js';
import { AppError } from './http.js';
import { MAIN_BRANCH } from './repo.js';
import type { DocStore, Write } from './store.js';

/* ---------- ids ---------- */
const ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';
/** Same alphabet and length as the classic G.uid(), so classic screens accept the ids. */
export const memberId = (n = 10) => Array.from({ length: n }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join('');

/* ---------- member cards (identical to the classic api/_lib/core.js) ---------- */
const hmacHex = (secret: string, s: string) => createHmac('sha256', secret).update(s).digest('hex');
export const tokenOf = (secret: string, id: string, v: number) => {
  if (secret.length < 32) throw new AppError(503, 'error.notConfigured');
  return hmacHex(secret, `member:${id}:v${v}`).slice(0, 32);
};
export const hashOf = (token: string) => createHash('sha256').update(`card:${token}`).digest('hex');

/** Live code for the member portal (phase 3): r1.<id>.<slot>.<sig>, good for about a minute. */
export function rotatingCode(secret: string, id: string, v: number, now = Date.now()): string {
  const slot = Math.floor(now / 1000 / ROTATE_SECONDS);
  return `r1.${id}.${slot}.${hmacHex(secret, `rot:${id}:v${v}:${slot}`).slice(0, 20)}`;
}
const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The member a scanned card belongs to, or a reason it was refused. */
export async function findByCard(store: DocStore, secret: string, s: Pick<GymSettings, 'staticCards'>, text: string, now = Date.now()): Promise<Member | 'old' | 'static' | null> {
  const t = String(text ?? '').trim();
  const rot = t.match(/^r1\.([a-z0-9]{6,20})\.(\d{1,12})\.([a-f0-9]{20})$/);
  if (rot) {
    const [, id = '', slotText = '', sig = ''] = rot;
    const slot = Number(slotText), cur = Math.floor(now / 1000 / ROTATE_SECONDS);
    if (Math.abs(cur - slot) > 2) return 'old';
    const m = await getMember(store, id);
    if (!m || !safeEq(sig, hmacHex(secret, `rot:${id}:v${m.keyV || 1}:${slot}`).slice(0, 20))) return null;
    return m;
  }
  const token = tokenFromText(t);
  if (!token) return null;
  const hit = (await store.query<Member>('members', { where: [['keyHash', '==', hashOf(token)]], limit: 1 }))[0]?.data ?? null;
  if (hit && !s.staticCards) return 'static';
  return hit;
}

/* ---------- members ---------- */
/** A few seconds of memory per warm server: the gate's name search and the lists read the whole member list. */
const memberCache = new WeakMap<DocStore, { at: number; list: Member[] }>();
export const forgetMembers = (store: DocStore) => memberCache.delete(store);

export async function getMembers(store: DocStore, maxAgeMs = 0): Promise<Member[]> {
  const c = memberCache.get(store);
  if (c && maxAgeMs > 0 && Date.now() - c.at < maxAgeMs) return c.list;
  const list = (await store.query<Member>('members')).map(d => d.data);
  memberCache.set(store, { at: Date.now(), list });
  return list;
}
export async function getMember(store: DocStore, id: string): Promise<Member | null> {
  return /^[a-z0-9]{6,20}$/.test(id) ? (await store.get<Member>(`members/${id}`))?.data ?? null : null;
}
export const branchOf = (m: Pick<Member, 'branchId'>) => m.branchId || MAIN_BRANCH;
export const view = ({ keyHash: _k, ...rest }: Member): MemberView => rest;

/** Load a member the staff member may work with (404 when outside their branches, so nothing leaks). */
export async function memberFor(store: DocStore, me: StaffUser, id: unknown): Promise<Member> {
  const m = typeof id === 'string' ? await getMember(store, id) : null;
  if (!m || !inScope(me, branchOf(m))) throw new AppError(404, 'error.notFound');
  return m;
}

/** Read-modify-write of one member with retries; fn throws to stop. */
export const updateMember = (store: DocStore, id: string, fn: (m: Member) => Member | Promise<Member>): Promise<Member> =>
  updateMemberWith(store, id, async m => ({ member: await fn(m), also: [] }));

/** The same, saving other documents (a payment, its invoice…) in one commit with the member: all of it or none. */
export async function updateMemberWith(store: DocStore, id: string, fn: (m: Member) => Promise<{ member: Member; also: Write[] }>): Promise<Member> {
  let out: Member | null = null;
  await store.mutate<Member>(`members/${id}`, async cur => {
    if (!cur) throw new AppError(404, 'error.notFound');
    const r = await fn(cur);
    out = r.member;
    return { data: out, also: r.also };
  });
  forgetMembers(store);
  if (!out) throw new AppError(404, 'error.notFound');
  return out;
}

export function rowOf(m: Member, s: GymSettings, today: string): MemberRow {
  const st = memberStatus(m, s, today);
  return {
    id: m.id, code: m.code ?? '', name: m.name, phone: m.phone ?? '', email: m.email ?? '', planId: m.planId ?? '', fee: m.fee ?? 0,
    joined: m.joined ?? '', dueDate: m.dueDate ?? '', status: st.key, days: st.days, dueAmount: m.dueAmount ?? 0,
    trainerId: m.trainerId ?? '', branchId: branchOf(m), tags: m.tags ?? [], lastIn: m.lastIn ?? 0,
    gayab: isGayab(m, s, today, ms => dayIn(s.timeZone, ms)), dob: m.dob ?? '', visits: m.visits ?? 0, remindedAt: m.remindedAt ?? 0
  };
}

/* ---------- counters (invoice and member numbers) ---------- */
export async function nextNumber(store: DocStore, name: 'invoice' | 'member', start = 1): Promise<number> {
  const n = await store.mutate<{ n: number }, number>(`counters/${name}`, cur => {
    const next = Math.max(cur?.n ?? 0, start - 1) + 1;
    return { data: { n: next }, result: next };
  });
  if (!n) throw new AppError(503, 'common.error');
  return n;
}

/* ---------- plans ---------- */
interface ClassicPlan { id: string; name: string; months: number; price: number }
const CLASSIC_DEFAULT: ClassicPlan[] = [
  { id: 'm1', name: 'Monthly', months: 1, price: 3000 },
  { id: 'm3', name: '3 months', months: 3, price: 8000 },
  { id: 'm12', name: '1 year', months: 12, price: 30000 }
];
const fromClassic = (p: ClassicPlan, i: number): Plan => ({
  id: p.id, name: p.name, months: Math.max(1, p.months || 1), days: 0, price: p.price || 0, admissionFee: 0, type: 'regular', hours: '',
  description: '', visibleOnWebsite: true, active: true, order: i, createdAt: 0, updatedAt: 0
});

/** plans/* — or, before the first plan is saved in the new admin, the classic list. */
export async function listPlans(store: DocStore): Promise<Plan[]> {
  const docs = (await store.query<Plan>('plans')).map(d => d.data);
  if (docs.length) return docs.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const classic = (await store.get<{ list?: ClassicPlan[] }>('config/plans'))?.data?.list;
  return (classic?.length ? classic : CLASSIC_DEFAULT).map(fromClassic);
}
export const planOf = (plans: Plan[], id: string) => plans.find(p => p.id === id) ?? null;

/** Keep the classic screens' plan list in step (active plans only, months only). */
export async function mirrorPlans(store: DocStore, plans: Plan[]) {
  const list = plans.filter(p => p.active).slice(0, 20).map(p => ({ id: p.id, name: p.name, months: classicMonths(p), price: p.price }));
  if (list.length) await store.set('config/plans', { list });
}

export async function getPromo(store: DocStore, code: string): Promise<Promo | null> {
  return /^[A-Z0-9-]{3,20}$/.test(code) ? (await store.get<Promo>(`promos/${code}`))?.data ?? null : null;
}

/* ---------- WhatsApp texts (kept in the classic config/main.tpl) ---------- */
export const DEFAULT_TPL: Templates = {
  remind: 'Hi {name}! 👋 {gym} se reminder: aapki gym fees {due} ko due hai ({amount}). Time pe fees de kar training jaari rakhein 💪',
  receipt: '✅ Fees received — {gym}\nName: {name}\nAmount: {amount} ({method})\nValid till: {due}\nYour gym card: {link}\nShukriya! 💪',
  gayab: 'Hi {name}! {gym} mein aapki kami mehsoos ho rahi hai 🙂 {days} din se aap nahi aaye. Sab theek hai? Aaj aa jaiye, aapka intezaar hai 💪',
  welcome: 'Welcome to {gym}, {name}! 💪 Ye aapka gym card hai — gate par ye QR dikhayein: {link}'
};
export async function getTemplates(store: DocStore): Promise<Templates> {
  const t = (await store.get<{ tpl?: Partial<Templates> }>('config/main'))?.data?.tpl ?? {};
  return { remind: t.remind || DEFAULT_TPL.remind, receipt: t.receipt || DEFAULT_TPL.receipt, gayab: t.gayab || DEFAULT_TPL.gayab, welcome: t.welcome || DEFAULT_TPL.welcome };
}

/** Dues rows for the dues list and the dashboard. */
export function duesRows(members: Member[], s: GymSettings, day: string): DueRow[] {
  const rows: DueRow[] = [];
  for (const m of members) {
    if (m.left) continue;
    const st = memberStatus(m, s, day);
    const base = { memberId: m.id, code: m.code ?? '', name: m.name, phone: m.phoneE164 || m.phone || '', status: st.key, remindedAt: m.remindedAt ?? 0 };
    if ((m.dueAmount ?? 0) > 0) {
      const since = isDay(m.dueSince) ? m.dueSince : day, days = Math.max(0, daysBetween(since, day));
      rows.push({ ...base, kind: 'partial', amount: m.dueAmount ?? 0, since, days, bucket: duesBucket(days) });
    }
    if ((st.key === 'grace' || st.key === 'expired') && st.days >= -60 && isDay(m.dueDate)) {
      const days = -st.days;
      rows.push({ ...base, kind: 'renewal', amount: m.fee ?? 0, since: m.dueDate, days, bucket: duesBucket(days) });
    }
  }
  return rows.sort((a, b) => b.days - a.days);
}

