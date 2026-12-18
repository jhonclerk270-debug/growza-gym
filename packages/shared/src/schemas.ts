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
  soonDays: intIn(0, 15), graceDays: intIn(0, 30), gayabDays: intIn(3, 60), maxFreezeDays: intIn(0, 365),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'validation.color'),
  openingHours: text(300), waiverText: text(5000)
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
