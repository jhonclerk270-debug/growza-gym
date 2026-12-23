/** The contract of POST /api/app {action, ...input}. Browser and server both use these types. */
import type { z } from 'zod';
import type { Alert, Checkin, GateColor, Invoice, MemberView, Payment, Plan, Promo, StatusKey } from './members.js';
import type {
  branchSchema, cancelSchema, duesSchema, freezeSchema, loginSchema, memberSchema, planSchema, profileSchema, promoSchema, refundSchema,
  rejectSchema, saleSchema, deskAddSchema, settingsSchema, setupSchema, staffInviteSchema, staffUpdateSchema, upgradeSchema
} from './schemas.js';
import type { Lead, WebsiteContent } from './site.js';
import type { AppRow, MemberLogin, MemberRequest, requestRejectSchema } from './portal.js';
import type { leadSchema, leadUpdateSchema, websiteSchema } from './site.js';
import type { BackupCollection, BackupNote } from './backup.js';
import type { GymLicence } from './licence.js';
import type { AuditEntry, Branch, DeskScreen, GymSettings, PaymentMethod, StaffView } from './types.js';

/** A staff screen PIN as the owner sees it. */
export interface DeskPin { uid: string; pin: string; at: number }

/** One line of the members table (small, so the whole list loads in one go). */
export interface MemberRow {
  id: string; code: string; name: string; phone: string; email: string; planId: string; fee: number; joined: string; dueDate: string;
  status: StatusKey; days: number; dueAmount: number; trainerId: string; branchId: string; tags: string[]; lastIn: number;
  gayab: boolean; dob: string; visits: number; remindedAt: number;
}
/** WhatsApp texts (classic config/main.tpl) */
export interface Templates { remind: string; receipt: string; gayab: string; welcome: string }
export interface ImportRow { name: string; phone?: string; email?: string; planId?: string; fee?: number; joined?: string; dueDate?: string; note?: string }
/** What the gate screen shows after a scan or a desk check-in. */
export interface GateResult {
  memberId: string; name: string; code: string; key: StatusKey; color: GateColor; days: number; dueDate: string;
  dueAmount: number; again: boolean; plan: string; photo: string;
  /** The card was used again while its member is still inside: show the photo, send them to the desk. */
  shared?: boolean; sinceAt?: number;
}
/** The check-in screen PIN as the owner sees it in the admin. */
export interface GatePin { on: boolean; pin: string; at: number }
export interface DueRow { memberId: string; code: string; name: string; phone: string; kind: 'partial' | 'renewal'; amount: number; since: string; days: number; bucket: '0-7' | '8-30' | '30+'; status: StatusKey; remindedAt: number }
export interface UpgradeQuote { credit: number; price: number; charge: number; extraDays: number; from: string; to: string }
export interface Dashboard {
  today: string;
  money: null | {
    todayTotal: number; monthTotal: number; duesTotal: number; pendingCount: number;
    months: { month: string; total: number }[];
    byMethod: { method: PaymentMethod; total: number }[];
  };
  counts: { active: number; expired: number; frozen: number; grace: number; left: number; newThisMonth: number; checkinsToday: number; inside: number };
  joins: { month: string; joined: number; lost: number }[];
  /** [weekday 0=Mon..6][hour 0..23] check-ins over the last 4 weeks */
  heat: number[][];
  expiring: MemberRow[];
  dues: DueRow[];
  gayab: MemberRow[];
  birthdays: MemberRow[];
  alerts: Alert[];
}

/** Attendance for a date range (checkin.range). checkins: the latest 1500 rows of the range. */
export interface Attendance {
  from: string; to: string; today: string;
  totals: { visits: number; members: number; denied: number; inside: number };
  days: { day: string; visits: number; denied: number }[];
  members: { memberId: string; name: string; visits: number; lastAt: number }[];
  checkins: Checkin[];
}

/** Everything the admin needs after sign-in. */
export interface Session {
  user: StaffView; settings: GymSettings; branches: Branch[];
  /** Growza HQ package of this gym (null / missing = no limits). */
  licence?: GymLicence | null;
}

export interface ApiMap {
  'auth.status': [Record<string, never>, { configured: boolean; setupNeeded: boolean; session: Session | null }];
  'auth.setup': [z.input<typeof setupSchema>, { session: Session }];
  'auth.login': [z.input<typeof loginSchema>, { session: Session }];
  'auth.logout': [Record<string, never>, { ok: true }];
  'auth.forgot': [{ email: string }, { ok: true }];
  'me.update': [z.input<typeof profileSchema>, { user: StaffView }];
  'me.password': [Record<string, never>, { ok: true }];
  'settings.save': [z.input<typeof settingsSchema>, { settings: GymSettings }];
  'branches.list': [Record<string, never>, { branches: Branch[] }];
  'branches.save': [z.input<typeof branchSchema> & { id?: string }, { branch: Branch }];
  'branches.setActive': [{ id: string; active: boolean }, { branch: Branch }];
  'staff.list': [Record<string, never>, { staff: StaffView[] }];
  'staff.invite': [z.input<typeof staffInviteSchema>, { user: StaffView }];
  'staff.update': [z.input<typeof staffUpdateSchema> & { uid: string }, { user: StaffView }];
  'staff.resend': [{ uid: string }, { ok: true }];
  /* the owner's backup file, read page by page */
  'backup.info': [Record<string, never>, { last: BackupNote | null }];
  'backup.page': [{ collection: BackupCollection; after?: string; full?: boolean }, { docs: [string, Record<string, unknown>][]; next: string }];
  'backup.done': [{ docs: number; full: boolean }, { last: BackupNote }];
  'audit.list': [{ from?: string; to?: string; uid?: string; type?: string }, { entries: AuditEntry[] }];

  'staff.trainers': [Record<string, never>, { trainers: { uid: string; name: string; branchIds: string[] }[] }];
  'members.list': [Record<string, never>, { members: MemberRow[]; needCodes: number; templates: Templates }];
  'members.get': [{ id: string }, { member: MemberView; payments: Payment[]; invoices: Invoice[]; checkins: Checkin[]; photo: string; templates: Templates }];
  'members.save': [z.input<typeof memberSchema> & { id?: string }, { member: MemberView }];
  'members.delete': [{ id: string }, { ok: true }];
  'members.cancel': [z.input<typeof cancelSchema>, { member: MemberView }];
  'members.restore': [{ memberId: string }, { member: MemberView }];
  'members.freeze': [z.input<typeof freezeSchema>, { member: MemberView }];
  'members.unfreeze': [{ memberId: string }, { member: MemberView }];
  'members.card': [{ id: string }, { token: string }];
  'members.newCard': [{ id: string }, { token: string }];
  'members.app': [{ id: string }, { login: MemberLogin | null }];
  'members.appInvite': [{ id: string }, { login: MemberLogin }];
  'members.appOff': [{ id: string }, { ok: true }];
  'members.apps': [Record<string, never>, { rows: AppRow[] }];
  /* what members asked for in the member app (freeze, new details) */
  'requests.list': [Record<string, never>, { pending: MemberRequest[]; done: MemberRequest[] }];
  'requests.count': [Record<string, never>, { n: number }];
  'requests.approve': [{ id: string }, { ok: true }];
  'requests.reject': [z.input<typeof requestRejectSchema>, { ok: true }];
  'members.photo': [{ id: string; dataUrl: string }, { member: MemberView }];
  'members.import': [{ rows: ImportRow[]; branchId?: string }, { count: number }];
  'members.migrate': [Record<string, never>, { updated: number }];
  'members.reminded': [{ id: string; kind: keyof Templates }, { member: MemberView }];

  'plans.list': [Record<string, never>, { plans: Plan[] }];
  'plans.save': [z.input<typeof planSchema> & { id?: string }, { plan: Plan }];
  'promos.list': [Record<string, never>, { promos: Promo[] }];
  'promos.save': [z.input<typeof promoSchema>, { promo: Promo }];
  'promos.check': [{ code: string; planId: string }, { discount: number; valid: boolean }];

  'pay.sale': [z.input<typeof saleSchema>, { member: MemberView; payment: Payment; invoice: Invoice }];
  'pay.upgradeQuote': [{ memberId: string; planId: string }, { quote: UpgradeQuote }];
  'pay.upgrade': [z.input<typeof upgradeSchema>, { member: MemberView; payment: Payment; invoice: Invoice }];
  'pay.dues': [z.input<typeof duesSchema>, { member: MemberView; payment: Payment }];
  'pay.refund': [z.input<typeof refundSchema>, { member: MemberView; payment: Payment }];
  'pay.list': [{ from: string; to: string }, { payments: Payment[] }];
  'pay.duesList': [Record<string, never>, { rows: DueRow[] }];
  'pay.pending': [Record<string, never>, { payments: Payment[] }];
  'pay.approve': [{ paymentId: string }, { payment: Payment }];
  'pay.reject': [z.input<typeof rejectSchema>, { payment: Payment }];
  'receipt.get': [{ paymentId?: string; invoiceId?: string }, { payment: Payment | null; invoice: Invoice | null; member: { name: string; code: string; phone: string } }];

  'checkin.scan': [{ text: string; branchId?: string; kiosk?: boolean }, { result: GateResult }];
  'checkin.find': [{ q: string }, { list: { id: string; code: string; name: string; phone: string; color: GateColor; key: StatusKey; days: number }[] }];
  'checkin.enter': [{ id: string; branchId?: string }, { result: GateResult }];
  'checkin.day': [{ day?: string }, { day: string; checkins: Checkin[]; inside: number }];
  'checkin.checkout': [{ id: string }, { checkin: Checkin }];
  'checkin.range': [{ from?: string; to?: string; memberId?: string }, Attendance];
  'alerts.list': [Record<string, never>, { alerts: Alert[] }];
  'alerts.since': [{ since: number }, { alerts: Alert[]; now: number }];
  'alerts.seen': [{ ids?: string[]; all?: boolean }, { seen: string[] }];
  /* the check-in screen (/checkin): a tablet signed in with the 6-digit check-in PIN, nothing else */
  'gate.status': [Record<string, never>, { hasPin: boolean; signedIn: boolean; gym: string; settings: GymSettings | null }];
  'gate.login': [{ pin: string }, { ok: true }];
  'gate.logout': [Record<string, never>, { ok: true }];
  'gate.info': [Record<string, never>, GatePin];
  'gate.newPin': [Record<string, never>, GatePin];
  'gate.off': [Record<string, never>, GatePin];
  /* the public website + trial requests */
  'website.get': [Record<string, never>, { content: WebsiteContent }];
  'website.save': [z.input<typeof websiteSchema>, { content: WebsiteContent }];
  'website.image': [{ dataUrl: string }, { id: string }];
  'site.lead': [z.input<typeof leadSchema>, { ok: true }];
  'leads.list': [Record<string, never>, { leads: Lead[] }];
  'leads.update': [z.input<typeof leadUpdateSchema>, { lead: Lead }];
  'leads.delete': [{ id: string }, { ok: true }];
  'dash.summary': [{ branchId?: string; fresh?: boolean }, { dash: Dashboard }];
  /* the counter screen (/reception): each receptionist / cashier signs in with their own PIN */
  'desk.status': [{ screen: DeskScreen }, { configured: boolean; gym: string; session: Session | null }];
  'desk.login': [{ screen: DeskScreen; pin: string }, { session: Session }];
  'desk.logout': [Record<string, never>, { ok: true }];
  'desk.pins': [Record<string, never>, { pins: DeskPin[] }];
  'desk.add': [z.input<typeof deskAddSchema>, { user: StaffView; pin: DeskPin }];
  'desk.newPin': [{ uid: string }, { pin: DeskPin }];
  'desk.pinOff': [{ uid: string }, { ok: true }];
}
export type Action = keyof ApiMap;
export type ApiInput<A extends Action> = ApiMap[A][0];
export type ApiOutput<A extends Action> = ApiMap[A][1];

/** Error body. `code` is an i18n key (validation.*, auth.*, error.*), `field` names the bad form field. */
export interface ApiErrorBody { error: string; code: string; field?: string; vars?: Record<string, string | number> }

/** Header the admin sends on every call; the server refuses calls without it (blocks cross-site form posts). */
export const API_HEADER = 'X-Gym-App';
/** Header a staff screen sends with its name: the server then uses that screen's PIN session, never the admin login. */
export const DESK_HEADER = 'X-Gym-Desk';
