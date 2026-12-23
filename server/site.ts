/**
 * The public website at /: plain server-rendered HTML (fast on a phone, readable by Google, no framework).
 * Content: Admin → Website (website/main), Gym profile (settings/gym) and Plans (only active + "show on website").
 * The page has no inline styles or scripts (the CSP forbids them): /site/site.css, /site/site.js and /theme.css (the brand colour).
 * Motion (scroll reveals, 3D tilt, carousels, the review deck) is added by site.js; without it every section still shows.
 * Pages are cached by Vercel's CDN for 2 minutes (s-maxage), so a busy day costs a few database reads, not one per visitor.
 */
import {
  type GymSettings, type Language, type MessageKey, type Plan, type SiteImage, type WebsiteContent,
  defaultPrivacy, formatMoney, isImageId, sampleWebsite, toE164, translate
} from '../packages/shared/src/index.js';
import type { Deps } from './def.js';
import { listPlans } from './gym.js';
import type { Req, Res } from './http.js';
import { getLicence } from './licence.js';
import { getSettings } from './repo.js';
import { getWebsite } from './web.js';

export const SITE_PAGES = ['/', '/plans', '/gallery', '/tools', '/contact', '/join', '/privacy'] as const;
type Page = (typeof SITE_PAGES)[number];
const CACHE = 'public, max-age=0, s-maxage=120, stale-while-revalidate=600';
/** The admin's factory colour (lime): the website then uses its own orange. */
const FACTORY_BRAND = '#c8f031';
const SITE_BRAND = '#ff4d1f';
/** One icon for the light/dark switch: CSS shows the sun in dark mode and the moon in light mode. */
const SUN_MOON = '<svg class="i-sun" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><svg class="i-moon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>';

/* ---------- small helpers ---------- */
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ESC[c] ?? c);
const paras = (s: string) => s.split(/\n{2,}|\r\n\r\n/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p).replace(/\r?\n/g, '<br>')}</p>`).join('');
const lines = (s: string) => esc(s).replace(/\r?\n/g, '<br>');
/** A picture reference: an uploaded picture id, or "s:name" for a sample picture in site/sample/. */
const hasPic = (id: string) => isImageId(id) || /^s:[a-z0-9]+$/.test(id);
const img = (id: string) => (id.startsWith('s:') ? `/site/sample/${id.slice(2)}.jpg` : `/img/${id}.jpg`);
const digits = (s: string, code: string) => toE164(s, code).replace(/\D/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
/** Only http(s) links leave the page (no javascript: links from settings). */
const safeUrl = (u: string) => (/^https:\/\//i.test(u.trim()) ? u.trim() : /^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(u.trim()) ? `https://${u.trim()}` : '');
const social = (u: string, site: 'instagram.com' | 'facebook.com') => {
  const v = u.trim();
  if (!v) return '';
  if (/^https:\/\//i.test(v)) return safeUrl(v);
  return `https://${site}/${encodeURIComponent(v.replace(/^@/, '').replace(/^.*\.com\//i, ''))}`;
};
const ARROW = '<svg class="ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6"/></svg>';
const PLUS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" d="M5 12.5l4.2 4.2L19 7"/></svg>';
const STAT_ICONS = [
  '<path d="M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm13 9v-1a4 4 0 0 0-3-3.9M15 4.1a3 3 0 0 1 0 5.8"/>',
  '<path d="M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12Zm-3.5-1.1L7 22l5-3 5 3-1.5-8.1"/>',
  '<path d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-15v5l3 2"/>',
  '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8Z"/>'
].map(p => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`);
const WA_ICON = '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>';

/** Brand colour + a readable text colour on it. */
export function themeCss(hex: string): string {
  let c = /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : SITE_BRAND;
  if (c === FACTORY_BRAND) c = SITE_BRAND;
  const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return `:root{--brand:${c};--brand-ink:${lum > 0.18 ? '#111' : '#fff'}}\n`;
}

export interface SiteData { s: GymSettings; w: WebsiteContent; plans: Plan[]; origin: string }

function planLength(p: Plan, t: (k: MessageKey, v?: Record<string, string | number>) => string) {
  if (p.days > 0) return t('site.days', { n: p.days });
  return p.months === 1 ? t('site.month') : t('site.months', { n: Math.max(1, p.months) });
}

/** "Forge your best self" → the last two words get the brand gradient; every word slides in on load. */
function splitTitle(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const cut = words.length > 2 ? words.length - 2 : words.length > 1 ? words.length - 1 : words.length;
  return words.map((w, i) => `<span class="w"><span${i >= cut ? ' class="hl"' : ''}>${esc(w)}</span></span>`).join(' ');
}

/** "1200+" → data-count="1200" so the number can count up; anything else stays as written. */
function statValue(v: string): string {
  const m = /^(\D*)(\d[\d,]*)(\D*)$/.exec(v.trim());
  if (!m) return `<b>${esc(v)}</b>`;
  const n = Number(m[2]!.replace(/,/g, ''));
  return `<b data-count="${n}" data-pre="${esc(m[1])}" data-post="${esc(m[3])}">${esc(v)}</b>`;
}

/* ---------- the page ---------- */
export function renderPage(page: Page, d: SiteData, query: URLSearchParams = new URLSearchParams()): string {
  const { s, w, plans } = d;
  const lang: Language = s.language;
  const t = (k: MessageKey, v?: Record<string, string | number>) => translate(lang, k, v);
  const gym = s.name || 'Gym';
  const wa = digits(s.whatsapp || s.phone, s.phoneCode);
  const waLink = (text: string) => (wa ? `https://wa.me/${wa}?text=${encodeURIComponent(text)}` : '');
  const tel = toE164(s.phone || s.whatsapp, s.phoneCode);
  const ready = !!(w.updatedAt || s.phone || s.whatsapp);

  const nav: [Page, MessageKey][] = [['/', 'site.home'], ['/plans', 'site.plans'], ['/gallery', 'site.gallery'], ['/tools', 'site.tools'], ['/contact', 'site.contact']];
  const titleOf: Record<Page, string> = {
    '/': gym, '/plans': `${t('site.plansTitle')} · ${gym}`, '/gallery': `${t('site.galleryTitle')} · ${gym}`,
    '/tools': `${t('site.toolsTitle')} · ${gym}`, '/contact': `${t('site.contact')} · ${gym}`, '/join': `${t('site.trialTitle')} · ${gym}`,
    '/privacy': `${t('site.privacy')} · ${gym}`
  };
  const description = w.metaDescription || w.heroText || [gym, s.city].filter(Boolean).join(', ');
  const url = d.origin + (page === '/' ? '/' : page);

  /* ----- reusable blocks ----- */
  const head = (eyebrow: string, title: string, extra = '') => `
    <div class="sec-head" data-reveal>
      <div>${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}<h2>${esc(title)}</h2></div>${extra}
    </div>`;
  const pageHead = (title: string, sub = '') => `
    <section class="page-head">
      <p class="bg-word" aria-hidden="true" data-parallax="-0.25">${esc(gym)}</p>
      <div class="wrap"><p class="eyebrow" data-reveal>${esc(gym)}</p><h1 class="split" data-reveal>${splitTitle(title)}</h1>${sub ? `<p class="lead" data-reveal>${esc(sub)}</p>` : ''}</div>
    </section>`;
  const carouselNav = (label: string) => `
      <div class="car-nav" role="group" aria-label="${esc(label)}">
        <button type="button" class="round flip" data-dir="-1" aria-label="${esc(t('site.prev'))}">${ARROW}</button>
        <button type="button" class="round" data-dir="1" aria-label="${esc(t('site.next'))}">${ARROW}</button>
      </div>`;

  const price = (p: Plan) => formatMoney(p.price, s);
  const taxNote = s.taxPercent > 0 ? (s.taxInclusive ? t('site.taxIncl', { label: s.taxLabel }) : t('site.taxExcl', { label: s.taxLabel, percent: s.taxPercent })) : '';
  const planCard = (p: Plan, i: number, featured: boolean) => `
    <article class="plan${featured ? ' featured' : ''}">
      <p class="num">${pad(i + 1)}</p>
      <h3>${esc(p.name)}</h3>
      <p class="len">${esc(planLength(p, t))}</p>
      <p class="price">${esc(price(p))}</p>
      ${taxNote ? `<p class="fine">${esc(taxNote)}</p>` : ''}
      ${p.admissionFee > 0 ? `<p class="fine">${esc(t('site.admission', { amount: formatMoney(p.admissionFee, s) }))}</p>` : ''}
      <ul class="ticks">
        ${p.hours ? `<li>${CHECK}<span>${esc(p.hours)}</span></li>` : ''}
        ${p.description ? p.description.split(/\r?\n|\.\s+/).map(x => x.trim().replace(/\.$/, '')).filter(Boolean).slice(0, 4).map(x => `<li>${CHECK}<span>${esc(x)}</span></li>`).join('') : ''}
      </ul>
      <div class="plan-cta">
        <a class="btn${featured ? '' : ' ghost'}" href="/?plan=${encodeURIComponent(p.id)}#join" data-plan="${esc(p.name)}">${esc(t('site.choose'))} ${ARROW}</a>
        ${wa ? `<a class="txt" href="${esc(waLink(t('site.waPlan', { gym, plan: p.name })))}" rel="noopener" target="_blank">${esc(t('leads.whatsapp'))}</a>` : ''}
      </div>
    </article>`;
  const featuredIdx = plans.length >= 3 ? 1 : 0;
  const plansCarousel = plans.length
    ? `<div class="carousel coverflow" data-carousel><div class="track">${plans.map((p, i) => planCard(p, i, i === featuredIdx)).join('')}</div></div>${plans.length > 1 ? carouselNav(t('site.plansTitle')) : ''}`
    : `<p class="muted">${esc(t('site.plansNone'))}</p>`;

  const galleryBlock = (ids: string[]) => (ids.length
    ? `<ul class="gallery">${ids.map((id, i) => `<li data-reveal="zoom"><a href="${img(id)}"><img src="${img(id)}" alt="${esc(`${t('site.galleryTitle')} ${i + 1}`)}" loading="lazy" decoding="async" width="600" height="${i % 3 === 1 ? 760 : 450}"></a></li>`).join('')}</ul>`
    : `<p class="muted">${esc(t('site.galleryNone'))}</p>`);

  const mapUrl = safeUrl(w.mapUrl);
  const contactBlock = `
    <div class="contact">
      ${s.address || s.city || mapUrl ? `<div class="glass" data-reveal><h3>${esc(t('site.findUs'))}</h3>${s.address || s.city ? `<p>${lines([s.address, s.city].filter(Boolean).join('\n'))}</p>` : ''}${mapUrl ? `<p><a class="btn ghost" href="${esc(mapUrl)}" rel="noopener" target="_blank">${esc(t('site.openMap'))} ${ARROW}</a></p>` : ''}</div>` : ''}
      ${s.openingHours ? `<div class="glass" data-reveal><h3>${esc(t('site.hours'))}</h3><p>${lines(s.openingHours)}</p></div>` : ''}
      <div class="glass" data-reveal><h3>${esc(t('site.contact'))}</h3><ul class="links">
        ${tel ? `<li><a href="tel:${esc(tel)}">${esc(t('site.call'))}: <span dir="ltr">${esc(s.phone || s.whatsapp)}</span></a></li>` : ''}
        ${wa ? `<li><a href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank">${esc(t('site.ctaWhatsApp'))}</a></li>` : ''}
        ${s.email ? `<li><a href="mailto:${esc(s.email)}">${esc(t('site.email'))}: <span dir="ltr">${esc(s.email)}</span></a></li>` : ''}
        ${social(s.instagram, 'instagram.com') ? `<li><a href="${esc(social(s.instagram, 'instagram.com'))}" rel="noopener" target="_blank">Instagram</a></li>` : ''}
        ${social(s.facebook, 'facebook.com') ? `<li><a href="${esc(social(s.facebook, 'facebook.com'))}" rel="noopener" target="_blank">Facebook</a></li>` : ''}
      </ul></div>
    </div>`;

  const ctaBand = `
    <section class="wrap">
      <div class="cta-band" data-reveal="zoom">
        <div class="cta-ring" aria-hidden="true"></div>
        <h2>${esc(t('site.ctaBandTitle'))}</h2>
        <p>${esc(t('site.ctaBandText'))}</p>
        <div class="row center">
          <a class="btn dark magnet" href="/#join">${esc(t('site.ctaTrial'))} ${ARROW}</a>
          ${wa ? `<a class="btn outline-ink" href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank">${esc(t('site.ctaWhatsApp'))}</a>` : ''}
        </div>
      </div>
    </section>`;

  const steps = `
    <section class="wrap steps-sec">
      ${head(t('site.join'), t('site.stepsTitle'))}
      <ol class="steps" data-reveal="line">
        ${([1, 2, 3] as const).map(n => `<li data-reveal><span class="step-n">${pad(n)}</span><h3>${esc(t(`site.step${n}`))}</h3><p>${esc(t(`site.step${n}Text`))}</p></li>`).join('')}
      </ol>
    </section>`;

  const marqueeWords = [...w.programs.map(p => p.title), ...w.facilities].slice(0, 10);
  const marquee = marqueeWords.length
    ? `<div class="marquee" aria-hidden="true"><div class="track">${[0, 1].map(() => `<div class="run">${marqueeWords.map(x => `<span>${esc(x)}</span><i>${PLUS}</i>`).join('')}</div>`).join('')}</div></div>`
    : '';

  const contactItems = [
    tel ? `<li><a href="tel:${esc(tel)}">${esc(t('site.call'))}: <span dir="ltr">${esc(s.phone || s.whatsapp)}</span></a></li>` : '',
    wa ? `<li><a href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank">${esc(t('site.ctaWhatsApp'))}</a></li>` : '',
    s.email ? `<li><a href="mailto:${esc(s.email)}">${esc(t('site.email'))}: <span dir="ltr">${esc(s.email)}</span></a></li>` : '',
    social(s.instagram, 'instagram.com') ? `<li><a href="${esc(social(s.instagram, 'instagram.com'))}" rel="noopener" target="_blank">Instagram</a></li>` : '',
    social(s.facebook, 'facebook.com') ? `<li><a href="${esc(social(s.facebook, 'facebook.com'))}" rel="noopener" target="_blank">Facebook</a></li>` : ''
  ].join('');
  const mapQuery = [s.address, s.city].filter(Boolean).join(', ') || [gym, s.city].filter(Boolean).join(' ');

  const pick = query.get('plan') ?? '';
  const chosen = plans.find(p => p.id === pick);
  const perks = t('site.trialPerks').split('·').map(x => x.trim()).filter(Boolean);
  const joinBlock = `
    <section class="join" id="join">
      <div class="orb o1" aria-hidden="true"></div>
      <div class="wrap join-grid">
        <div class="join-copy" data-reveal>
          <p class="eyebrow">${esc(t('site.join'))}</p>
          <h2 class="split">${splitTitle(t('site.trialTitle'))}</h2>
          <p class="lead">${esc(w.trialOn ? t('site.trialText') : t('site.trialOff'))}</p>
          <ul class="perks">${perks.map(p => `<li>${CHECK}<span>${esc(p)}</span></li>`).join('')}</ul>
          ${wa ? `<p id="wa-after"><a class="btn ghost" href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank">${esc(t('site.ctaWhatsApp'))}</a></p>` : ''}
        </div>
        ${w.trialOn ? `
        <form class="glass form trial" id="trial" novalidate data-reveal="zoom">
          <div class="fl"><input id="f-name" name="name" autocomplete="name" maxlength="60" placeholder=" " required><label for="f-name">${esc(t('site.name'))}</label></div>
          <div class="fl"><input id="f-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="30" dir="ltr" placeholder=" " required><label for="f-phone">${esc(t('site.phone'))}</label></div>
          <div class="fl"><input id="f-email" name="email" type="email" autocomplete="email" maxlength="120" dir="ltr" placeholder=" "><label for="f-email">${esc(t('site.emailOpt'))}</label></div>
          <fieldset class="choices"><legend>${esc(t('site.interest'))}</legend>
            <label><input type="radio" name="interest" value="${esc(t('site.interestTrial'))}"${chosen ? '' : ' checked'}><span><b>${esc(t('site.interestTrial'))}</b><small>${esc(t('site.interestTrialSub'))}</small></span></label>
            ${plans.map(p => `<label><input type="radio" name="interest" value="${esc(p.name)}"${chosen?.id === p.id ? ' checked' : ''}><span><b>${esc(p.name)}</b><small>${esc(price(p))} · ${esc(planLength(p, t))}</small></span></label>`).join('')}
            <label><input type="radio" name="interest" value=""><span><b>${esc(t('site.interestAny'))}</b></span></label>
          </fieldset>
          <div class="fl"><textarea id="f-msg" name="message" rows="3" maxlength="500" placeholder=" "></textarea><label for="f-msg">${esc(t('site.message'))}</label></div>
          <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
          <button class="btn big magnet" type="submit"><span class="lbl">${esc(t('site.send'))}</span> ${ARROW}</button>
          <p class="out" role="status" aria-live="polite"></p>
        </form>` : ''}
      </div>
    </section>`;

  let main = '';
  if (page === '/') {
    const title = w.heroTitle || gym;
    const [st1, st2] = w.stats;
    const faces = w.trainers.filter(x => hasPic(x.imageId)).slice(0, 4);
    main = `
    <section class="hero" data-glow>
      <div class="orb o1" aria-hidden="true"></div><div class="orb o2" aria-hidden="true"></div>
      <p class="bg-word" aria-hidden="true" data-parallax="-0.3">${esc(gym)}</p>
      <div class="wrap hero-grid">
        <div class="hero-copy">
          ${w.kicker ? `<p class="kicker"><span class="dot" aria-hidden="true"></span>${esc(w.kicker)}</p>` : ''}
          <h1 class="split">${splitTitle(title)}</h1>
          ${w.heroText ? `<p class="lead">${esc(w.heroText)}</p>` : !ready ? `<p class="lead">${esc(t('site.notReady'))}</p>` : ''}
          <div class="row">
            <a class="btn big magnet" href="#join">${esc(t('site.ctaTrial'))} ${ARROW}</a>
            <a class="btn big ghost" href="#plans">${esc(t('site.ctaPlans'))}</a>
          </div>
          ${faces.length && st1 ? `<div class="trust"><span class="avs" aria-hidden="true">${faces.map(x => `<img src="${img(x.imageId)}" alt="" width="44" height="44">`).join('')}</span><p>${statValue(st1.value)} <span>${esc(st1.label)}</span></p></div>` : ''}
        </div>
        <div class="hero-visual" data-tilt>
          <div class="stage">
            <div class="halo" aria-hidden="true"></div>
            ${hasPic(w.heroImageId) ? `<img class="cutout" src="${img(w.heroImageId)}" alt="" fetchpriority="high" width="800" height="1200">` : '<span class="frame-art" aria-hidden="true"></span>'}
            ${st2 ? `<div class="float f1 glass">${statValue(st2.value)}<span>${esc(st2.label)}</span></div>` : ''}
            <div class="float f2 glass kcal-card" aria-hidden="true"><span>${esc(t('site.heroCard'))}</span><b>870 <small>kcal</small></b><div class="bars"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div>
            <a class="float f3 glass chip" href="#join"><span class="pulse" aria-hidden="true"></span>${esc(t('site.join'))}</a>
          </div>
        </div>
      </div>
      ${w.stats.length ? `<div class="wrap"><div class="hero-stats glass">${w.stats.map((x, i) => `<div class="hs"><span class="hs-ico">${STAT_ICONS[i % 4]}</span><div>${statValue(x.value)}<span>${esc(x.label)}</span></div></div>`).join('')}</div></div>` : ''}
    </section>
    ${marquee}
    ${w.programs.length ? `<section class="wrap">${head(t('site.why'), t('site.programsTitle'), `<a class="btn ghost" href="#plans">${esc(t('site.ctaPlans'))} ${ARROW}</a>`)}
      <div class="programs">${w.programs.map((p, i) => `
        <article class="prog${i === 2 ? ' hot' : ''}" data-reveal="rise">
          ${hasPic(p.imageId) ? `<img src="${img(p.imageId)}" alt="" loading="lazy" width="480" height="600">` : ''}
          <div class="prog-in"><p class="num">${pad(i + 1)}</p><h3>${esc(p.title)}</h3>${p.text ? `<p>${esc(p.text)}</p>` : ''}</div>
        </article>`).join('')}</div></section>` : ''}
    ${w.about || w.facilities.length ? `<section class="wrap about">
      <div class="about-copy" data-reveal>
        <p class="eyebrow">${esc(t('site.about'))}</p><h2>${esc(t('site.why'))}</h2>${paras(w.about)}
        ${w.facilities.length ? `<ul class="facts">${w.facilities.map(f => `<li data-reveal>${CHECK}<span>${esc(f)}</span></li>`).join('')}</ul>` : ''}
      </div>
      ${w.galleryIds.length >= 2 ? `<div class="about-pics" aria-hidden="true">
        <img class="p1" src="${img(w.galleryIds[0]!)}" alt="" loading="lazy" data-parallax="0.08" width="600" height="750">
        <img class="p2" src="${img(w.galleryIds[1]!)}" alt="" loading="lazy" data-parallax="-0.1" width="600" height="450">
      </div>` : ''}
    </section>` : ''}
    ${steps}
    <section class="wrap" id="plans">${head(t('site.plans'), t('site.plansTitle'))}${plansCarousel}</section>
    ${w.trainers.length ? `<section class="wrap">${head(t('site.trainers'), t('site.trainers'), w.trainers.length > 1 ? carouselNav(t('site.trainers')) : '')}
      <div class="carousel people" data-carousel><div class="track">${w.trainers.map(tr => `
        <article class="person" tabindex="0">
          ${hasPic(tr.imageId) ? `<img src="${img(tr.imageId)}" alt="${esc(tr.name)}" loading="lazy" width="420" height="520">` : `<span class="initial" aria-hidden="true">${esc(tr.name.slice(0, 1))}</span>`}
          <div class="person-in"><h3>${esc(tr.name)}</h3>${tr.title ? `<p class="role">${esc(tr.title)}</p>` : ''}${tr.bio ? `<p class="bio">${lines(tr.bio)}</p>` : ''}</div>
        </article>`).join('')}</div></div></section>` : ''}
    ${w.testimonials.length ? `<section class="wrap reviews">
      ${head(t('site.reviews'), t('site.reviews'))}
      <div class="deck-wrap">
        <div class="deck" data-deck>${w.testimonials.map(q => `
          <figure class="card-q"><span class="qmark" aria-hidden="true">“</span><blockquote>${lines(q.text)}</blockquote><figcaption><span class="avatar" aria-hidden="true">${esc(q.name.slice(0, 1))}</span>${esc(q.name)}</figcaption></figure>`).join('')}
        </div>
        ${w.testimonials.length > 1 ? carouselNav(t('site.reviews')) : ''}
      </div>
    </section>` : ''}
    ${w.galleryIds.length ? `<section class="wrap">${head(t('site.gallery'), t('site.galleryTitle'), w.galleryIds.length > 6 ? `<a class="btn ghost" href="/gallery">${esc(t('site.gallery'))} ${ARROW}</a>` : '')}${galleryBlock(w.galleryIds.slice(0, 6))}</section>` : ''}
    ${joinBlock}`;
  } else if (page === '/plans') {
    main = `${pageHead(t('site.plansTitle'))}
    <section class="wrap"><div class="plan-grid">${plans.length ? plans.map((p, i) => `<div data-reveal="rise">${planCard(p, i, i === featuredIdx)}</div>`).join('') : `<p class="muted">${esc(t('site.plansNone'))}</p>`}</div></section>
    ${steps}${ctaBand}`;
  } else if (page === '/gallery') {
    main = `${pageHead(t('site.galleryTitle'))}<section class="wrap">${galleryBlock(w.galleryIds)}</section>${ctaBand}`;
  } else if (page === '/privacy') {
    // "# Heading" blocks become headings; everything else is plain paragraphs (the owner's text is escaped).
    const text = w.privacyText || defaultPrivacy(gym, [s.phone || s.whatsapp, s.email].filter(Boolean).join(' · '));
    const body = text.split(/\r?\n\s*\r?\n/).map(b => b.trim()).filter(Boolean)
      .map(b => (b.startsWith('# ') ? `<h3>${esc(b.slice(2))}</h3>` : `<p>${lines(b)}</p>`)).join('');
    main = `${pageHead(t('site.privacy'))}<section class="wrap legal">${body}</section>`;
  } else if (page === '/contact') {
    main = `${pageHead(t('site.contact'), w.heroText)}<section class="wrap">${contactBlock}</section>${ctaBand}`;
  } else if (page === '/tools') {
    const acts = (['low', 'light', 'moderate', 'high', 'athlete'] as const).map(a => `<option value="${a}"${a === 'light' ? ' selected' : ''}>${esc(t(`site.act.${a}`))}</option>`).join('');
    const fl = (name: string, label: string, attrs: string) => `<div class="fl"><input id="${name}" name="${name.split('-')[1]}" placeholder=" " ${attrs}><label for="${name}">${esc(label)}</label></div>`;
    main = `${pageHead(t('site.toolsTitle'))}
    <section class="wrap tools">
      <form class="glass form tool" id="bmi" novalidate data-reveal>
        <h2>${esc(t('site.bmi'))}</h2>
        <div class="grid2">
          ${fl('b-h', t('site.height'), 'type="number" inputmode="decimal" min="80" max="250" required')}
          ${fl('b-w', t('site.weight'), 'type="number" inputmode="decimal" min="20" max="350" required')}
        </div>
        <div class="meter" aria-hidden="true"><span class="needle"></span></div>
        <button class="btn magnet" type="submit">${esc(t('site.calc'))} ${ARROW}</button>
        <p class="out" role="status" aria-live="polite"></p>
      </form>
      <form class="glass form tool" id="kcal" novalidate data-reveal>
        <h2>${esc(t('site.calories'))}</h2>
        <div class="grid3">
          ${fl('k-h', t('site.height'), 'type="number" inputmode="decimal" min="80" max="250" required')}
          ${fl('k-w', t('site.weight'), 'type="number" inputmode="decimal" min="20" max="350" required')}
          ${fl('k-age', t('site.age'), 'type="number" inputmode="numeric" min="14" max="100" required')}
        </div>
        <fieldset class="seg"><legend>${esc(t('site.sex'))}</legend>
          <label><input type="radio" name="sex" value="male" checked><span>${esc(t('site.male'))}</span></label>
          <label><input type="radio" name="sex" value="female"><span>${esc(t('site.female'))}</span></label>
        </fieldset>
        <div class="fl sel"><select id="k-act" name="act">${acts}</select><label for="k-act">${esc(t('site.activity'))}</label></div>
        <button class="btn magnet" type="submit">${esc(t('site.calc'))} ${ARROW}</button>
        <p class="out" role="status" aria-live="polite"></p>
      </form>
      <p class="muted note">${esc(t('site.toolsNote'))}</p>
    </section>${ctaBand}`;
  } else if (page === '/join') {
    main = joinBlock;
  }

  /** Text site.js needs (no inline script: a JSON data block is never run). */
  const js = {
    gym, wa, sending: t('site.sending'), send: t('site.send'), thanks: t('site.thanks'), thanksWa: t('site.thanksWa'), bad: t('site.badInput'),
    bmi: t('site.bmiResult'), cal: t('site.calResult'), waTrial: t('site.waTrial'), error: t('common.error'), offline: t('common.offline'),
    band: { under: t('site.band.under'), normal: t('site.band.normal'), over: t('site.band.over'), obese: t('site.band.obese') },
    errors: Object.fromEntries((['validation.required', 'validation.phone', 'validation.email', 'validation.tooFast', 'auth.locked', 'error.forbidden'] as const).map(k => [k, t(k, { minutes: 15 })]))
  };
  const ld = {
    '@context': 'https://schema.org', '@type': 'ExerciseGym', name: gym, url: `${d.origin}/`,
    ...(s.phone ? { telephone: tel } : {}), ...(s.email ? { email: s.email } : {}),
    ...(s.address || s.city ? { address: { '@type': 'PostalAddress', streetAddress: s.address, addressLocality: s.city } } : {}),
    ...(hasPic(w.heroImageId) ? { image: d.origin + img(w.heroImageId) } : {}),
    ...(hasPic(w.logoImageId) ? { logo: d.origin + img(w.logoImageId) } : {})
  };
  const json = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html class="no-js" lang="${lang}" dir="${lang === 'ur' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titleOf[page])}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(titleOf[page])}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
${hasPic(w.heroImageId) ? `<meta property="og:image" content="${esc(d.origin + img(w.heroImageId))}">` : ''}
${hasPic(w.logoImageId) ? `<link rel="icon" href="${img(w.logoImageId)}">` : ''}
<meta name="theme-color" content="#0a0a0b">
<link rel="preload" href="/site/fonts/anton.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site/site.css">
<link rel="stylesheet" href="/theme.css">
<script type="application/ld+json">${json(ld)}</script>
<script type="application/json" id="site-t">${json(js)}</script>
<script src="/site/theme.js"></script>
<script src="/site/site.js" defer></script>
</head>
<body class="pg-${page === '/' ? 'home' : page.slice(1)}">
<a class="skip" href="#main">${esc(t('site.skip'))}</a>
<div class="progress" aria-hidden="true"><span></span></div>
<header class="top">
  <div class="wrap bar">
    <a class="logo" href="/">${hasPic(w.logoImageId) ? `<img src="${img(w.logoImageId)}" alt="" width="40" height="40">` : `<span class="mark" aria-hidden="true">${esc(gym.slice(0, 1))}</span>`}<span>${esc(gym)}</span></a>
    <button class="theme-btn" type="button" aria-label="${esc(t('site.theme'))}" title="${esc(t('site.theme'))}">${SUN_MOON}</button>
    <button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav"><span class="burger" aria-hidden="true"></span>${esc(t('site.menu'))}</button>
    <nav id="nav" aria-label="${esc(t('site.menu'))}">
      ${nav.map(([href, k]) => `<a href="${href}"${href === page ? ' aria-current="page"' : ''}>${esc(t(k))}</a>`).join('')}
      <a class="btn" href="/#join"${page === '/join' ? ' aria-current="page"' : ''}>${esc(t('site.join'))}</a>
    </nav>
  </div>
</header>
<main id="main">${main}</main>
<footer class="foot">
  <div class="wrap foot-grid">
    <div class="foot-brand"><a class="logo" href="/"><span class="mark" aria-hidden="true">${esc(gym.slice(0, 1))}</span><span>${esc(gym)}</span></a>${w.heroText ? `<p class="muted">${esc(w.heroText)}</p>` : ''}<a class="btn" href="/#join">${esc(t('site.ctaTrial'))} ${ARROW}</a></div>
    <div><h3>${esc(t('site.menu'))}</h3><nav class="foot-nav" aria-label="${esc(gym)}">${nav.map(([href, k]) => `<a href="${href}">${esc(t(k))}</a>`).join('')}<a href="/#join">${esc(t('site.join'))}</a></nav></div>
    <div><h3>${esc(t('site.contact'))}</h3>${s.address || s.city ? `<p class="muted">${lines([s.address, s.city].filter(Boolean).join('\n'))}</p>` : ''}<ul class="links">${contactItems}</ul>${s.openingHours ? `<h3 class="mt">${esc(t('site.hours'))}</h3><p class="muted">${lines(s.openingHours)}</p>` : ''}</div>
  </div>
  ${mapQuery ? `<div class="wrap"><div class="map">
    <iframe src="https://www.google.com/maps?q=${encodeURIComponent(mapQuery)}&amp;output=embed" title="${esc(t('site.findUs'))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
    ${mapUrl ? `<a class="btn map-btn" href="${esc(mapUrl)}" rel="noopener" target="_blank">${esc(t('site.openMap'))} ${ARROW}</a>` : ''}
  </div></div>` : ''}
  <p class="foot-giant" aria-hidden="true">${esc(gym)}</p>
  <div class="wrap foot-end"><p class="muted small">${esc(t('site.copyright', { year: new Date().getUTCFullYear(), gym }))}</p><a class="small" href="/privacy">${esc(t('site.privacy'))}</a></div>
</footer>
${wa ? `<a class="wa-float" href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank" aria-label="${esc(t('site.ctaWhatsApp'))}">${WA_ICON}</a>` : ''}
</body>
</html>`;
}

export function renderNotFound(d: SiteData): string {
  const t = (k: MessageKey) => translate(d.s.language, k);
  return renderPage('/', d).replace(/<main id="main">[\s\S]*<\/main>/, `<main id="main"><section class="page-head"><div class="wrap"><p class="eyebrow">404</p><h1>${esc(t('site.notFound'))}</h1><p><a class="btn" href="/">${esc(t('site.backHome'))} ${ARROW}</a></p></div></section></main>`)
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(t('site.notFound'))}</title>`);
}

/* ---------- the handler (api/site.ts on Vercel; the dev server calls it too) ---------- */
function originOf(req: Req): string {
  const h = req.headers;
  const host = String(h['x-forwarded-host'] ?? h.host ?? 'localhost').split(',')[0]!.trim().replace(/[^\w.:-]/g, '');
  const proto = String(h['x-forwarded-proto'] ?? (host.startsWith('localhost') ? 'http' : 'https')).split(',')[0]!.trim() === 'http' ? 'http' : 'https';
  return `${proto}://${host}`;
}
function out(res: Res, status: number, type: string, body: string | Buffer, cache = CACHE) {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', cache);
  res.end(body);
}

export function createSiteHandler(getDeps: () => Deps) {
  return async function site(req: Req, res: Res) {
    const u = new URL(req.url ?? '/', 'http://x');
    const path = (u.pathname.startsWith('/api/site') ? u.searchParams.get('p') ?? '/' : u.pathname).replace(/\/+$/, '') || '/';
    const query = u.searchParams;
    if (req.method !== 'GET' && req.method !== 'HEAD') return out(res, 405, 'text/plain', 'method not allowed', 'no-store');
    try {
      const deps = getDeps();
      if (path === '/robots.txt') {
        return out(res, 200, 'text/plain; charset=utf-8', `User-agent: *\nDisallow: /app/\nDisallow: /admin\nDisallow: /gate\nDisallow: /checkin\nDisallow: /me\nDisallow: /m.html\nDisallow: /api/\nSitemap: ${originOf(req)}/sitemap.xml\n`);
      }
      if (path === '/sitemap.xml') {
        const o = originOf(req);
        return out(res, 200, 'application/xml; charset=utf-8', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${SITE_PAGES.filter(p => p !== '/join').map(p => `<url><loc>${esc(o + p)}</loc></url>`).join('')}</urlset>\n`);
      }
      if (!deps.configured) return out(res, 503, 'text/plain; charset=utf-8', 'The website is being set up.', 'no-store');
      const { store } = deps;
      // Growza HQ: paused service, or a package without the website
      const lic = await getLicence(deps);
      if (lic?.hold) return out(res, 503, 'text/plain; charset=utf-8', 'This website is temporarily unavailable.', 'no-store');
      if (lic && !lic.features.website) return out(res, 404, 'text/plain; charset=utf-8', 'This website is not available.', 'no-store');

      const m = /^\/img\/([a-z0-9]{12})\.jpg$/.exec(path);
      if (m) {
        const pic = (await store.get<SiteImage>(`siteImages/${m[1]}`))?.data;
        const parts = pic ? /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(pic.dataUrl) : null;
        if (!parts) return out(res, 404, 'text/plain', 'not found', 'public, max-age=60');
        // An id is never reused, so the picture can be cached for a year.
        return out(res, 200, parts[1]!, Buffer.from(parts[2]!, 'base64'), 'public, max-age=31536000, immutable');
      }
      if (path === '/theme.css') return out(res, 200, 'text/css; charset=utf-8', themeCss((await getSettings(store)).brandColor));

      if (path === '/join') {
        const plan = query.get('plan');
        res.statusCode = 301;
        res.setHeader('Location', `/${plan && /^[\w-]{1,40}$/.test(plan) ? `?plan=${plan}` : ''}#join`);
        res.setHeader('Cache-Control', CACHE);
        return res.end();
      }
      const [s, saved, all] = await Promise.all([getSettings(store), getWebsite(store), listPlans(store)]);
      // Until the owner saves Admin → Website once, the site shows the sample content (site/sample/ pictures).
      const w = saved.updatedAt ? saved : sampleWebsite(s.name || 'Gym', s.city, n => `s:${n}`);
      const d: SiteData = { s, w, plans: all.filter(p => p.active && p.visibleOnWebsite), origin: originOf(req) };
      if ((SITE_PAGES as readonly string[]).includes(path)) return out(res, 200, 'text/html; charset=utf-8', renderPage(path as Page, d, query));
      return out(res, 404, 'text/html; charset=utf-8', renderNotFound(d), 'public, max-age=0, s-maxage=60');
    } catch (e) {
      console.error('[site]', e);
      return out(res, 503, 'text/plain; charset=utf-8', 'Please try again in a minute.', 'no-store');
    }
  };
}
