import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, dayIn, DEFAULT_GYM_PACKAGES, FREE_LICENCE, type GymLicence, type Member } from '../../packages/shared/src/index.js';
import { ownHost, readLicence, resetLicenceCache } from '../../api/_lib/licence.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { licenceOf, liveLicence } from '../licence.js';
import { memoryIdentity, memoryStore } from '../memory.js';

const today = () => dayIn('Asia/Karachi', Date.now());
let store: ReturnType<typeof memoryStore>, deps: Deps, handler: ReturnType<typeof createHandler>;
let licence: GymLicence | null;

const member = (id: string, over: Partial<Member> = {}): Member => ({
  id, name: `M ${id}`, phone: '0300 1234567', planId: 'm1', fee: 3000, joined: addDays(today(), -40), dueDate: addDays(today(), 10),
  note: '', left: false, visits: 0, recent: [], lastIn: 0, keyV: 1, keyHash: 'x', created: 1, ...over
});
const lic = (plan: 'starter' | 'professional' | 'premium', over: Partial<GymLicence> = {}): GymLicence =>
  ({ hold: '', plan, ...structuredClone(DEFAULT_GYM_PACKAGES[plan]), ...over });

beforeEach(() => {
  store = memoryStore({
    'config/main': { name: 'Iron Fit', country: 'pk' },
    'config/plans': { list: [{ id: 'm1', name: 'Monthly', months: 1, price: 3000 }] },
    'members/aaaaaaaaaa': member('aaaaaaaaaa'),
    'members/bbbbbbbbbb': member('bbbbbbbbbb'),
    'members/cccccccccc': member('cccccccccc', { left: true })
  });
  licence = null;
  deps = {
    store, identity: memoryIdentity(), sessionSecret: 'x'.repeat(40), qrSecret: 'q'.repeat(40), adminPin: '482917',
    serverEmail: 'server@gym.app', configured: true, licence: async () => licence
  };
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
const newMember = (c: string) => call('members.save', { name: 'Ali Khan', phone: '0300 7654321', planId: 'm1', fee: 0, joined: today(), dueDate: '', branchId: 'main' }, c);

describe('reading the HQ licence', () => {
  it('only a gym licence counts; status and plan are read', () => {
    expect(readLicence(null).hold).toBe('missing');
    expect(readLicence({ product: { stringValue: 'cafe' }, status: { stringValue: 'active' } }).hold).toBe('missing');
    expect(readLicence({ product: { stringValue: 'gym' }, status: { stringValue: 'active' }, plan: { stringValue: 'premium' } })).toEqual({ hold: '', plan: 'premium' });
    expect(readLicence({ product: { stringValue: 'gym' }, status: { stringValue: 'paused' }, plan: { stringValue: 'x' } })).toEqual({ hold: 'paused', plan: 'starter' });
  });
  it('package grid from HQ, with defaults for anything missing', () => {
    expect(licenceOf({ hold: '', plan: 'professional', grid: null })).toEqual(lic('professional'));
    const grid = { starter: { mapValue: { fields: { maxMembers: { integerValue: '80' }, features: { mapValue: { fields: { leads: { booleanValue: true } } } } } } } };
    const l = licenceOf({ hold: '', plan: 'starter', grid });
    expect(l.maxMembers).toBe(80);
    expect(l.features.leads).toBe(true);
    expect(l.features.website).toBe(false);
  });
});

describe('package locks', () => {
  it('no licence = everything works, as before', async () => {
    const c = await owner();
    expect((await call('leads.list', {}, c)).status).toBe(200);
    expect((await call('audit.list', {}, c)).status).toBe(200);
    expect((await call('auth.status', {}, c)).json.session.licence).toBeNull();
  });

  it('the session tells the admin the package', async () => {
    const c = await owner();
    licence = lic('starter');
    const s = (await call('auth.status', {}, c)).json.session;
    expect(s.licence.plan).toBe('starter');
    expect(s.licence.features.website).toBe(false);
  });

  it('Starter: Professional and Premium features are locked on the server', async () => {
    const c = await owner();
    licence = lic('starter');
    for (const a of ['leads.list', 'website.get', 'audit.list', 'pay.list', 'promos.save', 'requests.list', 'desk.pins']) {
      const r = await call(a, {}, c);
      expect([a, r.status, r.json.code]).toEqual([a, 403, 'licence.locked']);
    }
    // the basics keep working
    expect((await call('members.list', {}, c)).status).toBe(200);
    expect((await call('pay.duesList', {}, c)).status).toBe(200);
    expect((await call('dash.summary', {}, c)).status).toBe(200);
  });

  it('attendance report is locked, one member’s own visits are not', async () => {
    const c = await owner();
    licence = lic('starter');
    expect((await call('checkin.range', { from: today(), to: today() }, c)).json.code).toBe('licence.locked');
    expect((await call('checkin.range', { from: today(), to: today(), memberId: 'aaaaaaaaaa' }, c)).status).toBe(200);
    licence = lic('professional');
    expect((await call('checkin.range', { from: today(), to: today() }, c)).status).toBe(200);
  });

  it('Professional: no second branch, no manager role, no own colours', async () => {
    const c = await owner();
    licence = lic('professional');
    expect((await call('branches.save', { name: 'DHA', address: '', phone: '', capacity: 0, hours: '', active: true }, c)).json.code).toBe('licence.locked');
    expect((await call('staff.invite', { name: 'M', email: 'm@gym.com', phone: '', role: 'manager', branchIds: ['main'] }, c)).json.code).toBe('licence.locked');
    expect((await call('staff.invite', { name: 'R', email: 'r@gym.com', phone: '', role: 'receptionist', branchIds: ['main'] }, c)).status).toBe(200);
    licence = lic('premium');
    expect((await call('staff.invite', { name: 'M', email: 'm@gym.com', phone: '', role: 'manager', branchIds: ['main'] }, c)).status).toBe(200);
  });

  it('member limit counts members who have not left', async () => {
    const c = await owner();
    licence = lic('starter', { maxMembers: 3 }); // 2 active + 1 left already
    expect((await newMember(c)).status).toBe(200);
    const r = await newMember(c);
    expect([r.status, r.json.code, r.json.vars]).toEqual([403, 'licence.memberLimit', { max: 3 }]);
    licence = lic('premium');
    expect((await newMember(c)).status).toBe(200);
  });
});

describe('paused by Growza HQ', () => {
  it('stops the gym but keeps sign-in and the backup', async () => {
    const c = await owner();
    licence = { ...FREE_LICENCE, hold: 'paused' };
    expect((await call('members.list', {}, c)).json.code).toBe('licence.paused');
    expect((await call('members.list', {}, c)).status).toBe(402);
    expect((await call('checkin.scan', { text: 'x' }, c)).json.code).toBe('licence.paused');
    expect((await call('auth.status', {}, c)).json.session.licence.hold).toBe('paused');
    expect((await call('backup.info', {}, c)).status).toBe(200);
    licence = null;
    expect((await call('members.list', {}, c)).status).toBe(200);
  });
});

describe('finding the licence by the website address (no GROWZA_LICENCE_ID)', () => {
  const HQ = 'https://firestore.googleapis.com/v1/projects/growza-hq/databases/(default)/documents';
  const env = { ...process.env };
  let calls: string[] = [];
  const stub = (answers: Record<string, { status: number; body?: unknown } | 'down'>) => {
    calls = [];
    globalThis.fetch = (async (url: string) => {
      const path = String(url).replace(HQ, '').split('?')[0]!;
      calls.push(path);
      const a = answers[path];
      if (a === 'down' || !a) { if (a === 'down') throw new Error('network'); return new Response('{}', { status: 404 }); }
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
    }) as typeof fetch;
  };
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    resetLicenceCache();
    delete process.env.GROWZA_LICENCE_ID;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'www.IronGym.vercel.app';
  });
  afterEach(() => { globalThis.fetch = realFetch; process.env = { ...env }; resetLicenceCache(); });

  it('reads its own address, then the licence it points to', async () => {
    expect(ownHost()).toBe('irongym.vercel.app');
    stub({
      '/sites/irongym.vercel.app': { status: 200, body: { fields: { licence: { stringValue: 'iron-gym-k3x9q' } } } },
      '/licences/iron-gym-k3x9q': { status: 200, body: { fields: { product: { stringValue: 'gym' }, status: { stringValue: 'paused' }, plan: { stringValue: 'professional' } } } }
    });
    const l = await liveLicence();
    expect(calls.slice(0, 2)).toEqual(['/sites/irongym.vercel.app', '/licences/iron-gym-k3x9q']);
    expect([l?.hold, l?.plan]).toEqual(['paused', 'professional']);
  });

  it('address not linked in HQ = no check, the gym runs as before', async () => {
    stub({});
    expect(await liveLicence()).toBeNull();
  });

  it('HQ unreachable = the gym keeps running', async () => {
    stub({ '/sites/irongym.vercel.app': 'down' });
    const l = await liveLicence();
    expect(l?.hold).toBe('');
  });

  it('a licence ID in the Vercel settings still wins', async () => {
    process.env.GROWZA_LICENCE_ID = 'old-gym-abcde';
    stub({ '/licences/old-gym-abcde': { status: 200, body: { fields: { product: { stringValue: 'gym' }, status: { stringValue: 'active' }, plan: { stringValue: 'starter' } } } } });
    expect((await liveLicence())?.plan).toBe('starter');
    expect(calls).not.toContain('/sites/irongym.vercel.app');
  });
});
