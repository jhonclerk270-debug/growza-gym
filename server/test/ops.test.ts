import { createHash, createHmac } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, addMonths, type Alert, dayIn, type Invoice, type Member, type Payment } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { rotatingCode } from '../gym.js';
import { memoryIdentity, memoryStore } from '../memory.js';

const QR = 'q'.repeat(40);
const TZ = 'Asia/Karachi';
const today = () => dayIn(TZ, Date.now());
let store: ReturnType<typeof memoryStore>, identity: ReturnType<typeof memoryIdentity>, deps: Deps, handler: ReturnType<typeof createHandler>;

/** The classic app's own card maths (api/_lib/core.js), copied here on purpose. */
const classicToken = (id: string, v: number) => createHmac('sha256', QR).update(`member:${id}:v${v}`).digest('hex').slice(0, 32);
const classicHash = (t: string) => createHash('sha256').update(`card:${t}`).digest('hex');

function classicMember(id: string, over: Partial<Member> = {}): Member {
  return { id, name: `Classic ${id}`, phone: '0300 1234567', planId: 'm1', fee: 3000, joined: addDays(today(), -40), dueDate: addDays(today(), 10), note: '', left: false, visits: 4, recent: [], lastIn: 0, keyV: 1, keyHash: classicHash(classicToken(id, 1)), created: 1, ...over };
}

beforeEach(() => {
  store = memoryStore({
    'config/main': { name: 'Iron Fit', country: 'pk', soonDays: 3, graceDays: 3, gayabDays: 10 },
    'config/plans': { list: [{ id: 'm1', name: 'Monthly', months: 1, price: 3000 }, { id: 'm3', name: '3 months', months: 3, price: 8000 }] },
    'members/classic001': classicMember('classic001'),
    'members/classic002': classicMember('classic002', { name: 'Late Larry', dueDate: addDays(today(), -10) })
  });
  identity = memoryIdentity();
  deps = { store, identity, sessionSecret: 'x'.repeat(40), qrSecret: QR, adminPin: '482917', serverEmail: 'server@gym.app', configured: true };
  handler = createHandler(() => deps);
});

async function call(action: string, body: object = {}, cookie = '') {
  const req = Object.assign(new PassThrough(), { method: 'POST', headers: { 'x-gym-app': '1', cookie }, socket: { remoteAddress: '1.2.3.4' }, body: { action, ...body } });
  const out: { status: number; json: Record<string, any>; cookie: string } = { status: 0, json: {}, cookie }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = {
    statusCode: 0, headers: {} as Record<string, unknown>,
    setHeader(k: string, v: unknown) { this.headers[k.toLowerCase()] = v; },
    end(s: string) {
      out.status = this.statusCode; out.json = JSON.parse(s);
      const c = (this.headers['set-cookie'] as string[] | undefined)?.find(x => x.startsWith('gym_staff='));
      if (c) out.cookie = c.split(';')[0] ?? '';
    }
  };
  await handler(req as never, res as never);
  return out;
}
async function owner() {
  const r = await call('auth.setup', { pin: '482917', name: 'Owner', email: 'owner@gym.com', password: 'longpassword1', gymName: 'Iron Fit', region: 'pk' });
  expect(r.status).toBe(200);
  return r.cookie;
}
async function staff(own: string, role: string, branchIds: string[] = ['main']) {
  const email = `${role}${branchIds.join('')}@gym.com`;
  const r = await call('staff.invite', { name: role, email, phone: '', role, branchIds }, own);
  expect(r.status).toBe(200);
  identity.users.get(email)!.password = 'staffpass123';
  return (await call('auth.login', { email, password: 'staffpass123' })).cookie;
}
const doc = <T>(path: string) => store.dump().get(path) as T;
const newMember = async (c: string, over: object = {}) => (await call('members.save', { name: 'Ali Khan', phone: '0300 7654321', planId: 'm1', fee: 0, joined: today(), dueDate: '', branchId: 'main', ...over }, c)).json.member as Member;

describe('classic data keeps working', () => {
  it('lists classic members with status, gives them numbers once, and accepts their printed cards', async () => {
    const c = await owner();
    const list = await call('members.list', {}, c);
    expect(list.json.needCodes).toBe(2);
    expect(list.json.members.find((m: { id: string }) => m.id === 'classic002').status).toBe('expired');
    expect((await call('members.migrate', {}, c)).json.updated).toBe(2);
    expect((await call('members.migrate', {}, c)).json.updated).toBe(0);
    expect(doc<Member>('members/classic001')).toMatchObject({ code: 'GYM-0001', branchId: 'main', phoneE164: '+923001234567', visits: 4 });
    // printed card from the classic app
    const scan = await call('checkin.scan', { text: `https://gym.example/m.html#k=${classicToken('classic001', 1)}` }, c);
    expect(scan.json.result).toMatchObject({ color: 'green', key: 'ok', name: 'Classic classic001' });
    expect(doc<Member>('members/classic001').visits).toBe(5);
    // the card link the new admin gives out is the classic one
    expect((await call('members.card', { id: 'classic001' }, c)).json.token).toBe(classicToken('classic001', 1));
  });

  it('expired members are stopped and leave a classic security alert; paying closes it', async () => {
    const c = await owner();
    const r = await call('checkin.scan', { text: classicToken('classic002', 1) }, c);
    expect(r.json.result).toMatchObject({ color: 'red', key: 'expired' });
    const alert = doc<{ text: string; color: string; paid: boolean }>(`alerts/${today()}_classic002`);
    expect(alert).toMatchObject({ text: '10 days late', color: 'red', paid: false });
    expect(doc<{ allowed: boolean; denyReason: string }>(`checkins/${today()}_classic002`)).toMatchObject({ allowed: false, denyReason: 'expired' });
    await call('pay.sale', { memberId: 'classic002', planId: 'm1', method: 'cash', amount: 3000 }, c);
    expect(doc<{ paid: boolean }>(`alerts/${today()}_classic002`).paid).toBe(true);
  });

  it('settings saved in the new admin reach the classic screens', async () => {
    const c = await owner();
    const s = (await call('auth.status', {}, c)).json.session.settings;
    await call('settings.save', { ...s, name: 'Iron Fit 2', graceDays: 7 }, c);
    expect(doc<Record<string, unknown>>('config/main')).toMatchObject({ name: 'Iron Fit 2', graceDays: 7, tz: 300, country: 'pk', soonDays: 3 });
  });

  it('plan changes copy the classic list once and keep config/plans in step', async () => {
    const c = await owner();
    const r = await call('plans.save', { name: '15 days', unit: 'days', length: 15, price: 1800 }, c);
    expect(r.status).toBe(200);
    const ids = (await call('plans.list', {}, c)).json.plans.map((p: { id: string }) => p.id);
    expect(ids.slice(0, 2)).toEqual(['m1', 'm3']);
    expect(doc<{ list: { name: string; months: number }[] }>('config/plans').list.map(p => [p.name, p.months])).toEqual([['Monthly', 1], ['3 months', 3], ['15 days', 1]]);
  });
});

describe('fees', () => {
  it('full payment moves the fee date and makes a numbered invoice', async () => {
    const c = await owner();
    const m = await newMember(c);
    expect(m.code).toBe('GYM-0001');
    expect(m.dueDate).toBe(today());
    const r = await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'jazzcash', amount: 3000, reference: 'TX123' }, c);
    expect(r.status).toBe(200);
    expect(r.json.member.dueDate).toBe(addMonths(today(), 1));
    expect(r.json.invoice).toMatchObject({ number: 'INV-00001', total: 3000, paid: 3000, due: 0 });
    expect(r.json.payment).toMatchObject({ method: 'jazzcash', kind: 'membership', status: 'completed', reference: 'TX123', month: today().slice(0, 7) });
  });

  it('partial payments become dues; dues payments settle the invoice', async () => {
    const c = await owner();
    const m = await newMember(c);
    const sale = await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'cash', amount: 2000 }, c);
    expect(sale.json.member).toMatchObject({ dueAmount: 1000, dueSince: today() });
    expect((await call('pay.duesList', {}, c)).json.rows).toEqual(expect.arrayContaining([expect.objectContaining({ memberId: m.id, kind: 'partial', amount: 1000, bucket: '0-7' })]));
    expect((await call('pay.dues', { memberId: m.id, method: 'cash', amount: 1500 }, c)).json.code).toBe('pay.tooMuch');
    const d = await call('pay.dues', { memberId: m.id, method: 'cash', amount: 1000 }, c);
    expect(d.json.member).toMatchObject({ dueAmount: 0, dueSince: '' });
    expect(doc<Invoice>(`invoices/${sale.json.invoice.id}`)).toMatchObject({ paid: 3000, due: 0 });
  });

  it('adds tax when prices do not include it, and applies promo codes', async () => {
    const c = await owner();
    const s = (await call('auth.status', {}, c)).json.session.settings;
    await call('settings.save', { ...s, taxPercent: 10, taxInclusive: false }, c);
    await call('promos.save', { code: 'new10', kind: 'percent', value: 10 }, c);
    const m = await newMember(c);
    const r = await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'cash', amount: 2970, promoCode: 'NEW10' }, c);
    expect(r.json.invoice).toMatchObject({ subtotal: 3000, discount: 300, tax: 270, total: 2970, due: 0 });
    expect(doc<{ uses: number }>('promos/NEW10').uses).toBe(1);
    expect((await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'cash', amount: 0, promoCode: 'NOPE' }, c)).json.code).toBe('pay.promoInvalid');
  });

  it('refuses methods the gym switched off', async () => {
    const c = await owner();
    const m = await newMember(c);
    expect((await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'upi', amount: 3000 }, c)).json).toMatchObject({ code: 'validation.method', field: 'method' });
  });

  it('plan change credits the unused part of the current plan', async () => {
    const c = await owner();
    const m = await newMember(c);
    await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'cash', amount: 3000 }, c);
    const q = (await call('pay.upgradeQuote', { memberId: m.id, planId: 'm3' }, c)).json.quote;
    expect(q).toMatchObject({ credit: 3000, price: 8000, charge: 5000, extraDays: 0, from: today(), to: addMonths(today(), 3) });
    const r = await call('pay.upgrade', { memberId: m.id, planId: 'm3', method: 'cash', amount: 5000 }, c);
    expect(r.json.invoice).toMatchObject({ total: 5000, due: 0 });
    expect(r.json.member).toMatchObject({ planId: 'm3', dueDate: addMonths(today(), 3), fee: 8000 });
  });

  it('member payments wait for a check, then approve or reject', async () => {
    const c = await owner();
    const p = (id: string): Payment => ({ id, memberId: 'classic001', name: 'Classic', amount: 3000, method: 'easypaisa', plan: 'Monthly', months: 1, from: '', to: '', at: Date.now(), day: today(), month: today().slice(0, 7), kind: 'membership', status: 'pending_verification', planId: 'm1', reference: 'EP-1', branchId: 'main' });
    await store.set('payments/pend000001', p('pend000001'));
    await store.set('payments/pend000002', p('pend000002'));
    expect((await call('pay.pending', {}, c)).json.payments).toHaveLength(2);
    const ok = await call('pay.approve', { paymentId: 'pend000001' }, c);
    expect(ok.json.payment).toMatchObject({ status: 'completed', reference: 'EP-1', id: 'pend000001' });
    expect(doc<Member>('members/classic001').dueDate).toBe(addMonths(addDays(today(), 10), 1));
    const no = await call('pay.reject', { paymentId: 'pend000002', reason: 'Not received' }, c);
    expect(no.json.payment).toMatchObject({ status: 'rejected', rejectReason: 'Not received' });
    expect((await call('pay.pending', {}, c)).json.payments).toHaveLength(0);
  });

  it('refunds are negative payments and need the refund right', async () => {
    const c = await owner();
    const m = await newMember(c);
    const sale = await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'cash', amount: 3000 }, c);
    const rec = await staff(c, 'receptionist');
    expect((await call('pay.refund', { memberId: m.id, paymentId: sale.json.payment.id, method: 'cash', amount: 500, reason: 'Moved city' }, rec)).status).toBe(403);
    const r = await call('pay.refund', { memberId: m.id, paymentId: sale.json.payment.id, method: 'cash', amount: 500, reason: 'Moved city' }, c);
    expect(r.json.payment).toMatchObject({ amount: -500, kind: 'refund' });
    const list = (await call('pay.list', { from: today(), to: today() }, c)).json.payments as Payment[];
    expect(list.reduce((a, x) => a + x.amount, 0)).toBe(2500);
  });
});

describe('freeze and the gate', () => {
  it('a freeze stops the member and moves the fee date; ending it early gives the days back', async () => {
    const c = await owner();
    const before = doc<Member>('members/classic001').dueDate;
    const f = await call('members.freeze', { memberId: 'classic001', from: today(), days: 10, reason: 'Travel' }, c);
    expect(f.json.member.dueDate).toBe(addDays(before, 10));
    const r = await call('checkin.enter', { id: 'classic001' }, c);
    expect(r.json.result).toMatchObject({ color: 'red', key: 'frozen' });
    expect(store.dump().has(`alerts/${today()}_classic001`)).toBe(false); // not a money problem
    expect((await call('members.freeze', { memberId: 'classic001', from: today(), days: 5 }, c)).json.code).toBe('members.alreadyFrozen');
    const u = await call('members.unfreeze', { memberId: 'classic001' }, c);
    expect(u.json.member.dueDate).toBe(before);
    expect(u.json.member.freeze).toBeNull();
  });

  it('caps freeze days per period', async () => {
    const c = await owner();
    expect((await call('members.freeze', { memberId: 'classic001', from: today(), days: 31 }, c)).json).toMatchObject({ code: 'members.freezeLimit', vars: { days: 30 } });
  });

  it('rotating codes work for about a minute; printed cards can be switched off', async () => {
    const c = await owner();
    const now = Date.now();
    expect((await call('checkin.scan', { text: rotatingCode(QR, 'classic001', 1, now) }, c)).json.result.color).toBe('green');
    expect((await call('checkin.scan', { text: rotatingCode(QR, 'classic001', 1, now - 5 * 60_000) }, c)).json.code).toBe('gate.oldCode');
    expect((await call('checkin.scan', { text: rotatingCode('z'.repeat(40), 'classic001', 1, now) }, c)).json.code).toBe('gate.unknownCard');
    const s = (await call('auth.status', {}, c)).json.session.settings;
    await call('settings.save', { ...s, staticCards: false }, c);
    expect((await call('checkin.scan', { text: classicToken('classic001', 1) }, c)).json.code).toBe('gate.staticOff');
    expect((await call('checkin.scan', { text: rotatingCode(QR, 'classic001', 1, now) }, c)).json.result.color).toBe('green');
  });

  it('a card used again while its member is still inside is flagged (screenshot sharing); the counter poll sees it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(today() + 'T07:00:00Z')); // midday in Karachi, so the test never crosses midnight
    try {
      const c = await owner();
      const start = Date.now(), card = classicToken('classic001', 1), cid = `${today()}_classic001`;
      expect((await call('checkin.scan', { text: card, kiosk: true }, c)).json.result).toMatchObject({ color: 'green', again: false });
      // the same person scanning twice by mistake is fine
      vi.setSystemTime(start + 20_000);
      expect((await call('checkin.scan', { text: card, kiosk: true }, c)).json.result).toMatchObject({ color: 'green', again: true });
      expect(doc(`alerts/${cid}`)).toBeUndefined();
      const base = (await call('alerts.since', { since: 0 }, c)).json;
      expect(base.alerts).toEqual([]);
      // someone else with a photo of the card, five minutes later
      vi.setSystemTime(start + 5 * 60_000);
      const shared = (await call('checkin.scan', { text: card, kiosk: true }, c)).json.result;
      expect(shared).toMatchObject({ color: 'yellow', shared: true, sinceAt: start });
      expect(doc<Alert>(`alerts/${cid}`)).toMatchObject({ share: true, color: 'yellow', seen: false });
      expect(doc<{ at: number }>(`checkins/${cid}`).at).toBe(start); // the real entry time is kept
      expect(doc<Member>('members/classic001').visits).toBe(5);
      const poll = (await call('alerts.since', { since: base.now }, c)).json;
      expect(poll.alerts.map((a: Alert) => a.memberId)).toEqual(['classic001']);
      expect((await call('alerts.since', { since: poll.now }, c)).json.alerts).toEqual([]);
      // the desk letting them in is not flagged; after checking out, the card works normally again
      vi.setSystemTime(start + 6 * 60_000);
      expect((await call('checkin.enter', { id: 'classic001' }, c)).json.result.shared).toBeUndefined();
      await call('checkin.checkout', { id: cid }, c);
      vi.setSystemTime(start + 90 * 60_000);
      expect((await call('checkin.scan', { text: card, kiosk: true }, c)).json.result).toMatchObject({ color: 'green', again: true });
      expect((await call('checkin.scan', { text: 'r1.classic001.1.' + '0'.repeat(20) }, c)).json.code).toBe('gate.oldCode');
      expect((await call('checkin.scan', { text: 'x'.repeat(5000) }, c)).json.code).toBe('gate.unknownCard');
    } finally { vi.useRealTimers(); }
  });

  it('a new card stops the old one', async () => {
    const c = await owner();
    const t = (await call('members.newCard', { id: 'classic001' }, c)).json.token;
    expect((await call('checkin.scan', { text: classicToken('classic001', 1) }, c)).json.code).toBe('gate.unknownCard');
    expect((await call('checkin.scan', { text: t }, c)).json.result.color).toBe('green');
  });

  it('desk search finds by name, member number and phone digits; check-out empties the room', async () => {
    const c = await owner();
    await call('members.migrate', {}, c);
    expect((await call('checkin.find', { q: 'larry' }, c)).json.list.map((x: { id: string }) => x.id)).toEqual(['classic002']);
    expect((await call('checkin.find', { q: 'gym-0001' }, c)).json.list).toHaveLength(1);
    expect((await call('checkin.find', { q: '4567' }, c)).json.list).toHaveLength(2);
    await call('checkin.enter', { id: 'classic001' }, c);
    expect((await call('checkin.day', {}, c)).json.inside).toBe(1);
    await call('checkin.checkout', { id: `${today()}_classic001` }, c);
    expect((await call('checkin.day', {}, c)).json.inside).toBe(0);
  });
});

describe('roles and branches', () => {
  it('receptionists take fees but see no money reports; trainers see no members', async () => {
    const c = await owner();
    const rec = await staff(c, 'receptionist');
    const tr = await staff(c, 'trainer');
    expect((await call('members.list', {}, rec)).status).toBe(200);
    expect((await call('pay.sale', { memberId: 'classic001', planId: 'm1', method: 'cash', amount: 3000 }, rec)).status).toBe(200);
    expect((await call('pay.list', { from: today(), to: today() }, rec)).status).toBe(403);
    expect((await call('dash.summary', {}, rec)).json.dash.money).toBeNull();
    expect((await call('dash.summary', {}, c)).json.dash.money.todayTotal).toBe(3000);
    expect((await call('members.list', {}, tr)).status).toBe(403);
    expect((await call('checkin.enter', { id: 'classic001' }, tr)).status).toBe(200);
    expect((await call('plans.save', { name: 'X', unit: 'months', length: 1, price: 1 }, rec)).status).toBe(403);
  });

  it('staff of one branch cannot see members of another', async () => {
    const c = await owner();
    await call('branches.save', { name: 'North' }, c);
    const rec = await staff(c, 'receptionist', ['north']);
    expect((await call('members.list', {}, rec)).json.members).toHaveLength(0);
    expect((await call('members.get', { id: 'classic001' }, rec)).status).toBe(404);
    const m = await newMember(rec, { branchId: 'north' });
    expect(m.branchId).toBe('north');
    expect((await call('members.save', { name: 'X', planId: 'm1', fee: 0, joined: today(), branchId: 'main' }, rec)).json.field).toBe('branchId');
  });

  it('every member and money change is in the audit log', async () => {
    const c = await owner();
    const m = await newMember(c);
    await call('pay.sale', { memberId: m.id, planId: 'm1', method: 'cash', amount: 3000 }, c);
    await call('members.save', { ...m, name: 'Ali K.', dueDate: m.dueDate, fee: 3000 }, c);
    const actions = [...store.dump().entries()].filter(([p]) => p.startsWith('auditLogs/')).map(([, d]) => (d as { action: string }).action);
    expect(actions).toEqual(expect.arrayContaining(['member.create', 'payment.create', 'member.update']));
  });
});
