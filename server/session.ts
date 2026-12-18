/**
 * Staff sessions: a signed cookie {uid, sv, start, iat}. HttpOnly, so page scripts can never read it.
 * - Idle timeout: 12 hours without a request ends the session.
 * - Hard limit: 7 days after sign-in, sign in again.
 * - sv must match users/{uid}.sv, so switching an account off or changing its role signs it out at once.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'gym_staff';
export const IDLE_MS = 12 * 3600_000;
export const MAX_MS = 7 * 864e5;
/** Re-issue the cookie (sliding idle timeout) when it is older than this. */
export const REFRESH_MS = 10 * 60_000;

export interface SessionData { uid: string; sv: number; start: number; iat: number }

const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(`staff:${payload}`).digest('base64url');

export function encodeSession(secret: string, d: SessionData): string {
  const p = Buffer.from(JSON.stringify(d)).toString('base64url');
  return `${p}.${sign(secret, p)}`;
}

/** The session, or null when missing, forged, idle too long or too old. */
export function decodeSession(secret: string, token: string, now = Date.now()): SessionData | null {
  const [p, s] = token.split('.');
  if (!p || !s || secret.length < 32) return null;
  const want = Buffer.from(sign(secret, p)), got = Buffer.from(s);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let d: SessionData;
  try { d = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as SessionData; } catch { return null; }
  if (typeof d.uid !== 'string' || typeof d.sv !== 'number' || typeof d.start !== 'number' || typeof d.iat !== 'number') return null;
  if (now - d.iat > IDLE_MS || now - d.start > MAX_MS || d.iat > now + 60_000) return null;
  return d;
}

export const cookieMaxAge = (d: SessionData, now = Date.now()) => Math.min(IDLE_MS, d.start + MAX_MS - now) / 1000;
