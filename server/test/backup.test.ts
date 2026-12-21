/** Backups: complete, owner only, no PINs, and they can really be put back. */
import { PassThrough } from 'node:stream';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, BACKUP_COLLECTIONS, BACKUP_FORMAT, BACKUP_SKIPPED, type BackupFile, checkBackup, dayIn, type Member } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { restoreBackup } from '../backup.js';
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

/** Reads all pages like the admin page does. */
async function backup(c: string, full = false): Promise<BackupFile> {
  const f: BackupFile = { format: BACKUP_FORMAT, version: 1, at: 1, gym: 'Iron Fit', full, counts: {}, data: {} };
  for (const coll of BACKUP_COLLECTIONS) {
    const docs: Record<string, Record<string, unknown>> = {};
    let after = '';
    do {
      const r = await call('backup.page', { collection: coll, after, full }, c);
      expect(r.status).toBe(200);
      for (const [id, d] of r.json.docs) docs[id] = d;
      after = r.json.next;
    } while (after);
    f.data[coll] = docs; f.counts[coll] = Object.keys(docs).length;
  }
  return JSON.parse(JSON.stringify(f)) as BackupFile;
}

describe('backup', () => {
  it('put into an empty database, it gives the same gym back (without PINs)', async () => {
    const c = await owner();
    await invited(c);
    await call('pay.sale', { memberId: 'alice00001', planId: 'm1', method: 'cash', amount: 3000 }, c);
    await call('checkin.enter', { id: 'alice00001' }, c);
    const pin = (await call('gate.newPin', {}, c)).json.pin as string;
    const desk = (await call('desk.add', { name: 'Ali', phone: '', branchIds: ['main'] }, c)).json.pin.pin as string;
    const f = await backup(c);
    expect(checkBackup(f)).toBe('');
    expect(Object.keys(f.data.secure ?? {})).toEqual(['setup']);
    expect(JSON.stringify(f)).not.toContain(`"${pin}"`);
    expect(JSON.stringify(f)).not.toContain(`"${desk}"`);

    const fresh = memoryStore();
    await restoreBackup(fresh, f, { write: false, overwrite: false });
    expect(fresh.dump().size).toBe(0); // compare only
    await restoreBackup(fresh, f, { write: true, overwrite: false });
    const kept = [...store.dump()].filter(([p]) => (BACKUP_COLLECTIONS as readonly string[]).includes(p.split('/')[0]!) && (!p.startsWith('secure/') || p === 'secure/setup'));
    expect(kept.length).toBeGreaterThan(10);
    expect(Object.fromEntries(fresh.dump())).toEqual(Object.fromEntries(kept));
    // the gym works on the restored data
    const h = createHandler(() => ({ ...deps, store: fresh }));
    const r = await hit(h, 'members.get', { id: 'alice00001' }, c, 'gym_staff');
    expect(r.json.payments).toHaveLength(1);
    expect(r.json.member.dueDate).toBe(doc<Member>('members/alice00001').dueDate);
  });

  it('adds only what is missing; newer data stays unless overwrite is asked for', async () => {
    const c = await owner(), f = await backup(c);
    await store.del('members/bob0000001');
    await store.set('members/alice00001', member('alice00001', { name: 'Newer name' }));
    await store.set('members/newmember1', member('newmember1'));
    const line = (await restoreBackup(store, f, { write: true, overwrite: false })).find(l => l.collection === 'members');
    expect(line).toMatchObject({ missing: 1, different: 1, written: 1 });
    expect(doc<Member>('members/bob0000001').dueAmount).toBe(1000);
    expect(doc<Member>('members/alice00001').name).toBe('Newer name');
    await restoreBackup(store, f, { write: true, overwrite: true });
    expect(doc<Member>('members/alice00001').name).toBe('Member alice00001');
    expect(doc<Member>('members/newmember1')).toBeTruthy(); // never deleted
  });

  it('reads more than one page, and only recent attendance unless all is asked for', async () => {
    const c = await owner();
    for (let i = 0; i < 301; i++) await store.set(`leads/l${String(i).padStart(4, '0')}`, { id: i });
    for (const d of [today(), addDays(today(), -89), addDays(today(), -91)]) await store.set(`checkins/${d}_alice00001`, { day: d });
    const f = await backup(c);
    expect(f.counts.leads).toBe(301);
    expect(f.counts.checkins).toBe(2);
    expect((await backup(c, true)).counts.checkins).toBe(3);
  });

  it('is for the owner only, and is noted', async () => {
    const c = await owner(), mc = await invited(c);
    expect((await call('backup.page', { collection: 'members' })).status).toBe(401);
    expect((await call('backup.page', { collection: 'members' }, mc)).status).toBe(401);
    expect((await call('backup.page', { collection: 'limits' }, c)).status).toBe(400);
    expect((await call('backup.info', {}, c)).json.last).toBeNull();
    expect((await call('backup.done', { docs: 12, full: false }, c)).json.last).toMatchObject({ docs: 12, by: 'Owner' });
    expect([...store.dump().values()].some(d => (d as { action?: string }).action === 'backup.download')).toBe(true);
    const u = [...store.dump()].find(([p]) => p.startsWith('users/'))!;
    await store.set(u[0], { ...u[1], role: 'manager', branchIds: ['main'] });
    expect((await call('backup.page', { collection: 'members' }, c)).status).toBe(403);
  });

  it('a damaged or cut file is refused', async () => {
    const f = await backup(await owner());
    expect(checkBackup(null)).not.toBe('');
    expect(checkBackup({ ...f, format: 'x' })).not.toBe('');
    delete f.data.members!.alice00001;
    expect(checkBackup(f)).toContain('members');
    await expect(restoreBackup(store, f, { write: true, overwrite: true })).rejects.toThrow('damaged');
  });

  it('every collection the server uses is either in the backup or skipped on purpose', () => {
    const known = new Set<string>([...BACKUP_COLLECTIONS, ...BACKUP_SKIPPED]), used = new Set<string>();
    const root = join(import.meta.dirname, '..');
    for (const file of readdirSync(root).filter(x => x.endsWith('.ts'))) {
      for (const m of readFileSync(join(root, file), 'utf8').matchAll(/(?:\.(?:get|set|create|del|mutate)(?:<[^(\n]*>)?\(\s*|\b(?:set|del): )['"`]([a-zA-Z]+)\/|\.query(?:<[^(\n]*>)?\(\s*'([a-zA-Z]+)'/g)) used.add((m[1] ?? m[2])!);
    }
    expect(used.size).toBeGreaterThan(15);
    expect([...used].filter(x => !known.has(x))).toEqual([]);
  });

  it('asks Firestore for the next page by document id', async () => {
    let q: { structuredQuery?: unknown } = {};
    vi.stubGlobal('fetch', async (url: string, init: { body?: string }) => {
      if (url.includes('signInWithPassword')) return new Response(JSON.stringify({ idToken: 't' }));
      q = JSON.parse(init.body ?? '{}'); return new Response('[{"readTime":"x"}]');
    });
    try { expect(await firestoreStore({ projectId: 'p', apiKey: 'k', email: 'e', password: 'w' }).page('members', 'abc', 5)).toEqual([]); } finally { vi.unstubAllGlobals(); }
    expect(q.structuredQuery).toEqual({ from: [{ collectionId: 'members' }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: 5, startAt: { before: false, values: [{ referenceValue: 'projects/p/databases/(default)/documents/members/abc' }] } });
  });
});
