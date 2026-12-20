/**
 * The public website at /: plain server-rendered HTML (fast on a phone, readable by Google, no framework).
 * Content: Admin → Website (website/main), Gym profile (settings/gym) and Plans (only active + "show on website").
 * The page has no inline styles or scripts (the CSP forbids them): /site/site.css, /site/site.js and /theme.css (the brand colour).
 * Pages are cached by Vercel's CDN for 2 minutes (s-maxage), so a busy day costs a few database reads, not one per visitor.
 */
import {
  type GymSettings, type Language, type MessageKey, type Plan, type SiteImage, type WebsiteContent,
  formatMoney, isImageId, toE164, translate
} from '../packages/shared/src/index.js';
import type { Deps } from './def.js';
import { listPlans } from './gym.js';
import type { Req, Res } from './http.js';
import { getSettings } from './repo.js';
import { getWebsite } from './web.js';

export const SITE_PAGES = ['/', '/plans', '/gallery', '/tools', '/contact', '/join'] as const;
type Page = (typeof SITE_PAGES)[number];
const CACHE = 'public, max-age=0, s-maxage=120, stale-while-revalidate=600';

/* ---------- small helpers ---------- */
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ESC[c] ?? c);
const paras = (s: string) => s.split(/\n{2,}|\r\n\r\n/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p).replace(/\r?\n/g, '<br>')}</p>`).join('');
const lines = (s: string) => esc(s).replace(/\r?\n/g, '<br>');
const img = (id: string) => `/img/${id}.jpg`;
const digits = (s: string, code: string) => toE164(s, code).replace(/\D/g, '');
/** Only http(s) links leave the page (no javascript: links from settings). */
const safeUrl = (u: string) => (/^https:\/\//i.test(u.trim()) ? u.trim() : /^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(u.trim()) ? `https://${u.trim()}` : '');
const social = (u: string, site: 'instagram.com' | 'facebook.com') => {
  const v = u.trim();
  if (!v) return '';
  if (/^https:\/\//i.test(v)) return safeUrl(v);
  return `https://${site}/${encodeURIComponent(v.replace(/^@/, '').replace(/^.*\.com\//i, ''))}`;
};

/** Brand colour + a readable text colour on it. */
export function themeCss(hex: string): string {
  const c = /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : '#c8f031';
  const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return `:root{--brand:${c};--brand-ink:${lum > 0.18 ? '#111' : '#fff'}}\n`;
}

export interface SiteData { s: GymSettings; w: WebsiteContent; plans: Plan[]; origin: string }

function planLength(p: Plan, t: (k: MessageKey, v?: Record<string, string | number>) => string) {
  if (p.days > 0) return t('site.days', { n: p.days });
  return p.months === 1 ? t('site.month') : t('site.months', { n: Math.max(1, p.months) });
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
    '/tools': `${t('site.toolsTitle')} · ${gym}`, '/contact': `${t('site.contact')} · ${gym}`, '/join': `${t('site.trialTitle')} · ${gym}`
  };
  const description = w.metaDescription || w.heroText || [gym, s.city].filter(Boolean).join(', ');
  const url = d.origin + (page === '/' ? '/' : page);

  const price = (p: Plan) => formatMoney(p.price, s);
  const taxNote = s.taxPercent > 0 ? (s.taxInclusive ? t('site.taxIncl', { label: s.taxLabel }) : t('site.taxExcl', { label: s.taxLabel, percent: s.taxPercent })) : '';
  const planCard = (p: Plan) => `
    <article class="plan">
      <h3>${esc(p.name)}</h3>
      <p class="len">${esc(planLength(p, t))}</p>
      <p class="price">${esc(price(p))}</p>
      ${taxNote ? `<p class="fine">${esc(taxNote)}</p>` : ''}
      ${p.admissionFee > 0 ? `<p class="fine">${esc(t('site.admission', { amount: formatMoney(p.admissionFee, s) }))}</p>` : ''}
      ${p.hours ? `<p class="hours">${esc(p.hours)}</p>` : ''}
      ${p.description ? `<p class="desc">${lines(p.description)}</p>` : ''}
      <div class="row">
        <a class="btn" href="/join?plan=${encodeURIComponent(p.id)}">${esc(t('site.choose'))}</a>
        ${wa ? `<a class="btn ghost" href="${esc(waLink(t('site.waPlan', { gym, plan: p.name })))}" rel="noopener" target="_blank">${esc(t('leads.whatsapp'))}</a>` : ''}
      </div>
    </article>`;
  const plansBlock = (list: Plan[]) => (list.length ? `<div class="plans">${list.map(planCard).join('')}</div>` : `<p class="muted">${esc(t('site.plansNone'))}</p>`);
  const galleryBlock = (ids: string[]) => (ids.length
    ? `<ul class="gallery">${ids.map(id => `<li><a href="${img(id)}"><img src="${img(id)}" alt="" loading="lazy" decoding="async" width="600" height="450"></a></li>`).join('')}</ul>`
    : `<p class="muted">${esc(t('site.galleryNone'))}</p>`);

  const mapUrl = safeUrl(w.mapUrl);
  const contactBlock = `
    <div class="contact">
      ${s.address || s.city || mapUrl ? `<div><h3>${esc(t('site.findUs'))}</h3>${s.address || s.city ? `<p>${lines([s.address, s.city].filter(Boolean).join('\n'))}</p>` : ''}${mapUrl ? `<p><a class="btn ghost" href="${esc(mapUrl)}" rel="noopener" target="_blank">${esc(t('site.openMap'))}</a></p>` : ''}</div>` : ''}
      ${s.openingHours ? `<div><h3>${esc(t('site.hours'))}</h3><p>${lines(s.openingHours)}</p></div>` : ''}
      <div><h3>${esc(t('site.contact'))}</h3><ul class="links">
        ${tel ? `<li><a href="tel:${esc(tel)}">${esc(t('site.call'))}: <span dir="ltr">${esc(s.phone || s.whatsapp)}</span></a></li>` : ''}
        ${wa ? `<li><a href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank">${esc(t('site.ctaWhatsApp'))}</a></li>` : ''}
        ${s.email ? `<li><a href="mailto:${esc(s.email)}">${esc(t('site.email'))}: <span dir="ltr">${esc(s.email)}</span></a></li>` : ''}
        ${social(s.instagram, 'instagram.com') ? `<li><a href="${esc(social(s.instagram, 'instagram.com'))}" rel="noopener" target="_blank">Instagram</a></li>` : ''}
        ${social(s.facebook, 'facebook.com') ? `<li><a href="${esc(social(s.facebook, 'facebook.com'))}" rel="noopener" target="_blank">Facebook</a></li>` : ''}
      </ul></div>
    </div>`;

  let main = '';
  if (page === '/') {
    const title = w.heroTitle || gym;
    main = `
    <section class="hero${w.heroImageId ? ' has-img' : ''}">
      ${isImageId(w.heroImageId) ? `<img class="hero-img" src="${img(w.heroImageId)}" alt="" fetchpriority="high">` : ''}
      <div class="wrap hero-in">
        <h1>${esc(title)}</h1>
        ${w.heroText ? `<p class="lead">${esc(w.heroText)}</p>` : !ready ? `<p class="lead">${esc(t('site.notReady'))}</p>` : ''}
        <div class="row">
          <a class="btn big" href="/join">${esc(t('site.ctaTrial'))}</a>
          <a class="btn big ghost" href="/plans">${esc(t('site.ctaPlans'))}</a>
        </div>
      </div>
    </section>
    ${w.facilities.length ? `<section class="wrap"><h2>${esc(t('site.why'))}</h2><ul class="facts">${w.facilities.map(f => `<li>${esc(f)}</li>`).join('')}</ul></section>` : ''}
    ${w.about ? `<section class="wrap narrow"><h2>${esc(t('site.about'))}</h2>${paras(w.about)}</section>` : ''}
    <section class="wrap"><h2>${esc(t('site.plansTitle'))}</h2>${plansBlock(plans.slice(0, 3))}${plans.length > 3 ? `<p><a href="/plans">${esc(t('site.ctaPlans'))} →</a></p>` : ''}</section>
    ${w.trainers.length ? `<section class="wrap"><h2>${esc(t('site.trainers'))}</h2><div class="people">${w.trainers.map(tr => `
      <article class="person">
        ${isImageId(tr.imageId) ? `<img src="${img(tr.imageId)}" alt="" loading="lazy" width="320" height="320">` : `<span class="initial" aria-hidden="true">${esc(tr.name.slice(0, 1))}</span>`}
        <h3>${esc(tr.name)}</h3>${tr.title ? `<p class="len">${esc(tr.title)}</p>` : ''}${tr.bio ? `<p>${lines(tr.bio)}</p>` : ''}
      </article>`).join('')}</div></section>` : ''}
    ${w.testimonials.length ? `<section class="wrap"><h2>${esc(t('site.reviews'))}</h2><div class="quotes">${w.testimonials.map(q => `<figure><blockquote>${lines(q.text)}</blockquote><figcaption>${esc(q.name)}</figcaption></figure>`).join('')}</div></section>` : ''}
    ${w.galleryIds.length ? `<section class="wrap"><h2>${esc(t('site.galleryTitle'))}</h2>${galleryBlock(w.galleryIds.slice(0, 6))}${w.galleryIds.length > 6 ? `<p><a href="/gallery">${esc(t('site.gallery'))} →</a></p>` : ''}</section>` : ''}
    <section class="wrap">${contactBlock}</section>`;
  } else if (page === '/plans') {
    main = `<section class="wrap"><h1>${esc(t('site.plansTitle'))}</h1>${plansBlock(plans)}</section>`;
  } else if (page === '/gallery') {
    main = `<section class="wrap"><h1>${esc(t('site.galleryTitle'))}</h1>${galleryBlock(w.galleryIds)}</section>`;
  } else if (page === '/contact') {
    main = `<section class="wrap"><h1>${esc(t('site.contact'))}</h1>${contactBlock}</section>`;
  } else if (page === '/tools') {
    const acts = (['low', 'light', 'moderate', 'high', 'athlete'] as const).map(a => `<option value="${a}"${a === 'light' ? ' selected' : ''}>${esc(t(`site.act.${a}`))}</option>`).join('');
    main = `
    <section class="wrap narrow">
      <h1>${esc(t('site.toolsTitle'))}</h1>
      <form class="card tool" id="bmi" novalidate>
        <h2>${esc(t('site.bmi'))}</h2>
        <div class="grid2">
          <label>${esc(t('site.height'))}<input name="h" type="number" inputmode="decimal" min="80" max="250" required></label>
          <label>${esc(t('site.weight'))}<input name="w" type="number" inputmode="decimal" min="20" max="350" required></label>
        </div>
        <button class="btn" type="submit">${esc(t('site.calc'))}</button>
        <p class="out" role="status" aria-live="polite"></p>
      </form>
      <form class="card tool" id="kcal" novalidate>
        <h2>${esc(t('site.calories'))}</h2>
        <div class="grid2">
          <label>${esc(t('site.height'))}<input name="h" type="number" inputmode="decimal" min="80" max="250" required></label>
          <label>${esc(t('site.weight'))}<input name="w" type="number" inputmode="decimal" min="20" max="350" required></label>
          <label>${esc(t('site.age'))}<input name="age" type="number" inputmode="numeric" min="14" max="100" required></label>
          <fieldset><legend>${esc(t('site.sex'))}</legend>
            <label class="inline"><input type="radio" name="sex" value="male" checked> ${esc(t('site.male'))}</label>
            <label class="inline"><input type="radio" name="sex" value="female"> ${esc(t('site.female'))}</label>
          </fieldset>
        </div>
        <label>${esc(t('site.activity'))}<select name="act">${acts}</select></label>
        <button class="btn" type="submit">${esc(t('site.calc'))}</button>
        <p class="out" role="status" aria-live="polite"></p>
      </form>
      <p class="muted">${esc(t('site.toolsNote'))}</p>
      <p><a class="btn ghost" href="/join">${esc(t('site.ctaTrial'))}</a></p>
    </section>`;
  } else if (page === '/join') {
    const pick = query.get('plan') ?? '';
    const chosen = plans.find(p => p.id === pick);
    main = `
    <section class="wrap narrow">
      <h1>${esc(t('site.trialTitle'))}</h1>
      ${w.trialOn ? `
      <p>${esc(t('site.trialText'))}</p>
      <form class="card" id="trial" novalidate>
        <label>${esc(t('site.name'))}<input name="name" autocomplete="name" maxlength="60" required></label>
        <label>${esc(t('site.phone'))}<input name="phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="30" dir="ltr" required></label>
        <label>${esc(t('site.emailOpt'))}<input name="email" type="email" autocomplete="email" maxlength="120" dir="ltr"></label>
        <label>${esc(t('site.interest'))}<select name="interest">
          <option value="">${esc(t('site.interestAny'))}</option>
          ${plans.map(p => `<option${chosen?.id === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select></label>
        <label>${esc(t('site.message'))}<textarea name="message" rows="3" maxlength="500"></textarea></label>
        <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
        <button class="btn big" type="submit">${esc(t('site.send'))}</button>
        <p class="out" role="status" aria-live="polite"></p>
      </form>` : `<p>${esc(t('site.trialOff'))}</p>`}
      ${wa ? `<p><a class="btn ghost" id="wa-after" href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank">${esc(t('site.ctaWhatsApp'))}</a></p>` : ''}
    </section>`;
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
    ...(isImageId(w.heroImageId) ? { image: d.origin + img(w.heroImageId) } : {}),
    ...(isImageId(w.logoImageId) ? { logo: d.origin + img(w.logoImageId) } : {})
  };
  const json = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${lang === 'ur' ? 'rtl' : 'ltr'}">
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
${isImageId(w.heroImageId) ? `<meta property="og:image" content="${esc(d.origin + img(w.heroImageId))}">` : ''}
${isImageId(w.logoImageId) ? `<link rel="icon" href="${img(w.logoImageId)}">` : ''}
<meta name="theme-color" content="#0e0f11">
<link rel="stylesheet" href="/site/site.css">
<link rel="stylesheet" href="/theme.css">
<script type="application/ld+json">${json(ld)}</script>
<script type="application/json" id="site-t">${json(js)}</script>
<script src="/site/site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">${esc(t('site.skip'))}</a>
<header class="top">
  <div class="wrap bar">
    <a class="logo" href="/">${isImageId(w.logoImageId) ? `<img src="${img(w.logoImageId)}" alt="" width="40" height="40">` : ''}<span>${esc(gym)}</span></a>
    <button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav">${esc(t('site.menu'))}</button>
    <nav id="nav" aria-label="${esc(t('site.menu'))}">
      ${nav.map(([href, k]) => `<a href="${href}"${href === page ? ' aria-current="page"' : ''}>${esc(t(k))}</a>`).join('')}
      <a class="btn" href="/join"${page === '/join' ? ' aria-current="page"' : ''}>${esc(t('site.join'))}</a>
    </nav>
  </div>
</header>
<main id="main">${main}</main>
<footer class="foot"><div class="wrap">
  <p>${esc(t('site.copyright', { year: new Date().getUTCFullYear(), gym }))}</p>
</div></footer>
${wa ? `<a class="wa-float" href="${esc(waLink(t('site.waHello', { gym })))}" rel="noopener" target="_blank" aria-label="${esc(t('site.ctaWhatsApp'))}"><svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg></a>` : ''}
</body>
</html>`;
}

export function renderNotFound(d: SiteData): string {
  const t = (k: MessageKey) => translate(d.s.language, k);
  return renderPage('/', d).replace(/<main id="main">[\s\S]*<\/main>/, `<main id="main"><section class="wrap narrow"><h1>${esc(t('site.notFound'))}</h1><p><a class="btn" href="/">${esc(t('site.backHome'))}</a></p></section></main>`)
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
        return out(res, 200, 'application/xml; charset=utf-8', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${SITE_PAGES.map(p => `<url><loc>${esc(o + p)}</loc></url>`).join('')}</urlset>\n`);
      }
      if (!deps.configured) return out(res, 503, 'text/plain; charset=utf-8', 'The website is being set up.', 'no-store');
      const { store } = deps;

      const m = /^\/img\/([a-z0-9]{12})\.jpg$/.exec(path);
      if (m) {
        const pic = (await store.get<SiteImage>(`siteImages/${m[1]}`))?.data;
        const parts = pic ? /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(pic.dataUrl) : null;
        if (!parts) return out(res, 404, 'text/plain', 'not found', 'public, max-age=60');
        // An id is never reused, so the picture can be cached for a year.
        return out(res, 200, parts[1]!, Buffer.from(parts[2]!, 'base64'), 'public, max-age=31536000, immutable');
      }
      if (path === '/theme.css') return out(res, 200, 'text/css; charset=utf-8', themeCss((await getSettings(store)).brandColor));

      const [s, w, all] = await Promise.all([getSettings(store), getWebsite(store), listPlans(store)]);
      const d: SiteData = { s, w, plans: all.filter(p => p.active && p.visibleOnWebsite), origin: originOf(req) };
      if ((SITE_PAGES as readonly string[]).includes(path)) return out(res, 200, 'text/html; charset=utf-8', renderPage(path as Page, d, query));
      return out(res, 404, 'text/html; charset=utf-8', renderNotFound(d), 'public, max-age=0, s-maxage=60');
    } catch (e) {
      console.error('[site]', e);
      return out(res, 503, 'text/plain; charset=utf-8', 'Please try again in a minute.', 'no-store');
    }
  };
}
