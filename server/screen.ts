/**
 * The check-in screen (/checkin): a separate page for the tablet at the entrance.
 * It signs in with the 6-digit check-in PIN the owner makes in the admin, not with a staff account,
 * and the server lets it call only the check-in actions (Def.gate). No money, sales, reports or settings.
 *
 * The PIN lives in secure/gate {pin, v, at}, the same doc the classic /gate page uses, so one PIN opens both.
 * Making a new PIN (or turning it off) raises v, which signs every tablet out.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Action, GatePin, StaffUser } from '../packages/shared/src/index.js';
import { actorOf, type Def } from './def.js';
import { AppError } from './http.js';
import { audit, clearFailures, countFailure, getSettings, listBranches, lockedFor } from './repo.js';
import type { DocStore } from './store.js';

export const GATE_COOKIE = 'gym_gate';
/** A tablet stays signed in for 90 days (like the classic gate), or until the owner makes a new PIN. */
export const GATE_MAX_MS = 90 * 864e5;
export const GATE_UID = 'gate-screen';

interface GateDoc { pin: string; v: number; at: number }
interface GateSession { v: number; start: number }

export const getGate = async (store: DocStore): Promise<GateDoc | null> => (await store.get<GateDoc>('secure/gate'))?.data ?? null;

const sign = (secret: string, p: string) => createHmac('sha256', secret).update(`gate:${p}`).digest('base64url');
export function encodeGate(secret: string, d: GateSession): string {
  const p = Buffer.from(JSON.stringify(d)).toString('base64url');
  return `${p}.${sign(secret, p)}`;
}
/** The PIN version the tablet signed in with, or null when missing, forged or too old. */
export function decodeGate(secret: string, token: string, now = Date.now()): number | null {
  const [p, s] = token.split('.');
  if (!p || !s || secret.length < 32) return null;
  const want = Buffer.from(sign(secret, p)), got = Buffer.from(s);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as GateSession;
    if (typeof d.v !== 'number' || typeof d.start !== 'number' || now - d.start > GATE_MAX_MS || d.start > now + 60_000) return null;
    return d.v;
  } catch { return null; }
}

/** Who the check-in screen acts as: no staff rights at all, every branch (check-ins are recorded with `by: gate-screen`). */
export async function gateUser(store: DocStore): Promise<StaffUser> {
  const branchIds = (await listBranches(store)).filter(b => b.active).map(b => b.id);
  return { uid: GATE_UID, email: '', name: 'Check-in screen', phone: '', role: 'receptionist', branchIds, active: true, sv: 0, createdAt: 0, updatedAt: 0 };
}

const view = (g: GateDoc | null): GatePin => ({ on: !!g?.pin, pin: g?.pin ?? '', at: g?.at ?? 0 });

export const SCREEN_OPS = {
  /** What the check-in page needs before and after sign-in. Settings only once signed in. */
  'gate.status': {
    public: true,
    async run(ctx) {
      const { store } = ctx.deps;
      if (!ctx.deps.configured) return { hasPin: false, signedIn: false, gym: '', settings: null };
      const [g, s] = await Promise.all([getGate(store), getSettings(store)]);
      return { hasPin: !!g?.pin, signedIn: ctx.gateDevice, gym: s.name, settings: ctx.gateDevice ? s : null };
    }
  },

  /** 6-digit PIN; 5 wrong tries from one network lock it for 15 minutes. */
  'gate.login': {
    public: true,
    async run(ctx, input) {
      const { store } = ctx.deps;
      const key = `gate|${ctx.ip}`;
      const wait = await lockedFor(store, key, ctx.now);
      if (wait) throw new AppError(429, 'auth.locked', undefined, { minutes: wait });
      const g = await getGate(store);
      if (!g?.pin) throw new AppError(409, 'gate.noPinYet');
      const pin = String(input.pin ?? '').replace(/\D/g, '');
      const a = Buffer.from(pin.padEnd(6, 'x')), b = Buffer.from(g.pin.padEnd(6, 'x'));
      if (pin.length !== 6 || a.length !== b.length || !timingSafeEqual(a, b)) {
        await countFailure(store, key, 5, ctx.now);
        throw new AppError(401, 'gate.wrongPin', 'pin');
      }
      await clearFailures(store, key);
      ctx.gateSignIn(g.v);
      return { ok: true as const };
    }
  },

  'gate.logout': { public: true, async run(ctx) { ctx.gateSignIn(null); return { ok: true as const }; } },

  /** Owner / manager: see the PIN to give to the desk. */
  'gate.info': { perm: 'settings.edit', async run(ctx) { return view(await getGate(ctx.deps.store)); } },

  /** A new random PIN. Every tablet with the old PIN is signed out (classic /gate too). */
  'gate.newPin': {
    perm: 'settings.edit',
    async run(ctx, _i, me) {
      const { store } = ctx.deps;
      let next: GateDoc | null = null;
      await store.mutate<GateDoc>('secure/gate', g => {
        let pin = '';
        do pin = String(randomInt(100000, 1000000)); while (pin === g?.pin);
        next = { pin, v: (g?.v ?? 0) + 1, at: ctx.now };
        return { data: next };
      });
      await audit(store, actorOf(me), { action: 'gate.pin', targetType: 'settings', targetId: 'gate', branchId: '', summary: 'New check-in screen PIN (old tablets signed out)' });
      return view(next);
    }
  },

  /** Turn the check-in screen off: no PIN, every tablet signed out. */
  'gate.off': {
    perm: 'settings.edit',
    async run(ctx, _i, me) {
      const { store } = ctx.deps;
      let next: GateDoc | null = null;
      await store.mutate<GateDoc>('secure/gate', g => { next = { pin: '', v: (g?.v ?? 0) + 1, at: ctx.now }; return { data: next }; });
      await audit(store, actorOf(me), { action: 'gate.off', targetType: 'settings', targetId: 'gate', branchId: '', summary: 'Check-in screen turned off' });
      return view(next);
    }
  }
} satisfies Partial<Record<Action, Def>>;
