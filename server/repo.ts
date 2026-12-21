/** Reading and writing gym data. Paths: settings/gym, branches/{id}, users/{uid}, auditLogs/{id}, limits/{key}. */
import { createHash, randomBytes } from 'node:crypto';
import { type AuditEntry, type Branch, defaultSettings, type GymSettings, type RegionKey, type StaffUser, type StaffView } from '../packages/shared/src/index.js';
import type { DocStore, Write } from './store.js';

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const newId = (n = 16) => randomBytes(n).toString('base64url').replace(/[-_]/g, '').slice(0, n).toLowerCase();

/* ---------- settings ---------- */

/** Old (classic app) settings doc, used once to fill the new one. */
interface ClassicSettings { name?: string; city?: string; phone?: string; country?: string; soonDays?: number; graceDays?: number; gayabDays?: number }

export async function getSettings(store: DocStore): Promise<GymSettings> {
  const d = await store.get<Partial<GymSettings>>('settings/gym');
  if (d) return { ...defaultSettings(d.data.region ?? 'pk'), ...d.data };
  // Not saved yet: start from the classic app's settings so the owner sees their gym name etc.
  const old = (await store.get<ClassicSettings>('config/main'))?.data ?? {};
  const region: RegionKey = old.country === 'in' ? 'in' : 'pk';
  const s = defaultSettings(region);
  return {
    ...s,
    name: old.name || s.name, city: old.city ?? '', phone: old.phone ?? '', whatsapp: old.phone ?? '',
    soonDays: old.soonDays ?? s.soonDays, graceDays: old.graceDays ?? s.graceDays, gayabDays: old.gayabDays ?? s.gayabDays
  };
}

/* ---------- branches ---------- */

export const MAIN_BRANCH = 'main';

export async function listBranches(store: DocStore): Promise<Branch[]> {
  return (await store.query<Branch>('branches')).map(d => d.data).sort((a, b) => (a.id === MAIN_BRANCH ? -1 : b.id === MAIN_BRANCH ? 1 : a.createdAt - b.createdAt));
}

export const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'branch';

/* ---------- staff ---------- */

export const getUser = async (store: DocStore, uid: string) => (/^[A-Za-z0-9]{6,128}$/.test(uid) ? (await store.get<StaffUser>(`users/${uid}`))?.data ?? null : null);
export const staffView = ({ sv: _sv, ...v }: StaffUser): StaffView => v;
export const activeOwners = async (store: DocStore) => (await store.query<StaffUser>('users', { where: [['role', '==', 'owner']] })).map(d => d.data).filter(u => u.active);

/* ---------- audit log ---------- */

export interface Actor { uid: string; name: string; role: StaffUser['role'] | 'system' }

/** Fields that changed between two objects: { field: [before, after] } */
export function diff<T extends object>(before: T | null, after: T, fields: (keyof T)[]): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {};
  for (const f of fields) {
    const a = before ? before[f] : undefined, b = after[f];
    if (JSON.stringify(a) !== JSON.stringify(b)) out[String(f)] = [a ?? null, b ?? null];
  }
  return out;
}

type AuditInput = Omit<AuditEntry, 'id' | 'at' | 'uid' | 'name' | 'role'> & { at?: number };
/** The audit line as a write, to save it in the same commit as the change itself. */
export function auditWrite(actor: Actor, e: AuditInput): Write {
  const at = e.at ?? Date.now();
  const id = `${at}_${newId(6)}`;
  const entry: AuditEntry = { id, at, uid: actor.uid, name: actor.name, role: actor.role, action: e.action, targetType: e.targetType, targetId: e.targetId, branchId: e.branchId, summary: e.summary.slice(0, 300) };
  if (e.changes && Object.keys(e.changes).length) entry.changes = e.changes;
  return { set: `auditLogs/${id}`, data: entry };
}
export const audit = (store: DocStore, actor: Actor, e: AuditInput) => store.commit([auditWrite(actor, e)]);

/* ---------- money changed ---------- */

/** Saved with every payment change; the dashboard rebuilds its numbers when the mark differs (all servers see it). */
export const moneyMark = (): Write => ({ set: 'stats/money', data: { mark: newId(16) } });
export const getMoneyMark = async (store: DocStore) => (await store.get<{ mark: string }>('stats/money'))?.data.mark ?? '';

/* ---------- rate limits ---------- */

interface Limit { windowStart: number; count: number; blockedUntil: number }

/** Minutes left when this key is locked, else 0. */
export async function lockedFor(store: DocStore, key: string, now = Date.now()): Promise<number> {
  const l = (await store.get<Limit>(`limits/${sha(key).slice(0, 40)}`))?.data;
  return l && l.blockedUntil > now ? Math.ceil((l.blockedUntil - now) / 60000) : 0;
}
/** Count one failure; `max` failures inside 15 minutes lock the key for 15 minutes. */
export async function countFailure(store: DocStore, key: string, max: number, now = Date.now()) {
  await store.mutate<Limit>(`limits/${sha(key).slice(0, 40)}`, l => {
    const inWin = !!l && now - l.windowStart < 900_000;
    let count = (inWin && l ? l.count : 0) + 1, blockedUntil = 0;
    if (count >= max) { blockedUntil = now + 900_000; count = 0; }
    return { data: { windowStart: inWin && l ? l.windowStart : now, count, blockedUntil } };
  });
}
export const clearFailures = (store: DocStore, key: string) => store.del(`limits/${sha(key).slice(0, 40)}`);
