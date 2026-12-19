import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AuditEntry, StaffUser } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { memoryIdentity, memoryStore } from '../memory.js';
import { decodeSession, encodeSession, IDLE_MS } from '../session.js';

const SECRET = 'x'.repeat(40);
let store: ReturnType<typeof memoryStore>, identity: ReturnType<typeof memoryIdentity>, deps: Deps;
let handler: ReturnType<typeof createHandler>;

beforeEach(() => {
  store = memoryStore({ 'config/main': { name: 'Iron Fit', city: 'Lahore', country: 'pk', graceDays: 5 } });
  identity = memoryIdentity();
  identity.users.set('server@gym.app', { uid: 'serveruid000', password: 'srv-pass' });
  deps = { store, identity, sessionSecret: SECRET, qrSecret: 'q'.repeat(40), adminPin: '482917', serverEmail: 'server@gym.app', configured: true };
  handler = createHandler(() => deps);
});

/** Calls the handler like Vercel would. Returns status, JSON and the cookie the browser keeps. */
async function call(action: string, body: object = {}, cookie = '', headers: Record<string, string> = { 'x-gym-app': '1' }) {
  const req = Object.assign(new PassThrough(), { method: 'POST', headers: { ...headers, cookie }, socket: { remoteAddress: '1.2.3.4' }, body: { action, ...body } });
  const out: { status: number; json: Record<string, unknown>; cookie: string } = { status: 0, json: {}, cookie };
  const res = {
    statusCode: 0, headers: {} as Record<string, unknown>,
    setHeader(k: string, v: unknown) { this.headers[k.toLowerCase()] = v; },
    end(s: string) {
      out.status = this.statusCode; out.json = JSON.parse(s);
      const set = this.headers['set-cookie'] as string[] | undefined;
      const c = set?.find(x => x.startsWith('gym_staff='));
      if (c) { const v = c.split(';')[0] ?? ''; out.cookie = v.endsWith('=') ? '' : v; }
    }
  };
  await handler(req as never, res as never);
  return out;
}
const setupOwner = () => call('auth.setup', { pin: '482917', name: 'Owner', email: 'owner@gym.com', password: 'longpassword1', gymName: 'Iron Fit Gym', region: 'pk' });
const audits = () => [...store.dump().entries()].filter(([p]) => p.startsWith('auditLogs/')).map(([, d]) => d as AuditEntry);

describe('setup and sign-in', () => {
  it('needs the custom header', async () => {
    expect((await call('auth.status', {}, '', {})).status).toBe(403);
  });
  it('first setup needs the owner PIN, then never runs again', async () => {
    expect((await call('auth.status')).json).toMatchObject({ configured: true, setupNeeded: true });
    const bad = await call('auth.setup', { pin: '000000', name: 'X', email: 'x@gym.com', password: 'longpassword1', gymName: 'G', region: 'pk' });
    expect(bad.json.code).toBe('error.wrongPin');
    const ok = await setupOwner();
    expect(ok.status).toBe(200);
    expect(ok.cookie).toMatch(/^gym_staff=/);
    const s = ok.json.session as { user: StaffUser; settings: { name: string; currency: string; graceDays: number }; branches: unknown[] };
    expect(s.user.role).toBe('owner');
    expect(s.settings).toMatchObject({ name: 'Iron Fit Gym', currency: 'PKR', graceDays: 5 }); // kept from the classic settings
    expect(s.branches).toHaveLength(1);
    expect((await setupOwner()).json.code).toBe('error.setupDone');
    expect(audits().map(a => a.action)).toContain('auth.setup');
  });
  it('locks the PIN after 5 wrong tries', async () => {
    for (let i = 0; i < 5; i++) await call('auth.setup', { pin: '111111', name: 'X', email: 'x@gym.com', password: 'longpassword1', gymName: 'G', region: 'pk' });
    expect((await setupOwner()).json.code).toBe('auth.locked');
  });
  it('signs in, refuses wrong passwords, the server account and locks after 5 misses', async () => {
    await setupOwner();
    expect((await call('auth.login', { email: 'server@gym.app', password: 'srv-pass' })).json.code).toBe('auth.wrong');
    const good = await call('auth.login', { email: 'OWNER@gym.com', password: 'longpassword1' });
    expect(good.status).toBe(200);
    for (let i = 0; i < 5; i++) await call('auth.login', { email: 'owner@gym.com', password: 'nope' });
    expect((await call('auth.login', { email: 'owner@gym.com', password: 'longpassword1' })).json.code).toBe('auth.locked');
  });
  it('forgot password always says ok and only emails real staff', async () => {
    await setupOwner();
    expect((await call('auth.forgot', { email: 'nobody@x.com' })).json).toEqual({ ok: true });
    expect((await call('auth.forgot', { email: 'owner@gym.com' })).json).toEqual({ ok: true });
    expect(identity.sent).toEqual(['owner@gym.com']);
  });
});

describe('sessions', () => {
  it('rejects forged, idle and old sessions', () => {
    const now = Date.now();
    const t = encodeSession(SECRET, { uid: 'u1', sv: 1, start: now, iat: now });
    expect(decodeSession(SECRET, t, now)?.uid).toBe('u1');
    expect(decodeSession('y'.repeat(40), t, now)).toBeNull();
    expect(decodeSession(SECRET, t.replace(/.$/, c => (c === 'A' ? 'B' : 'A')), now)).toBeNull();
    expect(decodeSession(SECRET, t, now + IDLE_MS + 1)).toBeNull();
  });
  it('protected actions need a session; logout clears it', async () => {
    const { cookie } = await setupOwner();
    expect((await call('staff.list')).status).toBe(401);
    expect((await call('staff.list', {}, cookie)).status).toBe(200);
    const out = await call('auth.logout', {}, cookie);
    expect(out.cookie).toBe('');
  });
});

describe('staff and roles', () => {
  async function ownerWithStaff() {
    const { cookie: owner } = await setupOwner();
    await call('branches.save', { name: 'DHA Branch' }, owner);
    const inv = async (email: string, role: string, branchIds: string[]) => (await call('staff.invite', { name: email.split('@')[0], email, role, branchIds }, owner)).json.user as StaffUser;
    const manager = await inv('manager@gym.com', 'manager', ['main']);
    const recep = await inv('desk@gym.com', 'receptionist', ['main']);
    const other = await inv('dha@gym.com', 'receptionist', ['dha-branch']);
    const login = async (email: string) => { identity.users.get(email)!.password = 'staffpass1'; return (await call('auth.login', { email, password: 'staffpass1' })).cookie; };
    return { owner, manager, recep, other, login };
  }

  it('invites send a password email and write the audit log', async () => {
    const { recep } = await ownerWithStaff();
    expect(recep.role).toBe('receptionist');
    expect(identity.sent).toContain('desk@gym.com');
    expect(audits().filter(a => a.action === 'staff.create')).toHaveLength(3);
  });

  it('a receptionist cannot change settings, see staff or the audit log', async () => {
    const { login } = await ownerWithStaff();
    const c = await login('desk@gym.com');
    expect((await call('settings.save', { name: 'Hacked' }, c)).status).toBe(403);
    expect((await call('staff.list', {}, c)).status).toBe(403);
    expect((await call('audit.list', {}, c)).status).toBe(403);
  });

  it('a manager adds receptionists in their branch only, never managers or owners', async () => {
    const { login, other } = await ownerWithStaff();
    const c = await login('manager@gym.com');
    expect((await call('staff.invite', { name: 'T', email: 't@gym.com', role: 'trainer', branchIds: ['main'] }, c)).status).toBe(200);
    expect((await call('staff.invite', { name: 'M', email: 'm2@gym.com', role: 'manager', branchIds: ['main'] }, c)).status).toBe(403);
    expect((await call('staff.invite', { name: 'T2', email: 't2@gym.com', role: 'trainer', branchIds: ['dha-branch'] }, c)).status).toBe(403);
    expect((await call('staff.update', { uid: other.uid, name: 'x', phone: '', role: 'trainer', branchIds: ['dha-branch'], active: true }, c)).json.code).toBe('staff.noRights');
    const list = (await call('staff.list', {}, c)).json.staff as StaffUser[];
    expect(list.map(u => u.email)).not.toContain('dha@gym.com');
  });

  it('switching an account off signs it out at once', async () => {
    const { owner, recep, login } = await ownerWithStaff();
    const c = await login('desk@gym.com');
    expect((await call('branches.list', {}, c)).status).toBe(200);
    await call('staff.update', { uid: recep.uid, name: recep.name, phone: '', role: 'receptionist', branchIds: ['main'], active: false }, owner);
    const after = await call('branches.list', {}, c);
    expect(after.json.code).toBe('auth.expired');
    expect((await call('auth.login', { email: 'desk@gym.com', password: 'staffpass1' })).json.code).toBe('auth.inactive');
  });

  it('keeps at least one owner', async () => {
    const { cookie } = await setupOwner();
    const me = ((await call('auth.status', {}, cookie)).json.session as { user: StaffUser }).user;
    const r = await call('staff.update', { uid: me.uid, name: me.name, phone: '', role: 'manager', branchIds: ['main'], active: true }, cookie);
    expect(r.json.code).toBe('staff.lastOwner');
  });
});

describe('settings, branches and the audit log', () => {
  it('validates settings and logs exactly what changed', async () => {
    const { cookie } = await setupOwner();
    const s = ((await call('auth.status', {}, cookie)).json.session as { settings: Record<string, unknown> }).settings;
    const bad = await call('settings.save', { ...s, currency: 'RUPEES' }, cookie);
    expect(bad.json).toMatchObject({ code: 'validation.currency', field: 'currency' });
    const ok = await call('settings.save', { ...s, currency: 'EUR', locale: 'de-DE', timeZone: 'Europe/Berlin', paymentMethods: ['cash', 'card'] }, cookie);
    expect(ok.status).toBe(200);
    const log = audits().find(a => a.action === 'settings.update');
    expect(Object.keys(log?.changes ?? {}).sort()).toEqual(['currency', 'locale', 'paymentMethods', 'timeZone']);
    const list = await call('audit.list', {}, cookie);
    expect((list.json.entries as AuditEntry[])[0]?.action).toBe('settings.update'); // newest first
  });
  it('cannot close the last branch', async () => {
    const { cookie } = await setupOwner();
    expect((await call('branches.setActive', { id: 'main', active: false }, cookie)).json.code).toBe('branches.lastOne');
  });
  it('says "not configured" when the server has no env', async () => {
    deps = { ...deps, configured: false };
    expect((await call('auth.status')).json).toMatchObject({ configured: false });
    expect((await call('auth.login', { email: 'a@b.com', password: 'x' })).status).toBe(503);
  });
});
