/**
 * Members, plans, fees and the gate: the rules that decide money and entry.
 * Ported from the classic js/core.js so both apps agree on the same Firestore data:
 *   member.dueDate = the next fee date. Status around it (in the gym's own calendar):
 *     ok      more than soonDays left
 *     soon    0..soonDays days left (fee date today counts as soon)
 *     grace   fee date passed, still inside graceDays → may enter, pays at the desk
 *     expired after the grace days → stopped at the gate
 *     frozen  inside a freeze (new in phase 2) → stopped at the gate
 *     left    cancelled / left the gym → stopped at the gate
 */
import { addDays, addMonths, daysBetween, isDay } from './format.js';
import type { GymSettings, PaymentMethod } from './types.js';
import { PAYMENT_METHODS } from './types.js';

/* ---------- documents ---------- */

export interface FreezeEntry { from: string; to: string; days: number; reason: string; by: string; at: number }

/** members/{id}. The first block is the classic app's fields (kept as they are); the rest is new and optional. */
export interface Member {
  id: string;
  name: string;
  /** As typed (classic). New saves also fill phoneE164. */
  phone: string;
  planId: string;
  /** The member's usual fee */
  fee: number;
  joined: string;
  dueDate: string;
  note: string;
  left: boolean;
  visits: number;
  recent: string[];
  lastIn: number;
  keyV: number;
  keyHash?: string;
  remindedAt?: number;
  remindKind?: string;
  created: number;

  code?: string;
  branchId?: string;
  phoneE164?: string;
  email?: string;
  gender?: Gender;
  dob?: string;
  address?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  health?: string;
  goal?: string;
  source?: string;
  trainerId?: string;
  tags?: string[];
  /** Money still owed from partial payments */
  dueAmount?: number;
  /** Day the oldest unpaid amount started (for dues ageing) */
  dueSince?: string;
  /** Start of the period the last membership payment covered */
  periodFrom?: string;
  freeze?: { from: string; to: string } | null;
  freezeHistory?: FreezeEntry[];
  cancelledAt?: number;
  cancelReason?: string;
  waiverSigned?: boolean;
  consentWhatsapp?: boolean;
  hasPhoto?: boolean;
  updatedAt?: number;
}
export type MemberView = Omit<Member, 'keyHash'>;
export const GENDERS = ['', 'male', 'female', 'other'] as const;
export type Gender = (typeof GENDERS)[number];
export const SOURCES = ['walkin', 'instagram', 'facebook', 'referral', 'website', 'other'] as const;

export const PLAN_TYPES = ['regular', 'couple', 'student', 'offpeak', 'pt'] as const;
export type PlanType = (typeof PLAN_TYPES)[number];

/** plans/{id}. Exactly one of months / days is above 0. Mirrored to the classic config/plans list. */
export interface Plan {
  id: string;
  name: string;
  months: number;
  days: number;
  price: number;
  admissionFee: number;
  type: PlanType;
  hours: string;
  description: string;
  visibleOnWebsite: boolean;
  active: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
}

/** promos/{CODE} */
export interface Promo {
  code: string;
  kind: 'percent' | 'flat';
  value: number;
  active: boolean;
  /** Last day it works ('' = no end) */
  validTo: string;
  /** 0 = no limit */
  maxUses: number;
  uses: number;
  /** Empty = every plan */
  planIds: string[];
  createdAt: number;
  updatedAt: number;
}

export const PAYMENT_KINDS = ['membership', 'upgrade', 'dues', 'refund'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export const PAYMENT_STATUSES = ['completed', 'pending_verification', 'rejected'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** payments/{id}. Classic fields first (method was 'Cash', 'JazzCash'…; new payments use the lowercase ids). */
export interface Payment {
  id: string;
  memberId: string;
  name: string;
  amount: number;
  method: string;
  plan: string;
  months: number;
  from: string;
  to: string;
  at: number;
  day: string;
  month: string;
  first?: boolean;

  kind?: PaymentKind;
  status?: PaymentStatus;
  planId?: string;
  reference?: string;
  notes?: string;
  receivedBy?: string;
  receivedByName?: string;
  branchId?: string;
  invoiceId?: string;
  invoiceNo?: string;
  /** What was still owed after this payment */
  dueAfter?: number;
  /** Member-submitted payments (phase 3): screenshot path, reject reason, who checked it */
  proofPath?: string;
  rejectReason?: string;
  verifiedBy?: string;
  verifiedAt?: number;
  refundOf?: string;
}

export interface InvoiceItem { label: string; amount: number }
/** invoices/{id} */
export interface Invoice {
  id: string;
  number: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  branchId: string;
  day: string;
  at: number;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  discountLabel: string;
  taxPercent: number;
  taxLabel: string;
  taxInclusive: boolean;
  tax: number;
  total: number;
  paid: number;
  due: number;
  paymentIds: string[];
  by: string;
  byName: string;
}

export type CheckinMethod = 'qr' | 'desk' | 'owner' | 'manual' | 'kiosk';
/** checkins/{day}_{memberId}: one per member per day (classic). */
export interface Checkin {
  id: string;
  memberId: string;
  name: string;
  day: string;
  at: number;
  color: GateColor;
  key: StatusKey;
  how: CheckinMethod;
  allowed?: boolean;
  denyReason?: string;
  branchId?: string;
  by?: string;
  checkoutAt?: number;
}

/** alerts/{day}_{memberId}: an unpaid member scanned or was let in (classic, kept). */
export interface Alert {
  id: string; memberId: string; name: string; phone: string; day: string; at: number; firstAt: number; count: number;
  color: GateColor; key: StatusKey; text: string; fee: number; how: string; seen: boolean; seenAt?: number; paid: boolean; paidAt?: number;
  /** Phase 3: the card was scanned again while the member was still inside (someone else using it). */
  share?: boolean;
}

/* ---------- status ---------- */

export type StatusKey = 'ok' | 'soon' | 'grace' | 'expired' | 'frozen' | 'left';
export type GateColor = 'green' | 'yellow' | 'red';
export const STATUS_KEYS: StatusKey[] = ['ok', 'soon', 'grace', 'expired', 'frozen', 'left'];
type Rules = Pick<GymSettings, 'soonDays' | 'graceDays'>;

export const isFrozen = (m: Pick<Member, 'freeze'>, today: string) => !!m.freeze && isDay(m.freeze.from) && isDay(m.freeze.to) && today >= m.freeze.from && today < m.freeze.to;

/** { key, days }: days left (≥ 0) or days late (< 0); for frozen, days until the freeze ends. */
export function memberStatus(m: Pick<Member, 'left' | 'dueDate' | 'freeze'>, s: Rules, today: string): { key: StatusKey; days: number } {
  if (m.left) return { key: 'left', days: 0 };
  if (m.freeze && isFrozen(m, today)) return { key: 'frozen', days: daysBetween(today, m.freeze.to) };
  if (!isDay(m.dueDate)) return { key: 'expired', days: -999 };
  const d = daysBetween(today, m.dueDate);
  if (d > s.soonDays) return { key: 'ok', days: d };
  if (d >= 0) return { key: 'soon', days: d };
  return { key: -d <= s.graceDays ? 'grace' : 'expired', days: d };
}

/** Gate colour: green (enter), yellow (enter, pay at the desk), red (stop). */
export const gateColor = (k: StatusKey): GateColor => (k === 'ok' || k === 'soon' ? 'green' : k === 'grace' ? 'yellow' : 'red');

/** Days since the member last came (null = never). */
export const awayDays = (m: Pick<Member, 'lastIn'>, today: string, dayOf: (ms: number) => string): number | null => (m.lastIn ? daysBetween(dayOf(m.lastIn), today) : null);

/** Paid-up members who stopped coming ("gayab", at risk). */
export function isGayab(m: Pick<Member, 'left' | 'dueDate' | 'freeze' | 'lastIn' | 'joined'>, s: Rules & Pick<GymSettings, 'gayabDays'>, today: string, dayOf: (ms: number) => string): boolean {
  const k = memberStatus(m, s, today).key;
  if (k === 'left' || k === 'expired' || k === 'frozen') return false;
  const away = awayDays(m, today, dayOf);
  const since = away ?? (isDay(m.joined) ? daysBetween(m.joined, today) : 0);
  return since >= s.gayabDays;
}

/* ---------- plans & periods ---------- */

/** Last day + 1 of a plan bought from `from` (= the new fee date). */
export const planEnd = (from: string, p: Pick<Plan, 'months' | 'days'>): string => (p.days > 0 ? addDays(from, p.days) : addMonths(from, Math.max(1, p.months)));
export const planDays = (from: string, p: Pick<Plan, 'months' | 'days'>): number => daysBetween(from, planEnd(from, p));

/** Where a renewal starts: the old fee date (keeps the monthly date fixed) unless it is more than 31 days back. */
export const renewStart = (m: Pick<Member, 'dueDate'>, today: string): string => (isDay(m.dueDate) && daysBetween(m.dueDate, today) <= 31 ? m.dueDate : today);

/** Classic plans had only months; a day plan shows as about that many months there. */
export const classicMonths = (p: Pick<Plan, 'months' | 'days'>) => (p.days > 0 ? Math.max(1, Math.round(p.days / 30)) : Math.max(1, p.months));

/**
 * Value of the unused part of the current period, for upgrades and downgrades.
 * credit = what the member paid × days left ÷ days in the period.
 */
export function unusedCredit(paid: number, periodFrom: string, dueDate: string, today: string): number {
  if (!isDay(periodFrom) || !isDay(dueDate) || dueDate <= today) return 0;
  const total = daysBetween(periodFrom, dueDate);
  if (total <= 0) return 0;
  const left = Math.min(total, daysBetween(today, dueDate));
  return Math.max(0, Math.round((paid * left) / total));
}

/* ---------- money ---------- */

export interface Bill { subtotal: number; discount: number; tax: number; total: number }

/** Whole-number bill: subtotal − discount, then tax added (or, when prices include tax, the tax share shown). */
export function bill(subtotal: number, discount: number, s: Pick<GymSettings, 'taxPercent' | 'taxInclusive'>): Bill {
  const d = Math.min(Math.max(0, Math.round(discount)), Math.max(0, Math.round(subtotal)));
  const net = Math.max(0, Math.round(subtotal) - d);
  const rate = Math.max(0, s.taxPercent);
  if (!rate) return { subtotal: Math.round(subtotal), discount: d, tax: 0, total: net };
  if (s.taxInclusive) return { subtotal: Math.round(subtotal), discount: d, tax: Math.round((net * rate) / (100 + rate)), total: net };
  const tax = Math.round((net * rate) / 100);
  return { subtotal: Math.round(subtotal), discount: d, tax, total: net + tax };
}

/** Discount of a promo code on a price (0 when it does not apply). */
export function promoDiscount(p: Promo | null | undefined, price: number, planId: string, today: string): number {
  if (!p || !p.active) return 0;
  if (p.validTo && today > p.validTo) return 0;
  if (p.maxUses > 0 && p.uses >= p.maxUses) return 0;
  if (p.planIds.length && !p.planIds.includes(planId)) return 0;
  return Math.min(price, Math.round(p.kind === 'percent' ? (price * Math.min(100, p.value)) / 100 : p.value));
}

/** Classic payments said 'Cash', 'JazzCash', 'Bank'…; new ones use the ids. */
export const methodId = (m: string): PaymentMethod => {
  const x = String(m ?? '').toLowerCase().replace(/\s+/g, '');
  return (PAYMENT_METHODS as readonly string[]).includes(x) ? x as PaymentMethod : x === 'banktransfer' ? 'bank' : 'other';
};
export const paymentKind = (p: Pick<Payment, 'kind' | 'amount'>): PaymentKind => p.kind ?? (p.amount < 0 ? 'refund' : 'membership');
export const paymentStatus = (p: Pick<Payment, 'status'>): PaymentStatus => p.status ?? 'completed';
/** Money that really came in (pending and rejected submissions do not count). */
export const counts = (p: Pick<Payment, 'status'>) => paymentStatus(p) === 'completed';

/** Dues age in days → bucket for the dues list. */
export const duesBucket = (days: number): '0-7' | '8-30' | '30+' => (days <= 7 ? '0-7' : days <= 30 ? '8-30' : '30+');

/** "GYM-0001" */
export const memberCode = (prefix: string, n: number) => `${prefix}${String(n).padStart(4, '0')}`;

/** Member ids are the classic format: 10 lowercase letters/digits. */
export const isMemberId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]{6,20}$/.test(v);

/** Card text → token. A card QR holds .../m.html#k=TOKEN, the token itself, or a rotating code r1.… */
export function tokenFromText(text: string): string {
  const t = String(text ?? '').trim();
  const m = t.match(/[#?&]k=([A-Za-z0-9._-]{8,80})/) ?? t.match(/^([A-Za-z0-9._-]{8,80})$/);
  return m?.[1] ?? '';
}
/** Rotating codes change every ROTATE_SECONDS; the gate accepts the slot before and after too. */
export const ROTATE_SECONDS = 30;

/**
 * Future check-in devices (fingerprint, RFID card readers) plug in here: a device turns a scan
 * into a member id, then calls the same check-in as the QR scanner. Nothing implements it yet.
 */
export interface CheckinDevice {
  id: string;
  kind: 'biometric' | 'rfid' | 'other';
  /** Raw reading from the device → the member it belongs to, or null. */
  resolve(reading: string): Promise<string | null>;
}
