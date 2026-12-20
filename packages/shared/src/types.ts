/** Data shapes shared by the admin site, the customer site and the server. Times are ms since 1970. */

export const STAFF_ROLES = ['owner', 'manager', 'receptionist', 'trainer'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/**
 * Staff screens: pages of their own, opened with a person's own 6-digit PIN, each serving one role.
 * Today there is one: /reception, the counter (receptionist + cashier: members, check-in, fees, leads).
 * The owner keeps the full admin at /app.
 */
export const DESK_SCREENS = ['reception'] as const;
export type DeskScreen = (typeof DESK_SCREENS)[number];
export const DESK_ROLE: Record<DeskScreen, StaffRole> = { reception: 'receptionist' };
export const deskOf = (role: StaffRole): DeskScreen | null => DESK_SCREENS.find(s => DESK_ROLE[s] === role) ?? null;
export type Role = StaffRole | 'member';

export const PAYMENT_METHODS = ['cash', 'jazzcash', 'easypaisa', 'bank', 'card', 'upi', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const LANGUAGES = ['en', 'ur', 'hi'] as const;
export type Language = (typeof LANGUAGES)[number];

export type Theme = 'dark' | 'light';

/** users/{uid} — a staff account (members get their own accounts in phase 3). */
export interface StaffUser {
  uid: string;
  email: string;
  name: string;
  phone: string;
  role: StaffRole;
  /** Branches this person works in. Owners see every branch whatever this says. */
  branchIds: string[];
  active: boolean;
  /** Session version: raising it signs this person out everywhere. */
  sv: number;
  language?: Language;
  theme?: Theme;
  createdAt: number;
  updatedAt: number;
  invitedBy?: string;
  lastLoginAt?: number;
}

/** What the browser may see about a staff account. */
export type StaffView = Omit<StaffUser, 'sv'>;

/** branches/{id} */
export interface Branch {
  id: string;
  name: string;
  address: string;
  phone: string;
  capacity: number;
  hours: string;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

/** settings/gym */
export interface GymSettings {
  name: string;
  city: string;
  address: string;
  phone: string;
  whatsapp: string;
  email: string;
  instagram: string;
  facebook: string;
  website: string;
  /** Regional preset the owner started from; every value below can still be changed. */
  region: RegionKey;
  /** ISO 4217, e.g. PKR, INR, EUR */
  currency: string;
  /** BCP 47, e.g. en-PK, en-IN, de-DE */
  locale: string;
  /** IANA, e.g. Asia/Karachi */
  timeZone: string;
  /** Default calling code for phone numbers typed without one, digits only (92, 91, 49…) */
  phoneCode: string;
  language: Language;
  taxPercent: number;
  taxLabel: string;
  taxInclusive: boolean;
  paymentMethods: PaymentMethod[];
  invoicePrefix: string;
  /** Member numbers look like GYM-0001 */
  memberPrefix: string;
  /** Accept printed (non-rotating) QR cards at the gate. Off = only the live code in the member portal works. */
  staticCards: boolean;
  soonDays: number;
  graceDays: number;
  gayabDays: number;
  maxFreezeDays: number;
  brandColor: string;
  openingHours: string;
  waiverText: string;
  /** Phase 3B: where members send money from their phone (JazzCash / Easypaisa number, bank IBAN…), shown in the member app. */
  payInfo: string;
  updatedAt: number;
}

export type RegionKey = 'pk' | 'in' | 'eu' | 'other';

/** auditLogs/{id} */
export interface AuditEntry {
  id: string;
  at: number;
  uid: string;
  name: string;
  role: StaffRole | 'system';
  action: string;
  targetType: string;
  targetId: string;
  branchId: string;
  summary: string;
  /** field → [before, after] for edits */
  changes?: Record<string, [unknown, unknown]>;
}
