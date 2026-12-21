/** Phase 2 actions: check-in (scanner, kiosk, desk), security alerts and the dashboard numbers. */
import {
  type Action, type Alert, type Checkin, type CheckinMethod, type Dashboard, type GateResult, type GymSettings, type Member, type Payment,
  type PaymentMethod, type StaffUser,
  addDays, addMonths, can, counts, dayIn, gateColor, inScope, isDay, isMemberId, memberStatus, methodId, PAYMENT_METHODS, zoneOffsetMinutes
} from '../packages/shared/src/index.js';
import type { Def, Ctx } from './def.js';
import { branchOf, duesRows, findByCard, forgetMembers, getMember, getMembers, listPlans, memberFor, planOf, rowOf } from './gym.js';
import { AppError } from './http.js';
import { getMoneyMark, getSettings, MAIN_BRANCH } from './repo.js';
import type { DocStore } from './store.js';

const today = (s: GymSettings, now: number) => dayIn(s.timeZone, now);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (d: string) => (isDay(d) ? `${Number(d.slice(8))} ${MON[Number(d.slice(5, 7)) - 1]}` : '—');

/** English status line, as the classic screens show it (stored in alerts, which the classic admin reads). */
export function statusText(m: Member, s: GymSettings, day: string): string {
  const st = memberStatus(m, s, day);
  if (st.key === 'left') return 'Left the gym';
  if (st.key === 'frozen') return `Frozen till ${short(m.freeze?.to ?? '')}`;
  if (st.days === -999) return 'No fee date';
  if (st.key === 'ok') return `Paid till ${short(m.dueDate)}`;
  if (st.days === 0) return 'Fee due today';
  if (st.days > 0) return `Due in ${st.days} day${st.days === 1 ? '' : 's'}`;
  return `${-st.days} day${st.days === -1 ? '' : 's'} late`;
}

const STAY_HOURS = 3;
/** A second card scan this long after the first, while the member is still inside, is someone else using the card (screenshot/photo). */
export const SHARE_GAP_MS = 90_000;
const insideNow = (c: Checkin, now: number) => c.color !== 'red' && !c.checkoutAt && now - c.at < STAY_HOURS * 3600_000;

function pickBranch(me: StaffUser, wanted: unknown) {
  return typeof wanted === 'string' && wanted && inScope(me, wanted) ? wanted : me.branchIds[0] ?? MAIN_BRANCH;
}

/** One check-in, the classic way: red stops; a second scan within 3 hours counts once; unpaid scans raise an alert. */
async function enter(ctx: Ctx, me: StaffUser, s: GymSettings, id: string, how: CheckinMethod, branchId: string): Promise<GateResult> {
  const { store } = ctx.deps, day = today(s, ctx.now), now = ctx.now;
  const prev = (await store.get<Checkin>(`checkins/${day}_${id}`))?.data ?? null;
  const stillIn = !!prev && insideNow(prev, now);
  let cur: Member | null = null, again = false;
  await store.mutate<Member>(`members/${id}`, m => {
    if (!m) throw new AppError(404, 'error.notFound');
    cur = m;
    const color = gateColor(memberStatus(m, s, day).key);
    again = (m.recent ?? []).includes(day);
    if (color === 'red') return { data: null };
    if (again && m.lastIn && now - m.lastIn < STAY_HOURS * 3600_000) return { data: null };
    const recent = [...new Set([...(m.recent ?? []), day])].sort().slice(-62);
    return { data: { ...m, lastIn: now, recent, visits: (m.visits ?? 0) + (again ? 0 : 1) } };
  });
  forgetMembers(store);
  const m = cur as Member | null;
  if (!m) throw new AppError(404, 'error.notFound');
  const st = memberStatus(m, s, day);
  // The card was already used and that person has not left: a scan (not the desk) after the grace gap is a shared card.
  const shared = !!prev && stillIn && how !== 'desk' && gateColor(st.key) !== 'red' && now - prev.at > SHARE_GAP_MS;
  const color = shared ? 'yellow' : gateColor(st.key);
  if (shared) {
    const text = 'Card scanned again while the member is already inside';
    await store.mutate<Alert>(`alerts/${day}_${m.id}`, a => ({
      data: a
        ? { ...a, at: now, color: 'yellow', text, how, count: (a.count || 1) + 1, seen: false, share: true }
        : { id: `${day}_${m.id}`, memberId: m.id, name: m.name, phone: m.phone, day, at: now, firstAt: now, count: 1, color: 'yellow', key: st.key, text, fee: m.fee, how, seen: false, paid: false, share: true }
    }));
    const photo = m.hasPhoto ? await store.get<{ dataUrl: string }>(`memberPhotos/${m.id}`) : null;
    return { memberId: m.id, name: m.name, code: m.code ?? '', key: st.key, color, days: st.days, dueDate: m.dueDate, dueAmount: m.dueAmount ?? 0, again: true, plan: '', photo: photo?.data.dataUrl ?? '', shared: true, sinceAt: prev?.at ?? now };
  }
  const c: Checkin = { id: `${day}_${m.id}`, memberId: m.id, name: m.name, day, at: now, color, key: st.key, how, allowed: color !== 'red', denyReason: color === 'red' ? st.key : '', branchId, by: me.uid };
  if (stillIn && prev) c.at = prev.at;
  await store.set(`checkins/${c.id}`, c);
  if (color !== 'green' && st.key !== 'frozen') {
    const text = statusText(m, s, day);
    await store.mutate<Alert>(`alerts/${c.id}`, a => ({
      data: a
        ? { ...a, at: now, color, key: st.key, text, fee: m.fee, how, count: (a.count || 1) + 1, seen: false, paid: false }
        : { id: c.id, memberId: m.id, name: m.name, phone: m.phone, day, at: now, firstAt: now, count: 1, color, key: st.key, text, fee: m.fee, how, seen: false, paid: false }
    }));
  }
  const [plans, photo] = await Promise.all([listPlans(store), m.hasPhoto ? store.get<{ dataUrl: string }>(`memberPhotos/${m.id}`) : null]);
  return {
    memberId: m.id, name: m.name, code: m.code ?? '', key: st.key, color, days: st.days, dueDate: m.dueDate, dueAmount: m.dueAmount ?? 0,
    again, plan: planOf(plans, m.planId)?.name ?? '', photo: photo?.data.dataUrl ?? ''
  };
}

/* ---------- dashboard numbers, cached so a busy dashboard stays cheap on Firestore ---------- */
interface MonthStat { mmonth: string; total: number; byBranch: Record<string, number>; final: boolean }
interface DayStat { dday: string; byBranch: Record<string, number[]>; final: boolean }
const hourOf = (at: number, tz: string) => new Date(at + zoneOffsetMinutes(tz, at) * 60000).getUTCHours();
const weekday = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0

async function monthStats(store: DocStore, months: string[]): Promise<Map<string, MonthStat>> {
  const have = new Map((await store.query<MonthStat>('stats', { where: [['mmonth', '>=', months[0] ?? '']] })).map(d => [d.data.mmonth, d.data]));
  for (const mon of months) {
    if (have.get(mon)?.final) continue;
    const list = (await store.query<Payment>('payments', { where: [['month', '==', mon]] })).map(d => d.data).filter(counts);
    const byBranch: Record<string, number> = {};
    for (const p of list) byBranch[p.branchId || MAIN_BRANCH] = (byBranch[p.branchId || MAIN_BRANCH] ?? 0) + p.amount;
    const st: MonthStat = { mmonth: mon, total: list.reduce((a, p) => a + p.amount, 0), byBranch, final: true };
    await store.set(`stats/m-${mon}`, st);
    have.set(mon, st);
  }
  return have;
}
async function dayStats(store: DocStore, days: string[], tz: string): Promise<Map<string, DayStat>> {
  const have = new Map((await store.query<DayStat>('stats', { where: [['dday', '>=', days[0] ?? '']] })).map(d => [d.data.dday, d.data]));
  for (const d of days) {
    if (have.get(d)?.final) continue;
    const list = (await store.query<Checkin>('checkins', { where: [['day', '==', d]] })).map(x => x.data).filter(c => c.color !== 'red');
    const byBranch: Record<string, number[]> = {};
    for (const c of list) (byBranch[c.branchId || MAIN_BRANCH] ??= Array<number>(24).fill(0))[hourOf(c.at, tz)]! += 1;
    const st: DayStat = { dday: d, byBranch, final: true };
    await store.set(`stats/d-${d}`, st);
    have.set(d, st);
  }
  return have;
}

const dashCache = new WeakMap<DocStore, Map<string, { at: number; mark: string; dash: Dashboard }>>();

async function buildDashboard(ctx: Ctx, me: StaffUser, branchWanted: string): Promise<Dashboard> {
  const { store } = ctx.deps;
  const s = await getSettings(store), day = today(s, ctx.now), now = ctx.now;
  const want = (b: string) => inScope(me, b) && (!branchWanted || b === branchWanted);
  const showMoney = can(me, 'reports.view'), showMembers = can(me, 'members.view');
  const thisMonth = day.slice(0, 7);

  const [members, todays] = await Promise.all([
    getMembers(store),
    store.query<Checkin>('checkins', { where: [['day', '==', day]] }).then(l => l.map(d => d.data).filter(c => want(c.branchId || MAIN_BRANCH)))
  ]);
  const mine = members.filter(m => want(branchOf(m)));
  const rows = mine.map(m => rowOf(m, s, day));
  const count = (k: string) => rows.filter(r => r.status === k).length;

  // Joined and lost per month, last 6 months
  const months6 = Array.from({ length: 6 }, (_, i) => addMonths(`${thisMonth}-01`, i - 5).slice(0, 7));
  const joins = months6.map(month => ({
    month,
    joined: mine.filter(m => (m.joined ?? '').startsWith(month)).length,
    lost: mine.filter(m => {
      if (m.left) return !!m.cancelledAt && dayIn(s.timeZone, m.cancelledAt).startsWith(month);
      return memberStatus(m, s, day).key === 'expired' && isDay(m.dueDate) && addDays(m.dueDate, s.graceDays + 1).startsWith(month);
    }).length
  }));

  // Peak hours: the last 28 days (past days from cached stats, today live)
  const days = Array.from({ length: 27 }, (_, i) => addDays(day, i - 27));
  const ds = await dayStats(store, days, s.timeZone);
  const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const d of days) for (const [b, hours] of Object.entries(ds.get(d)?.byBranch ?? {})) if (want(b)) hours.forEach((n, h) => { heat[weekday(d)]![h]! += n; });
  for (const c of todays) if (c.color !== 'red') heat[weekday(day)]![hourOf(c.at, s.timeZone)]! += 1;

  let money: Dashboard['money'] = null, alerts: Alert[] = [];
  if (showMoney) {
    const months12 = Array.from({ length: 12 }, (_, i) => addMonths(`${thisMonth}-01`, i - 11).slice(0, 7));
    const [past, current, pending, unseen] = await Promise.all([
      monthStats(store, months12.slice(0, 11)),
      store.query<Payment>('payments', { where: [['month', '==', thisMonth]] }).then(l => l.map(d => d.data).filter(p => counts(p) && want(p.branchId || MAIN_BRANCH))),
      store.query<Payment>('payments', { where: [['status', '==', 'pending_verification']] }).then(l => l.map(d => d.data).filter(p => want(p.branchId || MAIN_BRANCH))),
      store.query<Alert>('alerts', { where: [['seen', '==', false]] }).then(l => l.map(d => d.data))
    ]);
    const byId = new Map(members.map(m => [m.id, m]));
    alerts = unseen.filter(a => { const m = byId.get(a.memberId); return !m || want(branchOf(m)); }).sort((a, b) => b.at - a.at).slice(0, 20);
    const byMethod = new Map<PaymentMethod, number>();
    for (const p of current) byMethod.set(methodId(p.method), (byMethod.get(methodId(p.method)) ?? 0) + p.amount);
    const monthTotal = current.reduce((a, p) => a + p.amount, 0);
    const dues = duesRows(mine, s, day);
    money = {
      todayTotal: current.filter(p => p.day === day).reduce((a, p) => a + p.amount, 0),
      monthTotal,
      duesTotal: dues.reduce((a, r) => a + r.amount, 0),
      pendingCount: pending.length,
      months: [
        ...months12.slice(0, 11).map(month => ({ month, total: Object.entries(past.get(month)?.byBranch ?? {}).filter(([b]) => want(b)).reduce((a, [, n]) => a + n, 0) })),
        { month: thisMonth, total: monthTotal }
      ],
      byMethod: PAYMENT_METHODS.filter(m => byMethod.has(m)).map(method => ({ method, total: byMethod.get(method) ?? 0 }))
    };
  }

  const dueList = showMembers && can(me, 'payments.record') ? duesRows(mine, s, day).slice(0, 10) : [];
  return {
    today: day,
    money,
    counts: {
      active: count('ok') + count('soon') + count('grace'), expired: count('expired'), frozen: count('frozen'), grace: count('grace'), left: count('left'),
      newThisMonth: mine.filter(m => (m.joined ?? '').startsWith(thisMonth)).length,
      checkinsToday: todays.filter(c => c.color !== 'red').length,
      inside: todays.filter(c => insideNow(c, now)).length
    },
    joins,
    heat,
    expiring: showMembers ? rows.filter(r => (r.status === 'soon' || r.status === 'ok') && r.days <= 7).sort((a, b) => a.days - b.days).slice(0, 15) : [],
    dues: dueList,
    gayab: showMembers ? rows.filter(r => r.gayab).sort((a, b) => a.lastIn - b.lastIn).slice(0, 15) : [],
    birthdays: showMembers ? rows.filter(r => r.status !== 'left' && isDay(r.dob) && r.dob.slice(5) === day.slice(5)) : [],
    alerts
  };
}

/** The check-in screen never sees money: it only says "fees due, pay at the desk". */
const forScreen = (ctx: Ctx, r: GateResult): GateResult => (ctx.gateDevice ? { ...r, dueAmount: 0 } : r);

/* ---------- actions ---------- */
export const GATE_OPS = {
  'checkin.scan': {
    perm: 'checkin.use',
    gate: true,
    async run(ctx, input, me) {
      const { store, qrSecret } = ctx.deps;
      const s = await getSettings(store);
      const hit = await findByCard(store, qrSecret, s, String(input.text ?? '').slice(0, 300), ctx.now);
      if (hit === 'old') throw new AppError(400, 'gate.oldCode');
      if (hit === 'static') throw new AppError(400, 'gate.staticOff');
      if (!hit) throw new AppError(404, 'gate.unknownCard');
      return { result: forScreen(ctx, await enter(ctx, me, s, hit.id, input.kiosk === true ? 'kiosk' : 'qr', pickBranch(me, input.branchId))) };
    }
  },

  /** Search by name, member number or the last digits of the phone (members without their card). */
  'checkin.find': {
    perm: 'checkin.use',
    gate: true,
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const q = String(input.q ?? '').trim().toLowerCase().slice(0, 60);
      if (q.length < 2) return { list: [] };
      const s = await getSettings(store), day = today(s, ctx.now), digits = q.replace(/\D/g, '');
      const hit = (m: Member) => (m.code ?? '').toLowerCase() === q || m.name.toLowerCase().includes(q) || (digits.length >= 3 && digits.length === q.replace(/[\s+-]/g, '').length && (m.phone ?? '').replace(/\D/g, '').endsWith(digits));
      const list = (await getMembers(store, 20000)).filter(m => inScope(me, branchOf(m)) && hit(m)).slice(0, 10).map(m => {
        const st = memberStatus(m, s, day);
        return { id: m.id, code: m.code ?? '', name: m.name, phone: `•••${(m.phone ?? '').replace(/\D/g, '').slice(-4)}`, color: gateColor(st.key), key: st.key, days: st.days };
      });
      return { list };
    }
  },

  'checkin.enter': {
    perm: 'checkin.use',
    gate: true,
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const m = await memberFor(store, me, input.id);
      return { result: forScreen(ctx, await enter(ctx, me, await getSettings(store), m.id, 'desk', pickBranch(me, input.branchId))) };
    }
  },

  'checkin.day': {
    perm: 'checkin.use',
    gate: true,
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store), cur = today(s, ctx.now);
      const day = isDay(input.day) && input.day <= cur ? input.day : cur;
      const list = (await store.query<Checkin>('checkins', { where: [['day', '==', day]] })).map(d => d.data).filter(c => inScope(me, c.branchId || MAIN_BRANCH)).sort((a, b) => b.at - a.at);
      return { day, checkins: list, inside: day === cur ? list.filter(c => insideNow(c, ctx.now)).length : 0 };
    }
  },

  /**
   * Attendance for a date range: totals, visits per day, visits per member and the latest check-ins.
   * The counter (no reports.view) sees at most the last 31 days (today, this week, this month);
   * the owner / manager any range up to a year. One member only when memberId is given.
   */
  'checkin.range': {
    perm: 'checkin.use',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store), cur = today(s, ctx.now);
      const to = isDay(input.to) && input.to <= cur ? input.to : cur;
      let from = isDay(input.from) && input.from <= to ? input.from : to;
      const oldest = can(me, 'reports.view') ? addDays(to, -366) : addDays(cur, -31);
      if (from < oldest) from = oldest;
      const memberId = typeof input.memberId === 'string' && isMemberId(input.memberId) ? input.memberId : '';
      const raw = memberId
        ? (await store.query<Checkin>('checkins', { where: [['memberId', '==', memberId]] })).map(d => d.data).filter(c => c.day >= from && c.day <= to)
        : (await store.query<Checkin>('checkins', { where: [['day', '>=', from], ['day', '<=', to]] })).map(d => d.data);
      const list = raw.filter(c => inScope(me, c.branchId || MAIN_BRANCH)).sort((a, b) => b.at - a.at);
      const came = list.filter(c => c.allowed !== false && c.color !== 'red');
      const days = new Map<string, { day: string; visits: number; denied: number }>();
      for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { day: d, visits: 0, denied: 0 });
      const people = new Map<string, { memberId: string; name: string; visits: number; lastAt: number }>();
      for (const c of list) {
        const row = days.get(c.day);
        const ok = c.allowed !== false && c.color !== 'red';
        if (row) { if (ok) row.visits++; else row.denied++; }
        if (!ok) continue;
        const p = people.get(c.memberId) ?? { memberId: c.memberId, name: c.name, visits: 0, lastAt: 0 };
        p.visits++; if (c.at > p.lastAt) { p.lastAt = c.at; p.name = c.name; }
        people.set(c.memberId, p);
      }
      return {
        from, to, today: cur,
        totals: { visits: came.length, members: people.size, denied: list.length - came.length, inside: to === cur ? list.filter(c => insideNow(c, ctx.now)).length : 0 },
        days: [...days.values()],
        members: [...people.values()].sort((a, b) => b.visits - a.visits || b.lastAt - a.lastAt),
        checkins: list.slice(0, 1500)
      };
    }
  },

  'checkin.checkout': {
    perm: 'checkin.use',
    gate: true,
    async run(ctx, input, me) {
      const id = String(input.id ?? '');
      const [day = '', mid = ''] = id.split('_');
      if (!isDay(day) || !isMemberId(mid)) throw new AppError(404, 'error.notFound');
      let out: Checkin | null = null;
      await ctx.deps.store.mutate<Checkin>(`checkins/${id}`, c => {
        if (!c || !inScope(me, c.branchId || MAIN_BRANCH)) throw new AppError(404, 'error.notFound');
        out = { ...c, checkoutAt: ctx.now };
        return { data: out };
      });
      return { checkin: out as unknown as Checkin };
    }
  },

  /** Security alerts of the last 7 days (an unpaid member scanned or was let in). */
  // The counter (receptionist) sees these too: it is who stops an unpaid member at the door.
  'alerts.list': {
    perm: 'members.view',
    async run(ctx, _i, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store);
      const since = addDays(today(s, ctx.now), -6);
      const [list, members] = await Promise.all([store.query<Alert>('alerts', { where: [['day', '>=', since]] }).then(l => l.map(d => d.data)), getMembers(store, 20000)]);
      const byId = new Map(members.map(m => [m.id, m]));
      return { alerts: list.filter(a => { const m = byId.get(a.memberId); return !m || inScope(me, branchOf(m)); }).sort((a, b) => b.at - a.at).slice(0, 300) };
    }
  },

  /**
   * The counter screen's cheap poll: only alerts that changed after `since` (a few documents, no member list),
   * so a screen asking every 20 seconds costs almost nothing. The first call (since = 0) just returns the clock.
   */
  'alerts.since': {
    perm: 'members.view',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const asked = Number(input.since);
      if (!Number.isFinite(asked) || asked <= 0) return { alerts: [], now: ctx.now };
      const since = Math.max(asked, ctx.now - 10 * 60_000);
      const fresh = (await store.query<Alert>('alerts', { where: [['at', '>', since]], limit: 20 })).map(d => d.data).filter(a => !a.seen);
      const mine: Alert[] = [];
      for (const a of fresh) {
        const m = await getMember(store, a.memberId);
        if (!m || inScope(me, branchOf(m))) mine.push(a);
      }
      return { alerts: mine.sort((a, b) => b.at - a.at), now: ctx.now };
    }
  },

  'alerts.seen': {
    perm: 'members.view',
    async run(ctx, input) {
      const { store } = ctx.deps;
      const ids = Array.isArray(input.ids) ? input.ids.map(String) : [];
      const unseen = (await store.query<Alert>('alerts', { where: [['seen', '==', false]] })).map(d => d.data).filter(a => input.all === true || ids.includes(a.id));
      if (unseen.length) await store.commit(unseen.map(a => ({ set: `alerts/${a.id}`, data: { ...a, seen: true, seenAt: ctx.now } })));
      return { seen: unseen.map(a => a.id) };
    }
  },

  'dash.summary': {
    async run(ctx, input, me) {
      const branch = typeof input.branchId === 'string' && inScope(me, input.branchId) ? input.branchId : '';
      const key = `${me.uid}|${me.role}|${branch}`;
      let byStore = dashCache.get(ctx.deps.store);
      if (!byStore) { byStore = new Map(); dashCache.set(ctx.deps.store, byStore); }
      const hit = byStore.get(key), mark = await getMoneyMark(ctx.deps.store);
      if (hit && hit.mark === mark && ctx.now - hit.at < 60_000 && input.fresh !== true) return { dash: hit.dash };
      const dash = await buildDashboard(ctx, me, branch);
      byStore.set(key, { at: ctx.now, mark, dash });
      return { dash };
    }
  }
} satisfies Partial<Record<Action, Def>>;

