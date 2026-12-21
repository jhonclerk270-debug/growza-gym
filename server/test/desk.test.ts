/** The counter screen (/reception): each receptionist / cashier signs in with their own PIN; only counter work, never reports or settings. */
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, dayIn } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { memoryIdentity, memoryStore } from '../memory.js';

let store: ReturnType<typeof memoryStore>, deps: Deps, handler: ReturnType<typeof createHandler>;
beforeEach(() => {
  store = memoryStore({ 'config/plans': { list: [{ id: 'm1', name: 'Monthly', months: 1, price: 3000 }] } });
  deps = { store, identity: memoryIdentity(), sessionSecret: 'x'.repeat(40), qrSecret: 'q'.repeat(40), adminPin: '482917', serverEmail: 'server@gym.app', configured: true };
  handler = createHandler(() => deps);
});

type Out = { status: number; json: Record<string, any>; cookies: Record<string, string> }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(action: string, body: object = {}, cookie = '', desk = '', ip = '1.2.3.4'): Promise<Out> {
  const headers: Record<string, string> = { 'x-gym-app': '1', cookie };
  if (desk) headers['x-gym-desk'] = desk;
  const req = Object.assign(new PassThrough(), { method: 'POST', headers, socket: { remoteAddress: ip }, body: { action, ...body } });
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
const D = 'reception';

describe('counter screen', () => {
  it('owner adds a counter person with a PIN; the PIN opens /reception with receptionist rights only', async () => {
    const own = await owner();
    const add = await call('desk.add', { name: 'Ali Counter', phone: '', branchIds: ['main'] }, own);
    expect(add.status).toBe(200);
    expect(add.json.user).toMatchObject({ name: 'Ali Counter', role: 'receptionist', email: '' });
    const pin = add.json.pin.pin as string;
    expect(pin).toMatch(/^\d{6}$/);
    expect((await call('desk.pins', {}, own)).json.pins).toHaveLength(1);

    expect((await call('desk.status', { screen: D }, '', D)).json.session).toBeNull();
    expect((await call('desk.login', { screen: D, pin: '000000' }, '', D)).json.code).toBe('desk.wrongPin');
    const ok = await call('desk.login', { screen: D, pin }, '', D);
    expect(ok.status).toBe(200);
    expect(ok.json.session.user.name).toBe('Ali Counter');
    const ck = ok.cookies.gym_desk_reception ?? '';
    expect(ck).toContain('gym_desk_reception=');
    expect(ok.cookies.gym_staff).toBeUndefined(); // never an admin login

    // counter work is allowed
    expect((await call('members.list', {}, ck, D)).status).toBe(200);
    expect((await call('requests.list', {}, ck, D)).status).toBe(200);
    expect((await call('members.apps', {}, ck, D)).status).toBe(403); // app logins stay with the owner
    expect((await call('pay.duesList', {}, ck, D)).status).toBe(200);
    expect((await call('leads.list', {}, ck, D)).status).toBe(200);
    expect((await call('alerts.list', {}, ck, D)).status).toBe(200); // security alerts are on the counter too
    const m = await call('members.save', { name: 'New Member', phone: '0300 1112222', planId: 'm1', fee: 0, joined: dayIn('Asia/Karachi', Date.now()), dueDate: '', branchId: 'main' }, ck, D);
    expect(m.status).toBe(200);
    // reports, refunds, staff, settings, PINs: refused
    for (const a of ['pay.list', 'pay.pending', 'staff.list', 'settings.save', 'desk.pins', 'audit.list', 'website.save', 'gate.info']) {
      expect((await call(a, {}, ck, D)).status, a).toBe(403);
    }
    // the dashboard has no money for the counter
    expect((await call('dash.summary', {}, ck, D)).json.dash.money).toBeNull();
    // the screen cookie is not an admin login
    expect((await call('members.list', {}, ck.replace('gym_desk_reception', 'gym_staff'))).status).toBe(401);
    // and the owner's admin cookie does not work on the screen
    expect((await call('members.list', {}, own, D)).status).toBe(401);
  });

  it('a new PIN, removing the PIN or switching the person off signs the screen out', async () => {
    const own = await owner();
    const add = await call('desk.add', { name: 'Sara', phone: '', branchIds: ['main'] }, own);
    const uid = add.json.user.uid as string;
    const login = async (pin: string) => (await call('desk.login', { screen: D, pin }, '', D)).cookies.gym_desk_reception ?? '';
    let ck = await login(add.json.pin.pin);
    expect((await call('members.list', {}, ck, D)).status).toBe(200);

    const next = await call('desk.newPin', { uid }, own);
    expect(next.json.pin.pin).not.toBe(add.json.pin.pin);
    const gone = await call('members.list', {}, ck, D);
    expect(gone.status).toBe(401);
    expect(gone.json.code).toBe('desk.signedOut');

    ck = await login(next.json.pin.pin);
    expect((await call('members.list', {}, ck, D)).status).toBe(200);
    await call('staff.update', { uid, name: 'Sara', phone: '', role: 'receptionist', branchIds: ['main'], active: false }, own);
    expect((await call('members.list', {}, ck, D)).status).toBe(401);
    expect((await call('desk.login', { screen: D, pin: next.json.pin.pin }, '', D)).status).toBe(401);

    await call('staff.update', { uid, name: 'Sara', phone: '', role: 'receptionist', branchIds: ['main'], active: true }, own);
    await call('desk.pinOff', { uid }, own);
    expect((await call('desk.login', { screen: D, pin: next.json.pin.pin }, '', D)).status).toBe(401);
  });

  it('only the owner manages PINs; only receptionists can have one; wrong PINs lock the network', async () => {
    const own = await owner();
    expect((await call('desk.pins')).status).toBe(401);
    const ownerUid = (await call('auth.status', {}, own)).json.session.user.uid;
    expect((await call('desk.newPin', { uid: ownerUid }, own)).status).toBe(400); // the owner uses /app, not a PIN
    for (let i = 0; i < 5; i++) await call('desk.login', { screen: D, pin: '111111' }, '', D, '9.9.9.9');
    expect((await call('desk.login', { screen: D, pin: '111111' }, '', D, '9.9.9.9')).status).toBe(429);
    expect((await call('desk.status', { screen: 'manager' }, '', 'manager')).status).toBe(403); // no such screen
  });
});

describe('counter attendance', () => {
  it('the counter sees at most the last 31 days', async () => {
    const own = await owner();
    const add = await call('desk.add', { name: 'Ali', phone: '', branchIds: ['main'] }, own);
    const ck = (await call('desk.login', { screen: D, pin: add.json.pin.pin }, '', D)).cookies.gym_desk_reception ?? '';
    const r = await call('checkin.range', { from: '2020-01-01' }, ck, D);
    expect(r.status).toBe(200);
    expect(r.json.from).toBe(addDays(r.json.today, -31));
    const o = await call('checkin.range', { from: '2020-01-01' }, own);
    expect(o.json.from).toBe(addDays(o.json.to, -366));
  });
});
