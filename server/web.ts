/**
 * Phase 3A actions: the public website's content (Admin → Website), its pictures and the free-trial requests (leads).
 * The website itself is rendered by server/site.ts; the trial form posts to `site.lead` here.
 */
import {
  type Action, type Lead, type SiteImage, type WebsiteContent,
  DEFAULT_WEBSITE, isImageId, leadSchema, leadUpdateSchema, SITE_IMAGE_MAX, websiteSchema
} from '../packages/shared/src/index.js';
import { type Def, actorOf, parse } from './def.js';
import { AppError } from './http.js';
import { audit, countFailure, lockedFor, MAIN_BRANCH, newId } from './repo.js';
import type { DocStore } from './store.js';

/** website/images: which pictures exist (so cleaning up never has to read the pictures themselves). */
interface ImageIndex { list: { id: string; at: number }[] }
const MAX_IMAGES = 80;
/** A picture uploaded but never saved into the website is removed after a day. */
const ORPHAN_MS = 864e5;

export async function getWebsite(store: DocStore): Promise<WebsiteContent> {
  const d = (await store.get<Partial<WebsiteContent>>('website/main'))?.data;
  return { ...DEFAULT_WEBSITE, ...(d ?? {}) };
}

export const imagesIn = (c: Pick<WebsiteContent, 'logoImageId' | 'heroImageId' | 'galleryIds' | 'trainers' | 'programs'>): Set<string> =>
  new Set([c.logoImageId, c.heroImageId, ...c.galleryIds, ...c.trainers.map(t => t.imageId), ...c.programs.map(p => p.imageId)].filter(isImageId));

/** Only real JPEG / PNG / WebP data URLs (the admin shrinks every picture to JPEG before upload). */
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export function checkImage(v: unknown): string {
  const s = typeof v === 'string' ? v : '';
  if (!s || s.length > SITE_IMAGE_MAX) throw new AppError(413, 'web.imageBig');
  if (!DATA_URL.test(s)) throw new AppError(400, 'validation.invalid');
  const bytes = Buffer.from(s.slice(s.indexOf(',') + 1), 'base64');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8, png = bytes[0] === 0x89 && bytes[1] === 0x50, webp = bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!jpeg && !png && !webp) throw new AppError(400, 'validation.invalid');
  return s;
}

// eslint-disable-next-line no-control-regex
const cleanLead = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

export const WEB_OPS = {
  'website.get': { perm: 'settings.view', async run(ctx) { return { content: await getWebsite(ctx.deps.store) }; } },

  'website.save': {
    perm: 'settings.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(websiteSchema, input);
      const index = (await store.get<ImageIndex>('website/images'))?.data?.list ?? [];
      const known = new Set(index.map(i => i.id));
      const used = imagesIn(f);
      for (const id of used) if (!known.has(id)) throw new AppError(400, 'validation.invalid', 'images');
      const before = await getWebsite(store);
      const next: WebsiteContent = { ...f, updatedAt: ctx.now };
      await store.set('website/main', next);

      // Pictures taken off the site go now; uploads never used go after a day.
      const was = imagesIn(before);
      const drop = index.filter(i => !used.has(i.id) && (was.has(i.id) || ctx.now - i.at > ORPHAN_MS)).map(i => i.id);
      if (drop.length) {
        const gone = new Set(drop);
        await store.mutate<ImageIndex>('website/images', cur => ({ data: { list: (cur?.list ?? []).filter(i => !gone.has(i.id)) } }));
        await store.commit(drop.map(id => ({ del: `siteImages/${id}` })));
      }
      await audit(store, actorOf(me), { action: 'website.save', targetType: 'website', targetId: 'main', branchId: MAIN_BRANCH, summary: 'Website content saved', at: ctx.now });
      return { content: next };
    }
  },

  'website.image': {
    perm: 'settings.edit',
    async run(ctx, input) {
      const { store } = ctx.deps;
      const dataUrl = checkImage(input.dataUrl);
      const id = newId(12);
      await store.mutate<ImageIndex>('website/images', cur => {
        const list = cur?.list ?? [];
        if (list.length >= MAX_IMAGES) throw new AppError(409, 'web.tooMany');
        return { data: { list: [...list, { id, at: ctx.now }] } };
      });
      await store.set(`siteImages/${id}`, { id, dataUrl, at: ctx.now } satisfies SiteImage);
      return { id };
    }
  },

  /** The website's free-trial form (no login). Bots: honeypot + "too fast"; people: 5 a network per 15 minutes. */
  'site.lead': {
    public: true,
    async run(ctx, input) {
      const { store } = ctx.deps;
      const f = parse(leadSchema, input);
      if (f.website) return { ok: true as const }; // a bot filled the hidden field: pretend it worked
      if (f.elapsed < 3000) throw new AppError(400, 'validation.tooFast');
      const site = await getWebsite(store);
      if (!site.trialOn) throw new AppError(403, 'error.forbidden');
      const key = `lead|${ctx.ip}`, all = 'lead|all';
      const wait = Math.max(await lockedFor(store, key, ctx.now), await lockedFor(store, all, ctx.now));
      if (wait) throw new AppError(429, 'auth.locked', undefined, { minutes: wait });
      await Promise.all([countFailure(store, key, 5, ctx.now), countFailure(store, all, 60, ctx.now)]);
      const lead: Lead = {
        id: newId(12), name: cleanLead(f.name), phone: cleanLead(f.phone), email: f.email, interest: cleanLead(f.interest), message: cleanLead(f.message),
        source: 'website', stage: 'new', note: '', createdAt: ctx.now, updatedAt: ctx.now
      };
      await store.set(`leads/${lead.id}`, lead);
      return { ok: true as const };
    }
  },

  'leads.list': {
    perm: 'leads.manage',
    async run(ctx) {
      const leads = (await ctx.deps.store.query<Lead>('leads')).map(d => d.data).sort((a, b) => b.createdAt - a.createdAt).slice(0, 500);
      return { leads };
    }
  },

  'leads.update': {
    perm: 'leads.manage',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(leadUpdateSchema, input);
      let next: Lead | null = null;
      await store.mutate<Lead>(`leads/${f.id}`, cur => {
        if (!cur) throw new AppError(404, 'error.notFound');
        next = { ...cur, stage: f.stage, note: f.note, updatedAt: ctx.now, updatedBy: me.uid };
        return { data: next };
      });
      const l = next as unknown as Lead;
      await audit(store, actorOf(me), { action: 'lead.update', targetType: 'lead', targetId: l.id, branchId: MAIN_BRANCH, summary: `${l.name}: ${l.stage}`, at: ctx.now });
      return { lead: l };
    }
  },

  'leads.delete': {
    perm: 'leads.manage',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const id = String(input.id ?? '');
      if (!/^[a-z0-9]{12}$/.test(id)) throw new AppError(404, 'error.notFound');
      const l = (await store.get<Lead>(`leads/${id}`))?.data;
      if (!l) throw new AppError(404, 'error.notFound');
      await store.del(`leads/${id}`);
      await audit(store, actorOf(me), { action: 'lead.delete', targetType: 'lead', targetId: id, branchId: MAIN_BRANCH, summary: `Trial request of ${l.name} deleted`, at: ctx.now });
      return { ok: true as const };
    }
  }
} satisfies Partial<Record<Action, Def>>;
