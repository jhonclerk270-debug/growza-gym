/**
 * Growza HQ licence + package for this gym.
 *
 * Each gym deployment may set GROWZA_LICENCE_ID in its Vercel settings. HQ keeps
 * /licences/{id} = {status, plan, country, name, product: 'gym'} and the package grid
 * /config/packages-gym = {starter|professional|premium: {features, maxMembers}}.
 * No GROWZA_LICENCE_ID = no limits (the gym runs exactly as before).
 *
 * Keep the feature keys in sync with Growza HQ (src/lib/packages.ts, GYM_FEATURE_INFO).
 */
export const GYM_FEATURES = [
  'website', 'leads', 'memberApp', 'counter', 'attendance', 'promos', 'reports',
  'branches', 'staffRoles', 'auditLog', 'branding'
] as const;
export type GymFeature = (typeof GYM_FEATURES)[number];
export type GymPlan = 'starter' | 'professional' | 'premium';
export const GYM_PLANS: GymPlan[] = ['starter', 'professional', 'premium'];

export interface GymPackage { features: Record<GymFeature, boolean>; /** 0 = unlimited */ maxMembers: number }

/** What this gym may use. hold: '' = running, 'paused' = HQ paused the service, 'missing' = wrong / deleted licence. */
export interface GymLicence { hold: '' | 'paused' | 'missing'; plan: GymPlan; features: Record<GymFeature, boolean>; maxMembers: number }

const all = (on: boolean) => Object.fromEntries(GYM_FEATURES.map(k => [k, on])) as Record<GymFeature, boolean>;
const PRO: GymFeature[] = ['website', 'leads', 'memberApp', 'counter', 'attendance', 'promos', 'reports'];

/** Same as the gym landing page (growza-gyms.vercel.app → Packages). */
export const DEFAULT_GYM_PACKAGES: Record<GymPlan, GymPackage> = {
  starter: { features: all(false), maxMembers: 150 },
  professional: { features: { ...all(false), ...Object.fromEntries(PRO.map(k => [k, true])) } as Record<GymFeature, boolean>, maxMembers: 500 },
  premium: { features: all(true), maxMembers: 0 }
};

/** No licence set up: everything on, no member limit. */
export const FREE_LICENCE: GymLicence = { hold: '', plan: 'premium', features: all(true), maxMembers: 0 };

/** Is this feature in the package? (no licence = yes) */
export const hasFeature = (l: GymLicence | null | undefined, k: GymFeature): boolean => !l || l.features[k] !== false;

/** Growza's WhatsApp, for "Upgrade" buttons. */
export const GROWZA_WHATSAPP = '923059896429';
export const upgradeLink = (what: string) =>
  `https://wa.me/${GROWZA_WHATSAPP}?text=${encodeURIComponent(`Hi Growza, I would like to upgrade my gym package to get: ${what}.`)}`;
