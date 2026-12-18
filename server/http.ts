/** Small request/response helpers (Node's own http types: works on Vercel and in the local dev server). */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiErrorBody, MessageKey } from '../packages/shared/src/index.js';

export type Req = IncomingMessage & { body?: unknown };
export type Res = ServerResponse;

/** An error the browser may see. `code` is an i18n key; `field` points at a form field. */
export class AppError extends Error {
  constructor(readonly status: number, readonly code: MessageKey, readonly field?: string, readonly vars?: Record<string, string | number>) { super(code); }
}

export function send(res: Res, status: number, body: unknown, cookies: string[] = []) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end(JSON.stringify(body));
}
export const sendError = (res: Res, e: AppError, cookies: string[] = []) =>
  send(res, e.status, { error: e.code, code: e.code, ...(e.field ? { field: e.field } : {}), ...(e.vars ? { vars: e.vars } : {}) } satisfies ApiErrorBody, cookies);

export async function readJson(req: Req): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body as Record<string, unknown>;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body) as Record<string, unknown>; } catch { return {}; } }
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > 512 * 1024) throw new AppError(413, 'validation.invalid');
    chunks.push(c);
  }
  try { const v: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); return v && typeof v === 'object' ? v as Record<string, unknown> : {}; } catch { return {}; }
}

export const header = (req: Req, name: string): string => {
  const v = req.headers[name.toLowerCase()];
  return String(Array.isArray(v) ? v[0] : v ?? '');
};
export const clientIp = (req: Req): string =>
  (header(req, 'x-real-ip') || header(req, 'x-forwarded-for') || req.socket?.remoteAddress || '').split(',')[0]?.trim().slice(0, 64) ?? '';

export function readCookie(req: Req, name: string): string {
  for (const part of header(req, 'cookie').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}
export const cookie = (name: string, value: string, maxAgeSec: number) =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`;
