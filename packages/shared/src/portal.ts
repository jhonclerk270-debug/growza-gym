/**
 * Phase 3B — the member app at /me. Its own endpoint (POST /api/portal) and its own cookie (gym_member):
 * a member login can never call a staff action, and a staff login is never a member.
 */
import { z } from 'zod';
import type { PaymentKind, PaymentStatus, Plan, StatusKey } from './members.js';
import type { GymSettings, Language, Theme } from './types.js';

export const PORTAL_PATH = '/api/portal';

/** memberLogins/{uid}: the Firebase login of one member (made when the staff press "Invite to the member app"). */
export interface MemberLogin {
  uid: string; memberId: string; email: string;
  /** Raised to sign the member out everywhere (switched off, new invite). */
  sv: number;
  active: boolean;
  language?: Language; theme?: Theme;
  invitedAt: number; invitedBy: string; lastLoginAt: number;
}

/** What the member sees about themself (no staff notes, no health notes, no card secret). */
export interface PortalMember {
  id: string; name: string; code: string; phone: string; email: string;
  planId: string; planName: string; fee: number; joined: string; dueDate: string; dueAmount: number;
  key: StatusKey; days: number; freeze: { from: string; to: string } | null;
  visits: number; lastIn: number; recent: string[];
  address: string; emergencyName: string; emergencyPhone: string;
  /** Freeze days still allowed in this paid period */
  freezeLeft: number;
}
export interface PortalPayment {
  id: string; amount: number; method: string; plan: string; from: string; to: string; at: number; day: string;
  status: PaymentStatus; kind: PaymentKind; reference: string; rejectReason: string; invoiceNo: string;
}
export interface PortalHome { member: PortalMember; settings: GymSettings; plans: Plan[]; payments: PortalPayment[]; requests: PortalRequest[]; language: Language | ''; theme: Theme | '' }

/* ---------- Phase 3C: requests ---------- */
/** Details a member may ask to change. The email is their login, so that stays with the desk. */
export const REQUEST_FIELDS = ['name', 'phone', 'address', 'emergencyName', 'emergencyPhone'] as const;
export type RequestField = (typeof REQUEST_FIELDS)[number];
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
/** memberRequests/{id}: something a member asked for in the app. Changes nothing until staff approve it. */
export interface MemberRequest {
  id: string; memberId: string; name: string; code: string; branchId: string;
  kind: 'freeze' | 'profile'; status: RequestStatus; at: number; note: string;
  /** freeze: first day and number of days ('' and 0 for profile) */
  from: string; days: number;
  /** profile: only the fields that change, with what they were when asked ({} for freeze) */
  changes: Partial<Record<RequestField, string>>; before: Partial<Record<RequestField, string>>;
  /** Why it was not accepted (the member sees this) */
  reason: string; decidedAt: number; decidedByName: string;
}
export type PortalRequest = Pick<MemberRequest, 'id' | 'kind' | 'status' | 'at' | 'from' | 'days' | 'changes' | 'reason'>;
/** One line of "Who has the app". using = has signed in; invited = not yet; none = no login. */
export interface AppRow { id: string; code: string; name: string; email: string; state: 'using' | 'invited' | 'none'; invitedAt: number; lastLoginAt: number }

const phone = z.string().trim().max(30).regex(/^[\d+\-\s()]*$/, 'validation.phone').default('');
export const portalFreezeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.date'),
  days: z.coerce.number().int('validation.freezeDays').min(1, 'validation.freezeDays').max(365, 'validation.freezeDays'),
  note: z.string().trim().max(200).default('')
});
export const portalProfileSchema = z.object({
  name: z.string().trim().min(1, 'validation.required').max(60),
  phone: phone.refine(p => p !== '', 'validation.required'),
  address: z.string().trim().max(200).default(''),
  emergencyName: z.string().trim().max(60).default(''),
  emergencyPhone: phone
});
export const requestRejectSchema = z.object({ id: z.string().min(1).max(30), reason: z.string().trim().min(1, 'validation.required').max(300) });

export const portalPaySchema = z.object({
  /** renew = pay for a plan (the same or another one); dues = pay money still owed */
  kind: z.enum(['renew', 'dues']),
  planId: z.string().trim().max(40).default(''),
  amount: z.coerce.number().int('validation.invalid').min(1, 'validation.invalid').max(10_000_000, 'validation.invalid'),
  method: z.string().trim().min(1, 'validation.required').max(20),
  reference: z.string().trim().min(3, 'validation.required').max(80),
  note: z.string().trim().max(300).default('')
});

export interface PortalMap {
  'portal.status': [Record<string, never>, { configured: boolean; gym: string; language: Language; signedIn: boolean }];
  'portal.login': [{ email: string; password: string }, { ok: true }];
  'portal.logout': [Record<string, never>, { ok: true }];
  'portal.forgot': [{ email: string }, { ok: true }];
  'portal.home': [Record<string, never>, PortalHome];
  /** The live entry code; `next` = ms until it changes. */
  'portal.code': [Record<string, never>, { code: string; next: number }];
  'portal.pay': [z.input<typeof portalPaySchema>, { payment: PortalPayment }];
  'portal.cancelPay': [{ paymentId: string }, { ok: true }];
  'portal.askFreeze': [z.input<typeof portalFreezeSchema>, { request: PortalRequest }];
  'portal.askProfile': [z.input<typeof portalProfileSchema>, { request: PortalRequest }];
  'portal.cancelRequest': [{ id: string }, { ok: true }];
  'portal.prefs': [{ language?: Language; theme?: Theme }, { ok: true }];
  'portal.password': [Record<string, never>, { ok: true }];
}
export type PortalAction = keyof PortalMap;
export const PORTAL_ACTIONS = ['portal.status', 'portal.login', 'portal.logout', 'portal.forgot', 'portal.home', 'portal.code', 'portal.pay', 'portal.cancelPay', 'portal.askFreeze', 'portal.askProfile', 'portal.cancelRequest', 'portal.prefs', 'portal.password'] as const satisfies readonly PortalAction[];
