/** The public website (/) and its trial requests (leads). Content is edited in Admin → Website. */
import { z } from 'zod';

/** website/main */
export interface WebsiteContent {
  /** Small line above the big heading, e.g. "Lahore's premium fitness club" */
  kicker: string;
  heroTitle: string;
  heroText: string;
  about: string;
  /** One line each: "Air conditioned", "Separate ladies timing"… */
  facilities: string[];
  testimonials: { name: string; text: string }[];
  /** Big numbers: { value: "1200+", label: "Members" } (up to 4) */
  stats: { value: string; label: string }[];
  /** What the gym offers: strength, cardio, ladies, PT… (up to 6, with a picture) */
  programs: { title: string; text: string; imageId: string }[];
  trainers: { name: string; title: string; bio: string; imageId: string }[];
  logoImageId: string;
  heroImageId: string;
  galleryIds: string[];
  /** A Google Maps share link (opened in a new tab; no embedded map, so no third-party scripts). */
  mapUrl: string;
  /** Search-engine description; empty = built from the hero text. */
  metaDescription: string;
  /** Show the free-trial form. */
  trialOn: boolean;
  /** Phase 3: the /privacy page. Empty = the standard text made from the gym's name. "# " starts a heading; a blank line starts a paragraph. */
  privacyText: string;
  updatedAt: number;
}

export const DEFAULT_WEBSITE: WebsiteContent = {
  kicker: '', heroTitle: '', heroText: '', about: '', facilities: [], testimonials: [], stats: [], programs: [], trainers: [],
  logoImageId: '', heroImageId: '', galleryIds: [], mapUrl: '', metaDescription: '', trialOn: true, privacyText: '', updatedAt: 0
};

/** siteImages/{id}: a JPEG data URL, kept small (≈ 30–350 KB) and served at /img/{id}.jpg */
export interface SiteImage { id: string; dataUrl: string; at: number }
export const SITE_IMAGE_MAX = 480_000;
export const isImageId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]{12}$/.test(v);

export const LEAD_STAGES = ['new', 'contacted', 'trial', 'joined', 'lost'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

/** leads/{id}: a free-trial / join request from the website (the full CRM comes later). */
export interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string;
  /** A plan name or free text */
  interest: string;
  message: string;
  source: 'website' | 'walkin' | 'other';
  stage: LeadStage;
  note: string;
  createdAt: number;
  updatedAt: number;
  updatedBy?: string;
}

const line = (max: number) => z.string().trim().max(max).default('');
const imageRef = z.string().regex(/^([a-z0-9]{12})?$/).default('');

export const websiteSchema = z.object({
  kicker: line(60),
  heroTitle: line(80),
  heroText: line(240),
  about: line(1500),
  facilities: z.array(z.string().trim().min(1).max(60)).max(16).default([]),
  testimonials: z.array(z.object({ name: z.string().trim().min(1, 'validation.required').max(40), text: z.string().trim().min(1, 'validation.required').max(300) })).max(12).default([]),
  stats: z.array(z.object({ value: z.string().trim().min(1, 'validation.required').max(12), label: z.string().trim().min(1, 'validation.required').max(30) })).max(4).default([]),
  programs: z.array(z.object({ title: z.string().trim().min(1, 'validation.required').max(40), text: line(200), imageId: imageRef })).max(6).default([]),
  trainers: z.array(z.object({ name: z.string().trim().min(1, 'validation.required').max(40), title: line(40), bio: line(300), imageId: imageRef })).max(12).default([]),
  logoImageId: imageRef,
  heroImageId: imageRef,
  galleryIds: z.array(z.string().regex(/^[a-z0-9]{12}$/)).max(24).default([]),
  mapUrl: z.union([z.literal(''), z.string().trim().url('validation.url').max(400).refine(u => u.startsWith('https://'), 'validation.url')]).default(''),
  metaDescription: line(160),
  trialOn: z.boolean().default(true),
  privacyText: z.string().trim().max(12000).default('')
});

/** The website's trial form. `website` is a honeypot (people never see it; bots fill it). */
export const leadSchema = z.object({
  name: z.string().trim().min(2, 'validation.required').max(60),
  phone: z.string().trim().min(7, 'validation.phone').max(30).regex(/^[\d+\-\s()]+$/, 'validation.phone'),
  email: z.union([z.literal(''), z.string().trim().toLowerCase().email('validation.email').max(120)]).default(''),
  interest: line(60),
  message: line(500),
  website: z.string().max(200).default(''),
  /** ms since the form was shown (too fast = a bot) */
  elapsed: z.coerce.number().default(0)
});

export const leadUpdateSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{12}$/),
  stage: z.enum(LEAD_STAGES),
  note: line(500)
});

/* ---------- sample content ---------- */
/** Files in site/sample/ (free stock gym photos and AI-generated faces, see CREDITS.txt). */
export const SAMPLE_PICTURES = ['hero', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 't1', 't2', 't3', 't4'] as const;
export type SamplePicture = (typeof SAMPLE_PICTURES)[number];

/**
 * What the website shows before the owner saves anything, and what Admin → Website → "Fill with sample content" fills in.
 * `id` turns a sample picture name into an image reference. Reviews are named "Sample review" on purpose: they are not real.
 */
export function sampleWebsite(gym: string, city: string, id: (name: SamplePicture) => string): WebsiteContent {
  return {
    kicker: `Premium fitness club${city ? ` · ${city}` : ''}`,
    heroTitle: 'Build your strongest self',
    heroText: `Modern machines, certified coaches and a plan made just for you. Strength, fat loss, ladies timing and personal training under one roof at ${gym}. Your first session is free.`,
    about: `${gym} is a clean, friendly gym for beginners and athletes alike. Our coaches build a simple plan for your goal and check on you every week.\n\nSeparate ladies timing, personal training and diet charts are all under one roof.`,
    facilities: ['Air conditioned', 'Separate ladies timing', 'Certified trainers', 'Free parking', 'Showers & lockers', 'Diet charts'],
    stats: [{ value: '1200+', label: 'Active members' }, { value: '15+', label: 'Expert coaches' }, { value: '6 AM', label: 'Doors open' }, { value: '98%', label: 'Stay after month one' }],
    programs: [
      { title: 'Strength & muscle', text: 'Free weights, machines and a coach to fix your form.', imageId: id('g9') },
      { title: 'Fat loss & cardio', text: 'Circuits, treadmills and a diet chart that fits your day.', imageId: id('g6') },
      { title: 'Personal training', text: 'One coach, one plan, faster results.', imageId: id('g1') },
      { title: 'Ladies fitness', text: 'Separate timing with female trainers.', imageId: id('g3') }
    ],
    trainers: [
      { name: 'Hamza Ali', title: 'Head strength coach', bio: '10 years of powerlifting. Loves teaching beginners the right form.', imageId: id('t1') },
      { name: 'Ayesha Khan', title: 'Ladies trainer', bio: 'Fat loss, toning and yoga for the ladies timing.', imageId: id('t2') },
      { name: 'Tariq Mehmood', title: 'Senior coach', bio: '20 years in the gym. Rehab, mobility and safe lifting.', imageId: id('t3') },
      { name: 'Bilal Ahmed', title: 'Nutrition coach', bio: 'Simple diet charts with food you already eat.', imageId: id('t4') }
    ],
    testimonials: [
      { name: 'Sample review', text: 'Write what a real member said here. Example: lost 12 kg in 4 months and the coaches really care.' },
      { name: 'Sample review', text: 'Write a second real review here. Example: the ladies timing is perfect and the gym is always clean.' },
      { name: 'Sample review', text: 'Write a third real review here. Example: friendly staff, modern machines and no waiting.' }
    ],
    logoImageId: '', heroImageId: id('hero'), galleryIds: (['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8'] as const).map(id),
    mapUrl: '', metaDescription: '', trialOn: true, privacyText: '', updatedAt: 0
  };
}

/* ---------- website tools ---------- */
export function bmi(heightCm: number, weightKg: number): number {
  if (!(heightCm >= 80 && heightCm <= 250 && weightKg >= 20 && weightKg <= 350)) return 0;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}
export type BmiBand = 'under' | 'normal' | 'over' | 'obese';
export const bmiBand = (b: number): BmiBand => (b < 18.5 ? 'under' : b < 25 ? 'normal' : b < 30 ? 'over' : 'obese');

export const ACTIVITY = { low: 1.2, light: 1.375, moderate: 1.55, high: 1.725, athlete: 1.9 } as const;
export type Activity = keyof typeof ACTIVITY;
/** Mifflin–St Jeor resting energy × activity: kcal a day to keep the current weight (0 = bad input). */
export function dailyCalories(o: { sex: 'male' | 'female'; age: number; heightCm: number; weightKg: number; activity: Activity }): number {
  if (!(o.age >= 14 && o.age <= 100) || !bmi(o.heightCm, o.weightKg)) return 0;
  const base = 10 * o.weightKg + 6.25 * o.heightCm - 5 * o.age + (o.sex === 'male' ? 5 : -161);
  return Math.round((base * ACTIVITY[o.activity]) / 10) * 10;
}

/** The privacy page text when the owner has not written one. Plain words, the same shape the owner edits. */
export function defaultPrivacy(gym: string, contact: string): string {
  return [
    `# What we collect`,
    `When you fill the free-trial form or join ${gym}, we keep your name, phone number, email (if you give it), the package you chose and your message. Members also have their fee dates, payments, check-in times and, if they agree, a photo for the entry card.`,
    `# Why we keep it`,
    `To call or WhatsApp you about your trial or membership, to let you in at the gate, to give receipts and to remind you when your fee is due. Nothing else.`,
    `# Who sees it`,
    `Only the owner and staff of ${gym}. We do not sell or share your details with advertisers. The website keeps no tracking or advertising cookies.`,
    `# How long we keep it`,
    `Trial requests are deleted when they are no longer needed. Member records are kept while you are a member and for a short time after, for accounts.`,
    `# Your choices`,
    `You can ask us to show, correct or delete your details at any time${contact ? ` (${contact})` : ''}.`
  ].join('\n\n');
}
