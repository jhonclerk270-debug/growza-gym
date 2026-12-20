/** The check-in screen: its own PIN and cookie, only check-in actions, never money. */
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, dayIn, type Member } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { memoryIdentity, memoryStore } from '../memory.js';

const TZ = 'Asia/Karachi';
const today = () => dayIn(TZ, Date.now());
let store: ReturnType<typeof memoryStore>, deps: Deps, handler: ReturnType<typeof createHandler>;

beforeEach(() => {
  const m = (id: string, name: string, due: number, over: Partial<Member> = {}): Member =>
    ({ id, name, phone: '0300 1234567', planId: 'm1', fee: 3000, joined: addDays(today(), -40), dueDate: addDays(today(), due), note: '', left: false, visits: 0, recent: [], lastIn: 0, keyV: 1, keyHash: '', created: 1, ...over });
  store = memoryStore({
    'config/main': { name: 'Iron Fit', country: 'pk', soonDays: 3, graceDays: 3, gayabDays: 10 },
    'config/plans': { list: [{ id: 'm1', name: 'Monthly', months: 1, price: 3000 }] },
    'members/paidmember': m('paidmember', 'Paid Pete', 20),
    'members/owesmoney': m('owesmoney', 'Owing Olga', 1, { dueAmount: 1500 })
  });
  deps = { store, identity: memoryIdentity(), sessionSecret: 'x'.repeat(40), qrSecret: 'q'.repeat(40), adminPin: '482917', serverEmail: 'server@gym.app', configured: true };
  handler = createHandler(() => deps);
});

type Out = { status: number; json: Record<string, any>; cookies: Record<string, string> }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(action: string, body: object = {}, cookie = '', ip = '1.2.3.4'): Promise<Out> {
  const req = Object.assign(new PassThrough(), { method: 'POST', headers: { 'x-gym-app': '1', cookie }, socket: { remoteAddress: ip }, body: { action, ...body } });
  const out: Out = { status: 0, json: {}, cookies: {} };
  const res = {
    statusCode: 0, headers: {} as Record<string, unknown>,
    setHeader(k: string, v: unknown) { this.headers[k.toLowerCase()] = v; },
    end(s: string) {
      out.status = this.statusCode; out.json = JSON.parse(s);
      for (const c of (this.headers['set-cookie'] as string[] | undefined) ?? []) { const [kv = ''] = c.split(';'); const i = kv.indexOf('='); out.cookies[kv.slice(0, i)] = kv; }
    }
  };
  await handler(req as never, res as never);
  return out;
}
async function owner() {
  const r = await call('auth.setup', { pin: '482917', name: 'Owner', email: 'owner@gym.com', password: 'longpassword1', gymName: 'Iron Fit', region: 'pk' });
  expect(r.status).toBe(200);
  return r.cookies.gym_staff ?? '';
}
async function screen(pin: string) {
  const r = await call('gate.login', { pin });
  expect(r.status).toBe(200);
  return r.cookies.gym_gate ?? '';
}

describe('check-in screen', () => {
  it('needs a PIN made by the owner, shown only to owner/manager', async () => {
    expect((await call('gate.login', { pin: '123456' })).json.code).toBe('gate.noPinYet');
    const own = await owner();
    expect((await call('gate.info', {}, own)).json).toMatchObject({ on: false, pin: '' });
    const made = await call('gate.newPin', {}, own);
    expect(made.json.pin).toMatch(/^\d{6}$/);
    expect(store.dump().get('secure/gate')).toMatchObject({ pin: made.json.pin, v: 1 }); // same doc the classic /gate reads
    expect((await call('gate.info', {})).status).toBe(401); // nobody signed in
    const status = await call('gate.status');
    expect(status.json).toMatchObject({ hasPin: true, signedIn: false, gym: 'Iron Fit', settings: null });
  });

  it('opens with the PIN and can only do check-ins, never money', async () => {
    const own = await owner();
    const { pin } = (await call('gate.newPin', {}, own)).json;
    expect((await call('gate.login', { pin: pin === '111111' ? '222222' : '111111' })).json.code).toBe('gate.wrongPin');
    const g = await screen(pin);
    expect((await call('gate.status', {}, g)).json).toMatchObject({ signedIn: true });

    const found = await call('checkin.find', { q: 'olga' }, g);
    expect(found.json.list[0].id).toBe('owesmoney');
    const r = await call('checkin.enter', { id: 'owesmoney' }, g);
    expect(r.status).toBe(200);
    expect(r.json.result.dueAmount).toBe(0); // hidden from the screen
    expect((await call('checkin.enter', { id: 'owesmoney' }, own)).json.result.dueAmount).toBe(1500); // the owner still sees it
    expect((await call('checkin.day', {}, g)).json.checkins).toHaveLength(1);

    for (const a of ['members.list', 'pay.list', 'pay.duesList', 'dash.summary', 'alerts.list', 'plans.list', 'gate.info', 'gate.newPin', 'settings.save', 'staff.list']) {
      expect([401, 403], a).toContain((await call(a, {}, g)).status);
    }
  });

  it('a new PIN or turning it off signs the tablets out', async () => {
    const own = await owner();
    const g = await screen((await call('gate.newPin', {}, own)).json.pin);
    expect((await call('checkin.day', {}, g)).status).toBe(200);
    const fresh = (await call('gate.newPin', {}, own)).json.pin;
    const out = await call('checkin.day', {}, g);
    expect(out.status).toBe(401);
    expect(out.json.code).toBe('gate.signedOut');
    const g2 = await screen(fresh);
    expect((await call('gate.off', {}, own)).json.on).toBe(false);
    expect((await call('checkin.day', {}, g2)).status).toBe(401);
  });

  it('locks the PIN after 5 wrong tries from one network', async () => {
    const own = await owner();
    const { pin } = (await call('gate.newPin', {}, own)).json;
    const wrong = pin === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) await call('gate.login', { pin: wrong }, '', '9.9.9.9');
    expect((await call('gate.login', { pin }, '', '9.9.9.9')).json.code).toBe('auth.locked');
    expect((await call('gate.login', { pin }, '', '8.8.8.8')).status).toBe(200);
  });

  it('a staff cookie alone does not open the screen, and the screen cookie gives no staff rights', async () => {
    const own = await owner();
    expect((await call('gate.status', {}, own)).json.signedIn).toBe(false);
    const g = await screen((await call('gate.newPin', {}, own)).json.pin);
    expect((await call('auth.status', {}, g)).json.session).toBeNull();
  });
});

describe('attendance (checkin.range)', () => {
  it('counts visits per day and per member; the tablet cannot read it', async () => {
    const own = await owner();
    await call('gate.newPin', {}, own);
    const pin = (await call('gate.info', {}, own)).json.pin as string;
    const g = await screen(pin);
    expect((await call('checkin.enter', { id: 'paidmember' }, own)).status).toBe(200);
    const d10 = addDays(today(), -10), d60 = addDays(today(), -60);
    const seed = (id: string, day: string, over: object = {}) => store.set(`checkins/${day}_${id}`, { id: `${day}_${id}`, memberId: id, name: id === 'paidmember' ? 'Paid Pete' : 'Owing Olga', day, at: Date.parse(`${day}T10:00:00Z`), color: 'green', key: 'ok', how: 'qr', ...over });
    await seed('paidmember', d10); await seed('owesmoney', d10, { color: 'red', allowed: false, key: 'expired' }); await seed('paidmember', d60);

    const r = await call('checkin.range', { from: addDays(today(), -90), to: today() }, own);
    expect(r.status).toBe(200);
    expect(r.json.totals).toMatchObject({ visits: 3, members: 1, denied: 1 });
    expect(r.json.members[0]).toMatchObject({ memberId: 'paidmember', visits: 3 });
    expect(r.json.days.find((d: { day: string }) => d.day === d10)).toMatchObject({ visits: 1, denied: 1 });

    const one = await call('checkin.range', { from: addDays(today(), -30), to: today(), memberId: 'owesmoney' }, own);
    expect(one.json.totals).toMatchObject({ visits: 0, denied: 1 });

    expect((await call('checkin.range', {}, g)).status).toBe(401); // the entrance tablet only scans
  });
});
