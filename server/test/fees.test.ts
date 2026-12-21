/** A fee is saved completely or not at all, and shows on the dashboard at once. */
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, dayIn, type Member, type Payment } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { firestoreStore } from '../firestore.js';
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

const SALE = { memberId: 'alice00001', planId: 'm1', method: 'cash', amount: 3000 };
const all = (coll: string) => [...store.dump()].filter(([p]) => p.startsWith(`${coll}/`)).map(([, d]) => d as Payment);

/** Lets everything through except the first write that touches `path`. */
function breakOnce(path: string) {
  let armed = true;
  const hits = (paths: string[]) => { if (armed && paths.some(p => p.startsWith(path))) { armed = false; throw new Error('network down'); } };
  const { set, commit, mutate } = store;
  store.set = async (p, d) => { hits([p]); return set(p, d); };
  store.commit = async w => { hits(w.map(x => ('del' in x ? x.del : x.set))); return commit(w); };
  store.mutate = (async (p: string, fn: (c: unknown) => unknown) => mutate(p, async (c: unknown) => {
    const out = await fn(c) as { data: object | null; also?: ({ set: string } | { del: string })[] };
    if (out.data) hits([p, ...(out.also ?? []).map(x => ('del' in x ? x.del : x.set))]);
    return out as never;
  })) as never;
}

describe('fees', () => {
  for (const path of ['payments/', 'invoices/', 'counters/invoice', 'auditLogs/']) {
    it(`a failure at ${path} never leaves a member paid without a payment`, async () => {
      const c = await owner();
      const due = doc<Member>('members/alice00001').dueDate;
      breakOnce(path);
      const r = await call('pay.sale', SALE, c);
      expect(r.status).toBe(503);
      expect(doc<Member>('members/alice00001').dueDate).toBe(due);
      expect(all('payments')).toHaveLength(0);
      // trying again takes the fee exactly once
      expect((await call('pay.sale', SALE, c)).status).toBe(200);
      expect(all('payments')).toHaveLength(1);
      expect(all('invoices')).toHaveLength(1);
    });
  }

  it('the same for dues', async () => {
    const c = await owner();
    breakOnce('payments/');
    expect((await call('pay.dues', { memberId: 'bob0000001', method: 'cash', amount: 400 }, c)).status).toBe(503);
    expect(doc<Member>('members/bob0000001').dueAmount).toBe(1000);
    expect((await call('pay.dues', { memberId: 'bob0000001', method: 'cash', amount: 400 }, c)).status).toBe(200);
    expect(doc<Member>('members/bob0000001').dueAmount).toBe(600);
  });

  it('a saved fee is not reported as failed when only the alert clean-up fails', async () => {
    const c = await owner();
    await store.set('alerts/a1', { id: 'a1', memberId: 'alice00001', paid: false, seen: false, at: 1 });
    breakOnce('alerts/');
    expect((await call('pay.sale', SALE, c)).status).toBe(200);
    expect(all('payments')).toHaveLength(1);
  });

  it('the dashboard shows a new fee at once, also after the numbers were just read', async () => {
    const c = await owner();
    const money = async () => (await call('dash.summary', {}, c)).json.dash.money;
    expect((await money()).todayTotal).toBe(0);
    await call('pay.sale', SALE, c);
    expect((await money()).todayTotal).toBe(3000);
    await call('pay.dues', { memberId: 'bob0000001', method: 'cash', amount: 400 }, c);
    expect((await money()).todayTotal).toBe(3400);
    await call('pay.refund', { memberId: 'alice00001', method: 'cash', amount: 1000, reason: 'mistake' }, c);
    expect((await money()).todayTotal).toBe(2400);
    const mc = await invited(c);
    await me('portal.pay', { kind: 'renew', planId: 'm1', amount: 3000, method: 'jazzcash', reference: 'TID9' }, mc);
    expect((await money()).pendingCount).toBe(1);
  });

  it('a member payment sent last month and approved now is added to last month', async () => {
    const c = await owner(), mc = await invited(c);
    const p = (await me('portal.pay', { kind: 'renew', planId: 'm1', amount: 3000, method: 'jazzcash', reference: 'TID9' }, mc)).json.payment;
    const last = addDays(`${today().slice(0, 7)}-01`, -1), month = last.slice(0, 7);
    await store.set(`payments/${p.id}`, { ...doc<Payment>(`payments/${p.id}`), day: last, month });
    const total = async () => (await call('dash.summary', { fresh: true }, c)).json.dash.money.months.find((x: { month: string }) => x.month === month).total;
    expect(await total()).toBe(0);
    expect((await call('pay.approve', { paymentId: p.id }, c)).status).toBe(200);
    expect(await total()).toBe(3000);
  });
});

describe('Firestore', () => {
  it('sends the member and the payment in one commit, guarded by the member\'s version', async () => {
    const sent: { writes: Record<string, unknown>[] }[] = [];
    const reply = (b: object) => new Response(JSON.stringify(b), { status: 200 });
    vi.stubGlobal('fetch', async (url: string, init: { body?: string }) => {
      if (url.includes('signInWithPassword')) return reply({ idToken: 't', expiresIn: '3600' });
      if (url.endsWith(':commit')) { sent.push(JSON.parse(init.body ?? '')); return reply({}); }
      return reply({ name: 'x/members/m1', fields: { n: { integerValue: '1' } }, updateTime: 'V1' });
    });
    try {
      const fs = firestoreStore({ projectId: 'p', apiKey: 'k', email: 'e', password: 'w' });
      await fs.mutate<{ n: number }>('members/m1', c => ({ data: { n: (c?.n ?? 0) + 1 }, also: [{ set: 'payments/p1', data: { amount: 5 } }, { del: 'stats/m-2026-11' }] }));
    } finally { vi.unstubAllGlobals(); }
    expect(sent).toHaveLength(1);
    const root = 'projects/p/databases/(default)/documents';
    expect(sent[0]?.writes).toEqual([
      { update: { name: `${root}/members/m1`, fields: { n: { integerValue: '2' } } }, currentDocument: { updateTime: 'V1' } },
      { update: { name: `${root}/payments/p1`, fields: { amount: { integerValue: '5' } } } },
      { delete: `${root}/stats/m-2026-11` }
    ]);
  });
});
