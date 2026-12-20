/** Phase 3B: the member app (/api/portal) and the staff invite. Logins never cross between staff and members. */
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, dayIn, type Member, type Payment } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { memoryIdentity, memoryStore } from '../memory.js';
import { createPortalHandler } from '../portal.js';

const QR = 'q'.repeat(40);
const today = () => dayIn('Asia/Karachi', Date.now());
let store: ReturnType<typeof memoryStore>, identity: ReturnType<typeof memoryIdentity>, deps: Deps;
let app: ReturnType<typeof createHandler>, portalH: ReturnType<typeof createPortalHandler>;

function member(id: string, over: Partial<Member> = {}): Member {
  return { id, name: `Member ${id}`, phone: '0300 1234567', email: `${id}@mail.com`, planId: 'm1', fee: 3000, joined: addDays(today(), -40), dueDate: addDays(today(), 10), note: 'staff only note', health: 'knee', left: false, visits: 4, recent: [], lastIn: 0, keyV: 1, keyHash: 'secret-hash', created: 1, code: `GYM-${id}`, ...over };
}

beforeEach(() => {
  store = memoryStore({
    'config/main': { name: 'Iron Fit', country: 'pk', soonDays: 3, graceDays: 3, gayabDays: 10 },
    'config/plans': { list: [{ id: 'm1', name: 'Monthly', months: 1, price: 3000 }, { id: 'm3', name: '3 months', months: 3, price: 8000 }] },
    'members/alice00001': member('alice00001'),
    'members/bob0000001': member('bob0000001', { dueAmount: 1000 }),
    'members/noemail001': member('noemail001', { email: '' })
  });
  identity = memoryIdentity();
  deps = { store, identity, sessionSecret: 'x'.repeat(40), qrSecret: QR, adminPin: '482917', serverEmail: 'server@gym.app', configured: true };
  app = createHandler(() => deps);
  portalH = createPortalHandler(() => deps);
});

type Out = { status: number; json: Record<string, any>; cookie: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function hit(h: typeof app, action: string, body: object, cookie: string, want: string): Promise<Out> {
  const req = Object.assign(new PassThrough(), { method: 'POST', headers: { 'x-gym-app': '1', cookie }, socket: { remoteAddress: '1.2.3.4' }, body: { action, ...body } });
  const out: Out = { status: 0, json: {}, cookie };
  const res = {
    statusCode: 0, headers: {} as Record<string, unknown>,
    setHeader(k: string, v: unknown) { this.headers[k.toLowerCase()] = v; },
    end(s: string) {
      out.status = this.statusCode; out.json = JSON.parse(s);
      const c = (this.headers['set-cookie'] as string[] | undefined)?.find(x => x.startsWith(`${want}=`));
      if (c) out.cookie = c.split(';')[0] ?? '';
    }
  };
  await h(req as never, res as never);
  return out;
}
const call = (action: string, body: object = {}, cookie = '') => hit(app, action, body, cookie, 'gym_staff');
const me = (action: string, body: object = {}, cookie = '') => hit(portalH, action, body, cookie, 'gym_member');
const doc = <T>(path: string) => store.dump().get(path) as T;

async function owner() {
  const r = await call('auth.setup', { pin: '482917', name: 'Owner', email: 'owner@gym.com', password: 'longpassword1', gymName: 'Iron Fit', region: 'pk' });
  expect(r.status).toBe(200);
  return r.cookie;
}
/** The staff invite, then the member "sets" a password through the emailed link. */
async function invited(own: string, id = 'alice00001', password = 'memberpass1') {
  const r = await call('members.appInvite', { id }, own);
  expect(r.status).toBe(200);
  const email = r.json.login.email as string;
  expect(identity.sent).toContain(email);
  identity.users.get(email)!.password = password;
  const login = await me('portal.login', { email, password });
  expect(login.status).toBe(200);
  return login.cookie;
}

describe('member app', () => {
  it('invites need the member\'s own email: not empty, not a staff email, not another member\'s', async () => {
    const c = await owner();
    expect((await call('members.appInvite', { id: 'noemail001' }, c)).json.code).toBe('portal.needEmail');
    await call('members.save', { ...member('alice00001'), id: 'alice00001', email: 'owner@gym.com', branchId: 'main' }, c);
    expect((await call('members.appInvite', { id: 'alice00001' }, c)).json.code).toBe('portal.emailStaff');
    expect((await call('members.appInvite', { id: 'bob0000001' }, c)).status).toBe(200);
    expect((await call('members.app', { id: 'bob0000001' }, c)).json.login).toMatchObject({ email: 'bob0000001@mail.com', active: true });
    // sending again keeps the same login
    expect((await call('members.appInvite', { id: 'bob0000001' }, c)).status).toBe(200);
    expect([...store.dump().keys()].filter(k => k.startsWith('memberLogins/')).length).toBe(1);
  });

  it('a member sees only their own data, never staff notes or the card secret', async () => {
    const c = await owner();
    const mc = await invited(c);
    const h = (await me('portal.home', {}, mc)).json;
    expect(h.member).toMatchObject({ id: 'alice00001', name: 'Member alice00001', key: 'ok', planName: 'Monthly' });
    const text = JSON.stringify(h);
    expect(text).not.toContain('secret-hash');
    expect(text).not.toContain('staff only note');
    expect(text).not.toContain('knee');
    expect(text).not.toContain('bob0000001');
  });

  it('member and staff logins never cross', async () => {
    const c = await owner();
    const mc = await invited(c);
    // the member cookie is no staff session
    expect((await call('members.list', {}, mc)).status).toBe(401);
    // the staff cookie is no member session
    expect((await me('portal.home', {}, c)).status).toBe(401);
    // a staff account cannot sign in to the member app, nor a member to the admin
    expect((await me('portal.login', { email: 'owner@gym.com', password: 'longpassword1' })).status).toBe(401);
    expect((await call('auth.login', { email: 'alice00001@mail.com', password: 'memberpass1' })).status).toBe(401);
    // a forged cookie is refused
    expect((await me('portal.home', {}, mc.slice(0, -3) + 'abc')).status).toBe(401);
  });

  it('the live code lets the member in at the gate', async () => {
    const c = await owner();
    const mc = await invited(c);
    const code = (await me('portal.code', {}, mc)).json.code as string;
    expect(code).toMatch(/^r1\.alice00001\.\d+\.[a-f0-9]{20}$/);
    expect((await call('checkin.scan', { text: code }, c)).json.result).toMatchObject({ color: 'green', memberId: 'alice00001' });
  });

  it('"I paid" waits for a check, then approving moves the fee date like a desk payment', async () => {
    const c = await owner();
    const mc = await invited(c);
    const bad = (await me('portal.pay', { kind: 'renew', planId: 'm1', amount: 3000, method: 'cash', reference: 'TID123' }, mc)).json;
    expect(bad.field).toBe('method');
    const p = (await me('portal.pay', { kind: 'renew', planId: 'm3', amount: 8000, method: 'jazzcash', reference: 'TID123', note: 'from my phone' }, mc)).json.payment;
    expect(p).toMatchObject({ status: 'pending_verification', amount: 8000, plan: '3 months' });
    expect((await me('portal.pay', { kind: 'renew', planId: 'm1', amount: 3000, method: 'jazzcash', reference: 'tid123' }, mc)).json.field).toBe('reference');
    // nothing counts yet
    expect(doc<Member>('members/alice00001').dueDate).toBe(addDays(today(), 10));
    expect((await call('pay.pending', {}, c)).json.payments.map((x: Payment) => x.id)).toEqual([p.id]);
    expect((await call('pay.approve', { paymentId: p.id }, c)).status).toBe(200);
    const after = doc<Member>('members/alice00001');
    expect(after.planId).toBe('m3');
    expect(after.dueDate > addDays(today(), 80)).toBe(true);
    expect((await me('portal.home', {}, mc)).json.payments[0]).toMatchObject({ id: p.id, status: 'completed' });
  });

  it('dues can not be overpaid; at most 3 waiting; a waiting payment can be taken back', async () => {
    const c = await owner();
    const mc = await invited(c, 'bob0000001');
    expect((await me('portal.pay', { kind: 'dues', amount: 1500, method: 'easypaisa', reference: 'A1A1' }, mc)).json.code).toBe('pay.tooMuch');
    const first = (await me('portal.pay', { kind: 'dues', amount: 1000, method: 'easypaisa', reference: 'A1A1' }, mc)).json.payment;
    await me('portal.pay', { kind: 'renew', amount: 3000, method: 'easypaisa', reference: 'B2B2' }, mc);
    await me('portal.pay', { kind: 'renew', amount: 3000, method: 'easypaisa', reference: 'C3C3' }, mc);
    expect((await me('portal.pay', { kind: 'renew', amount: 3000, method: 'easypaisa', reference: 'D4D4' }, mc)).json.code).toBe('portal.tooManyPending');
    expect((await me('portal.cancelPay', { paymentId: first.id }, mc)).status).toBe(200);
    expect(doc<Payment>(`payments/${first.id}`).status).toBe('rejected');
    expect((await me('portal.cancelPay', { paymentId: first.id }, mc)).status).toBe(404);
  });

  it('switching the app off signs the member out at once', async () => {
    const c = await owner();
    const mc = await invited(c);
    expect((await me('portal.home', {}, mc)).status).toBe(200);
    expect((await call('members.appOff', { id: 'alice00001' }, c)).status).toBe(200);
    expect((await me('portal.home', {}, mc)).status).toBe(401);
    expect((await me('portal.login', { email: 'alice00001@mail.com', password: 'memberpass1' })).json.code).toBe('portal.off');
  });

  it('wrong passwords lock the email after 5 tries', async () => {
    const c = await owner();
    await invited(c);
    for (let i = 0; i < 5; i++) expect((await me('portal.login', { email: 'alice00001@mail.com', password: 'nope' })).status).toBe(401);
    expect((await me('portal.login', { email: 'alice00001@mail.com', password: 'memberpass1' })).status).toBe(429);
  });
});
