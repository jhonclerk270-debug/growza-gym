/** Dates, money and phone numbers, always in the gym's own settings (never a hard-coded "Rs"). */
import type { GymSettings } from './types.js';

type Fmt = Pick<GymSettings, 'locale' | 'currency' | 'timeZone'>;

export const isValidTimeZone = (tz: string): boolean => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};
export const isValidCurrency = (c: string): boolean => {
  if (!/^[A-Z]{3}$/.test(c)) return false;
  try { new Intl.NumberFormat('en', { style: 'currency', currency: c }); return true; } catch { return false; }
};
export const isValidLocale = (l: string): boolean => {
  try { return Intl.getCanonicalLocales(l).length === 1; } catch { return false; }
};

/** 'YYYY-MM-DD' of the given moment in the gym's time zone. */
export function dayIn(timeZone: string, at: number = Date.now()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => p.find(x => x.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Minutes the time zone is ahead of UTC at that moment (Asia/Karachi → 300). */
export function zoneOffsetMinutes(timeZone: string, at: number): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const n = (t: string) => Number(p.find(x => x.type === t)?.value ?? 0);
  return Math.round((Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(at / 1000) * 1000) / 60000);
}
/** The moment (ms) a calendar day starts in the gym's time zone. */
export function dayStart(day: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${day}T00:00:00Z`);
  return utcMidnight - zoneOffsetMinutes(timeZone, utcMidnight - zoneOffsetMinutes(timeZone, utcMidnight) * 60000) * 60000;
}

export const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
export const addDays = (d: string, n: number): string => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** b − a in whole days */
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
/** Same day n months later; 31 Jan + 1 month = 28/29 Feb. */
export function addMonths(d: string, n: number): string {
  const [y, m, dd] = d.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
}

/** A calendar day ('YYYY-MM-DD') shown in the gym's locale. */
export const formatDay = (d: string, s: Pick<GymSettings, 'locale'>): string =>
  isDay(d) ? new Intl.DateTimeFormat(s.locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${d}T00:00:00Z`)) : '—';

/** A moment shown in the gym's locale and time zone. */
export const formatDateTime = (at: number, s: Pick<GymSettings, 'locale' | 'timeZone'>): string =>
  new Intl.DateTimeFormat(s.locale, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: s.timeZone }).format(at);

export const formatMoney = (amount: number, s: Fmt): string =>
  new Intl.NumberFormat(s.locale, { style: 'currency', currency: s.currency, maximumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);

export const formatNumber = (n: number, s: Pick<GymSettings, 'locale'>): string => new Intl.NumberFormat(s.locale).format(n);

/**
 * Phone typed by staff → E.164 ("+923001234567"), or '' when it cannot be a phone number.
 * "0300 1234567" with code 92 → +923001234567 · "+49 151 2345678" stays · "0049…" → +49…
 */
export function toE164(raw: string, phoneCode: string): string {
  const s = String(raw ?? '').trim();
  let digits = s.replace(/\D/g, '');
  if (!digits) return '';
  if (s.startsWith('+')) { /* already international */ }
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = phoneCode + digits.slice(1);
  else if (!digits.startsWith(phoneCode) || digits.length <= 10) digits = phoneCode + digits;
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : '';
}

/** WhatsApp click-to-chat link with a prefilled message. */
export const waLink = (e164: string, text: string): string => {
  const d = e164.replace(/\D/g, '');
  return d ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : '';
};

/** Fill {name}-style placeholders; unknown ones stay as they are. */
export const fillTemplate = (tpl: string, v: Record<string, string | number | undefined>): string =>
  tpl.replace(/\{(\w+)\}/g, (m, k: string) => (v[k] == null ? m : String(v[k])));
