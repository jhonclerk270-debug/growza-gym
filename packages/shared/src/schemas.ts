/** Form rules shared by the browser (instant errors) and the server (the real check). */
import { z } from 'zod';
import { isValidCurrency, isValidLocale, isValidTimeZone } from './format.js';
import { LANGUAGES, PAYMENT_METHODS, STAFF_ROLES } from './types.js';

const text = (max: number) => z.string().trim().max(max).default('');
const email = z.string().trim().toLowerCase().email('validation.email').max(120);
export const passwordSchema = z.string().min(8, 'validation.passwordShort').max(128);
const intIn = (lo: number, hi: number) => z.coerce.number().int().min(lo).max(hi);

export const settingsSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(60),
  city: text(60), address: text(200), phone: text(30), whatsapp: text(30), email: z.union([z.literal(''), email]).default(''),
  instagram: text(100), facebook: text(100), website: text(200),
  region: z.enum(['pk', 'in', 'eu', 'other']),
  currency: z.string().trim().toUpperCase().refine(isValidCurrency, 'validation.currency'),
  locale: z.string().trim().refine(isValidLocale, 'validation.locale'),
  timeZone: z.string().trim().refine(isValidTimeZone, 'validation.timeZone'),
  phoneCode: z.string().trim().regex(/^\d{1,4}$/, 'validation.phoneCode'),
  language: z.enum(LANGUAGES),
  taxPercent: z.coerce.number().min(0).max(50),
  taxLabel: text(20),
  taxInclusive: z.boolean(),
  paymentMethods: z.array(z.enum(PAYMENT_METHODS)).min(1, 'validation.oneMethod').transform(l => [...new Set(l)]),
  invoicePrefix: z.string().trim().max(10).regex(/^[A-Za-z0-9-]*$/, 'validation.invoicePrefix'),
  memberPrefix: z.string().trim().max(10).regex(/^[A-Za-z0-9-]*$/, 'validation.invoicePrefix'),
  staticCards: z.boolean(),
  soonDays: intIn(0, 15), graceDays: intIn(0, 30), gayabDays: intIn(3, 60), maxFreezeDays: intIn(0, 365),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'validation.color'),
  openingHours: text(300), waiverText: text(5000),
  payInfo: text(600)
});
export type SettingsInput = z.input<typeof settingsSchema>;

export const branchSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(60),
  address: text(200), phone: text(30), hours: text(200),
  capacity: intIn(0, 10000).default(0)
});

export const staffInviteSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(60),
  email,
  phone: text(30),
  role: z.enum(STAFF_ROLES),
  branchIds: z.array(z.string().regex(/^[a-z0-9-]{1,30}$/)).min(1, 'validation.oneBranch').max(50)
});

/** A counter person who signs in only with a PIN on the reception screen (no email). */
export const deskAddSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(60),
  phone: text(30),
  branchIds: z.array(z.string().regex(/^[a-z0-9-]{1,30}$/)).min(1, 'validation.oneBranch').max(50)
});

export const staffUpdateSchema = staffInviteSchema.omit({ email: true }).extend({ active: z.boolean() });

export const loginSchema = z.object({ email, password: z.string().min(1, 'validation.required').max(128) });

export const setupSchema = z.object({
  pin: z.string().regex(/^\d{4,8}$/, 'validation.pin'),
  name: z.string().trim().min(1, 'validation.required').max(60),
  email,
  password: passwordSchema,
  gymName: z.string().trim().min(1, 'validation.required').max(60),
  region: z.enum(['pk', 'in', 'eu', 'other'])
});

export const profileSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(60),
  phone: text(30),
  language: z.enum(LANGUAGES),
  theme: z.enum(['dark', 'light'])
});

/** First error of a zod result as an i18n key (messages above are keys). */
export const firstError = (e: z.ZodError): { field: string; key: string } => {
  const i = e.issues[0];
  return { field: String(i?.path[0] ?? ''), key: i?.message?.startsWith('validation.') ? i.message : 'validation.invalid' };
};

/* ---------- phase 2: members, plans, fees ---------- */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date');
const optDay = z.union([z.literal(''), day]).default('');
const money = z.coerce.number({ invalid_type_error: 'validation.amount' }).int('validation.amount').min(0, 'validation.amount').max(100_000_000, 'validation.amount');
const id = z.string().regex(/^[a-z0-9]{6,20}$/, 'validation.invalid');

export const memberSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(60),
  phone: z.string().trim().max(30).regex(/^[\d+\-\s()]*$/, 'validation.phone').default(''),
  email: z.union([z.literal(''), email]).default(''),
  gender: z.enum(['', 'male', 'female', 'other']).default(''),
  dob: optDay,
  address: text(200),
  emergencyName: text(60),
  emergencyPhone: z.string().trim().max(30).regex(/^[\d+\-\s()]*$/, 'validation.phone').default(''),
  health: text(500),
  goal: text(100),
  source: z.enum(['', 'walkin', 'instagram', 'facebook', 'referral', 'website', 'other']).default(''),
  planId: z.string().min(1, 'validation.required').max(30),
  fee: money,
  joined: day,
  /** Next fee date. Empty on a new member = they pay now (or the fee date is the join day). */
  dueDate: optDay,
  trainerId: z.string().max(128).default(''),
  branchId: z.string().regex(/^[a-z0-9-]{1,30}$/, 'validation.oneBranch'),
  tags: z.array(z.string().trim().min(1).max(24)).max(10).default([]),
  note: text(200),
  waiverSigned: z.boolean().default(false),
  consentWhatsapp: z.boolean().default(true)
});
export type MemberInput = z.input<typeof memberSchema>;

export const planSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(40),
  unit: z.enum(['months', 'days']),
  length: z.coerce.number().int().min(1, 'validation.length').max(730, 'validation.length'),
  price: money,
  admissionFee: money.default(0),
  type: z.enum(['regular', 'couple', 'student', 'offpeak', 'pt']).default('regular'),
  hours: text(100),
  description: text(300),
  visibleOnWebsite: z.boolean().default(true),
  active: z.boolean().default(true)
}).refine(p => p.unit === 'days' || p.length <= 24, { message: 'validation.length', path: ['length'] });

export const promoSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/, 'validation.promoCode'),
  kind: z.enum(['percent', 'flat']),
  value: z.coerce.number().int().min(1, 'validation.amount').max(100_000_000, 'validation.amount'),
  validTo: optDay,
  maxUses: z.coerce.number().int().min(0).max(100_000).default(0),
  planIds: z.array(z.string().max(30)).max(50).default([]),
  active: z.boolean().default(true)
}).refine(p => p.kind === 'flat' || p.value <= 100, { message: 'validation.percent', path: ['value'] });

const method = z.enum(PAYMENT_METHODS, { errorMap: () => ({ message: 'validation.method' }) });
const payBits = {
  method,
  amount: money,
  reference: text(80),
  notes: text(300)
};

/** A membership payment (new member, renewal or plan change). */
export const saleSchema = z.object({
  memberId: id,
  planId: z.string().min(1, 'validation.required').max(30),
  /** continue = from the old fee date, today = start again today, date = a chosen day */
  start: z.enum(['continue', 'today', 'date']).default('continue'),
  startDay: optDay,
  admission: z.boolean().default(false),
  discount: money.default(0),
  promoCode: z.string().trim().toUpperCase().max(20).default(''),
  ...payBits
});
export const upgradeSchema = z.object({ memberId: id, planId: z.string().min(1, 'validation.required').max(30), discount: money.default(0), ...payBits });
export const duesSchema = z.object({ memberId: id, ...payBits }).refine(p => p.amount > 0, { message: 'validation.amount', path: ['amount'] });
export const refundSchema = z.object({ memberId: id, paymentId: z.string().max(30).default(''), method, amount: money, reason: z.string().trim().min(1, 'validation.required').max(300) })
  .refine(p => p.amount > 0, { message: 'validation.amount', path: ['amount'] });
export const freezeSchema = z.object({ memberId: id, from: day, days: z.coerce.number().int().min(1, 'validation.freezeDays').max(365, 'validation.freezeDays'), reason: text(200) });
export const cancelSchema = z.object({ memberId: id, reason: z.string().trim().min(1, 'validation.required').max(300) });
export const rejectSchema = z.object({ paymentId: z.string().min(1).max(30), reason: z.string().trim().min(1, 'validation.required').max(300) });
