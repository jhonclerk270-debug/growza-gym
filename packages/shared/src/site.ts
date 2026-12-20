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
  updatedAt: number;
}

export const DEFAULT_WEBSITE: WebsiteContent = {
  kicker: '', heroTitle: '', heroText: '', about: '', facilities: [], testimonials: [], stats: [], programs: [], trainers: [],
  logoImageId: '', heroImageId: '', galleryIds: [], mapUrl: '', metaDescription: '', trialOn: true, updatedAt: 0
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
  trialOn: z.boolean().default(true)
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
