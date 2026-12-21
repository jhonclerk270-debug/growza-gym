/** Phase 3C: requests from the member app (freeze, new details), staff answers, and who has the app. */
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, dayIn, type Member } from '../../packages/shared/src/index.js';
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

describe('member requests', () => {
  it('a freeze waits for staff; approving moves the fee date and stops the member at the gate', async () => {
    const c = await owner(), mc = await invited(c);
    const due = doc<Member>('members/alice00001').dueDate;
    const r = (await me('portal.askFreeze', { from: today(), days: 5, note: 'Travelling' }, mc)).json.request;
    expect(r).toMatchObject({ kind: 'freeze', status: 'pending', days: 5 });
    expect(doc<Member>('members/alice00001').dueDate).toBe(due); // nothing yet
    expect((await me('portal.askFreeze', { from: today(), days: 3 }, mc)).json.code).toBe('req.alreadyWaiting');
    expect((await call('requests.count', {}, c)).json.n).toBe(1);
    expect((await call('requests.approve', { id: r.id }, c)).status).toBe(200);
    expect(doc<Member>('members/alice00001')).toMatchObject({ dueDate: addDays(due, 5), freeze: { from: today(), to: addDays(today(), 5) } });
    // a second answer changes nothing
    expect((await call('requests.approve', { id: r.id }, c)).json.code).toBe('req.gone');
    expect(doc<Member>('members/alice00001').dueDate).toBe(addDays(due, 5));
    const h = (await me('portal.home', {}, mc)).json;
    expect(h.member.key).toBe('frozen');
    expect(h.requests[0]).toMatchObject({ id: r.id, status: 'approved' });
    expect((await call('requests.list', {}, c)).json).toMatchObject({ pending: [], done: [{ id: r.id, decidedByName: 'Owner' }] });
  });

  it('a freeze follows the desk rules, and a late approval starts today', async () => {
    const c = await owner(), mc = await invited(c);
    expect((await me('portal.askFreeze', { from: addDays(today(), -1), days: 5 }, mc)).json.field).toBe('from');
    expect((await me('portal.askFreeze', { from: '2026-99-99', days: 5 }, mc)).json.field).toBe('from');
    expect((await me('portal.askFreeze', { from: today(), days: 365 }, mc)).json.code).toBe('members.freezeLimit');
    const r = (await me('portal.askFreeze', { from: today(), days: 4 }, mc)).json.request;
    await store.set(`memberRequests/${r.id}`, { ...doc<object>(`memberRequests/${r.id}`), from: addDays(today(), -3) });
    expect((await call('requests.approve', { id: r.id }, c)).status).toBe(200);
    expect(doc<Member>('members/alice00001').freeze).toEqual({ from: today(), to: addDays(today(), 4) });
  });

  it('when the freeze is refused on approval, the request waits again', async () => {
    const c = await owner(), mc = await invited(c);
    const r = (await me('portal.askFreeze', { from: today(), days: 5 }, mc)).json.request;
    expect((await call('members.freeze', { memberId: 'alice00001', from: today(), days: 2, reason: '' }, c)).status).toBe(200);
    expect((await call('requests.approve', { id: r.id }, c)).json.code).toBe('members.alreadyFrozen');
    expect(doc<{ status: string }>(`memberRequests/${r.id}`).status).toBe('pending');
  });

  it('new details: only what changed, only allowed fields, applied after approval', async () => {
    const c = await owner(), mc = await invited(c);
    const same = { name: 'Member alice00001', phone: '0300 1234567', address: '', emergencyName: '', emergencyPhone: '' };
    expect((await me('portal.askProfile', same, mc)).json.code).toBe('req.noChange');
    expect((await me('portal.askProfile', { ...same, phone: '12' }, mc)).json.field).toBe('phone');
    const r = (await me('portal.askProfile', { ...same, phone: '0321 7654321', address: 'Street 5', fee: 1, dueDate: '2099-01-01', email: 'x@y.com' }, mc)).json.request;
    expect(r.changes).toEqual({ phone: '0321 7654321', address: 'Street 5' });
    const before = doc<Member>('members/alice00001');
    expect(before.phone).toBe('0300 1234567');
    expect((await call('requests.approve', { id: r.id }, c)).status).toBe(200);
    expect(doc<Member>('members/alice00001')).toMatchObject({ phone: '0321 7654321', phoneE164: '+923217654321', address: 'Street 5', fee: 3000, dueDate: before.dueDate, email: before.email });
  });

  it('not accepted needs a reason the member sees; a member can only take back their own waiting request', async () => {
    const c = await owner(), alice = await invited(c), bob = await invited(c, 'bob0000001');
    const r = (await me('portal.askFreeze', { from: today(), days: 5 }, alice)).json.request;
    expect((await me('portal.cancelRequest', { id: r.id }, bob)).status).toBe(404);
    expect((await me('portal.home', {}, bob)).json.requests).toEqual([]);
    expect((await call('requests.reject', { id: r.id, reason: '' }, c)).json.field).toBe('reason');
    expect((await call('requests.reject', { id: r.id, reason: 'Pay your fee first' }, c)).status).toBe(200);
    expect((await me('portal.home', {}, alice)).json.requests[0]).toMatchObject({ status: 'rejected', reason: 'Pay your fee first' });
    expect((await me('portal.cancelRequest', { id: r.id }, alice)).status).toBe(404);
    const again = (await me('portal.askFreeze', { from: today(), days: 5 }, alice)).json.request;
    expect((await me('portal.cancelRequest', { id: again.id }, alice)).status).toBe(200);
    expect((await call('requests.approve', { id: again.id }, c)).json.code).toBe('req.gone');
    // a member login can never answer requests
    expect((await call('requests.approve', { id: again.id }, alice)).status).toBe(401);
  });

  it('who has the app: none, invited, using; members who left are not listed', async () => {
    const c = await owner();
    await invited(c);
    await call('members.appInvite', { id: 'bob0000001' }, c);
    const state = async () => Object.fromEntries((await call('members.apps', {}, c)).json.rows.map((r: { id: string; state: string }) => [r.id, r.state]));
    expect(await state()).toEqual({ alice00001: 'using', bob0000001: 'invited', noemail001: 'none' });
    await call('members.appOff', { id: 'alice00001' }, c);
    await call('members.cancel', { memberId: 'bob0000001', reason: 'moved' }, c);
    expect(await state()).toEqual({ alice00001: 'none', noemail001: 'none' });
  });
});
