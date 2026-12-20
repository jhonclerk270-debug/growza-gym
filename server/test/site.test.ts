/** Phase 3A: the public website (rendering, escaping, only website plans), its pictures and trial requests. */
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { bmi, bmiBand, dailyCalories } from '../../packages/shared/src/index.js';
import type { Deps } from '../actions.js';
import { createHandler } from '../app.js';
import { memoryIdentity, memoryStore } from '../memory.js';
import { createSiteHandler, esc, themeCss } from '../site.js';

let store: ReturnType<typeof memoryStore>, identity: ReturnType<typeof memoryIdentity>, deps: Deps;
let api: ReturnType<typeof createHandler>, site: ReturnType<typeof createSiteHandler>;

beforeEach(() => {
  store = memoryStore();
  identity = memoryIdentity();
  deps = { store, identity, sessionSecret: 'x'.repeat(40), qrSecret: 'q'.repeat(40), adminPin: '482917', serverEmail: 'server@gym.app', configured: true };
  api = createHandler(() => deps);
  site = createSiteHandler(() => deps);
});

type Out = { status: number; json: Record<string, any>; cookie: string }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(action: string, body: object = {}, cookie = '', ip = '1.2.3.4'): Promise<Out> {
  const req = Object.assign(new PassThrough(), { method: 'POST', headers: { 'x-gym-app': '1', cookie }, socket: { remoteAddress: ip }, body: { action, ...body } });
  const out: Out = { status: 0, json: {}, cookie };
  const res = {
    statusCode: 0, headers: {} as Record<string, unknown>,
    setHeader(k: string, v: unknown) { this.headers[k.toLowerCase()] = v; },
    end(s: string) {
      out.status = this.statusCode; out.json = JSON.parse(s);
      const c = ((this.headers['set-cookie'] as string[] | undefined) ?? []).find(x => x.startsWith('gym_staff='));
      if (c) out.cookie = c.split(';')[0]!;
    }
  };
  await api(req as never, res as never);
  return out;
}
async function get(url: string) {
  const req = Object.assign(new PassThrough(), { method: 'GET', url, headers: { host: 'gym.example.com', 'x-forwarded-proto': 'https' }, socket: { remoteAddress: '9.9.9.9' } });
  const out = { status: 0, body: '' as string | Buffer, headers: {} as Record<string, unknown> };
  const res = {
    statusCode: 0,
    setHeader(k: string, v: unknown) { out.headers[k.toLowerCase()] = v; },
    end(b: string | Buffer) { out.status = this.statusCode; out.body = b; }
  };
  await site(req as never, res as never);
  return { ...out, text: String(out.body) };
}
async function owner() {
  const r = await call('auth.setup', { pin: '482917', name: 'Owner', email: 'owner@gym.com', password: 'longpassword1', gymName: 'Iron <Fit>', region: 'pk' });
  expect(r.status).toBe(200);
  return r.cookie;
}
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 0xff, 0xd9]).toString('base64')}`;
const lead = { name: 'Ali Khan', phone: '0300 1234567', email: '', interest: 'Monthly', message: 'Evening timing?', website: '', elapsed: 8000 };

describe('website pages', () => {
  it('renders every page, escapes text and shows only active website plans', async () => {
    const c = await owner();
    await call('plans.save', { name: 'Shown <b>Plan</b>', unit: 'months', length: '1', price: '3000', admissionFee: '500', type: 'regular', hours: '', description: '', visibleOnWebsite: true, active: true }, c);
    await call('plans.save', { name: 'Hidden plan', unit: 'months', length: '3', price: '8000', admissionFee: '0', type: 'regular', hours: '', description: '', visibleOnWebsite: false, active: true }, c);
    const saved = await call('website.save', { heroTitle: '<script>alert(1)</script>', heroText: 'Train "hard"', about: 'Line one\n\nLine two', facilities: ['AC'], mapUrl: 'https://maps.app.goo.gl/abc' }, c);
    expect(saved.status).toBe(200);

    const home = await get('/api/site?p=/');
    expect(home.status).toBe(200);
    expect(home.headers['cache-control']).toContain('s-maxage');
    expect(home.text).not.toContain('<script>alert');
    expect(home.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(home.text).toContain('Iron &lt;Fit&gt;');
    expect(home.text).not.toMatch(/style="/); // the CSP forbids inline styles
    expect(home.text).not.toContain('Hidden plan');
    expect(home.text).toContain('https://maps.app.goo.gl/abc');
    const plans = (await get('/plans')).text;
    expect(plans).toContain('Shown &lt;b&gt;Plan&lt;/b&gt;'); // home shows the first 3 only
    expect(plans).not.toContain('Hidden plan');
    for (const p of ['/gallery', '/tools', '/contact']) expect((await get(`/api/site?p=${p}`)).status).toBe(200);
    expect((await get('/api/site?p=/nope')).status).toBe(404);
    // privacy page: the standard text until the owner writes one (escaped, "# " lines become headings)
    expect((await get('/privacy')).text).toContain('What we collect');
    await call('website.save', { privacyText: '# Our rules\n\n<b>No spam</b> ever' }, c);
    const priv = (await get('/privacy')).text;
    expect(priv).toContain('<h3>Our rules</h3>');
    expect(priv).toContain('&lt;b&gt;No spam&lt;/b&gt; ever');
    expect(priv).not.toContain('What we collect');
    expect((await get('/')).text).toContain('href="/privacy"');
    expect((await get('/sitemap.xml')).text).toContain('/privacy</loc>');
    expect((await get('/robots.txt')).text).toContain('Disallow: /app/');
    expect((await get('/sitemap.xml')).text).toContain('<loc>https://gym.example.com/plans</loc>');
  });

  it('shows sample content until the first save, has the trial form and map on the home page, and sends /join there', async () => {
    await owner();
    const home = (await get('/')).text;
    expect(home).toContain('/site/sample/hero.jpg');
    expect(home).toContain('Sample review'); // never passed off as a real review
    expect(home).toContain('id="trial"');
    expect(home).toContain('https://www.google.com/maps?q=');
    const j = await get('/api/site?p=/join&plan=p123');
    expect(j.status).toBe(301);
    expect(j.headers.location).toBe('/?plan=p123#join');
    expect((await get('/sitemap.xml')).text).not.toContain('/join');
  });

  it('refuses non-https map links and unknown pictures', async () => {
    const c = await owner();
    expect((await call('website.save', { mapUrl: 'javascript:alert(1)' }, c)).json.code).toBe('validation.url');
    expect((await call('website.save', { mapUrl: 'http://maps.google.com' }, c)).json.code).toBe('validation.url');
    expect((await call('website.save', { heroImageId: 'abcdefabcdef' }, c)).status).toBe(400);
  });

  it('stores pictures, serves them with a long cache and removes ones taken off the site', async () => {
    const c = await owner();
    expect((await call('website.image', { dataUrl: 'data:text/html;base64,PGgxPg==' }, c)).status).toBe(400);
    expect((await call('website.image', { dataUrl: 'data:image/jpeg;base64,PGgxPg==' }, c)).status).toBe(400); // not really a JPEG
    const id = (await call('website.image', { dataUrl: JPEG }, c)).json.id as string;
    expect(id).toMatch(/^[a-z0-9]{12}$/);
    expect((await call('website.save', { heroImageId: id }, c)).status).toBe(200);
    const pic = await get(`/img/${id}.jpg`);
    expect(pic.status).toBe(200);
    expect(pic.headers['content-type']).toBe('image/jpeg');
    expect(pic.headers['cache-control']).toContain('immutable');
    await call('website.save', { heroImageId: '' }, c);
    expect(store.dump().has(`siteImages/${id}`)).toBe(false);
    expect((await get(`/img/${id}.jpg`)).status).toBe(404);
  });

  it('only owner/manager edit the website; anyone can read the theme', async () => {
    expect((await call('website.save', {})).status).toBe(401);
    expect((await call('website.image', { dataUrl: JPEG })).status).toBe(401);
    expect(themeCss('#ffffff')).toContain('--brand-ink:#111');
    expect(themeCss('#102030')).toContain('--brand-ink:#fff');
    expect(themeCss('red;}body{display:none')).toContain('--brand:#ff4d1f');
    expect(themeCss('#c8f031')).toContain('--brand:#ff4d1f'); // the admin's factory colour → the website's own orange
    expect(esc(`<a href="x">'`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;');
  });
});

describe('trial requests', () => {
  it('saves a request, ignores bots and limits one network', async () => {
    const c = await owner();
    expect((await call('site.lead', { ...lead, elapsed: 500 })).json.code).toBe('validation.tooFast');
    expect((await call('site.lead', { ...lead, website: 'spam.com' })).json).toEqual({ ok: true }); // honeypot: pretend
    expect((await call('site.lead', lead)).json).toEqual({ ok: true });
    const list = (await call('leads.list', {}, c)).json.leads as { id: string; name: string; stage: string }[];
    expect(list.map(l => l.name)).toEqual(['Ali Khan']);
    expect(list[0]!.stage).toBe('new');
    for (let i = 0; i < 4; i++) await call('site.lead', lead, '', '5.5.5.5');
    expect((await call('site.lead', lead, '', '5.5.5.5')).status).toBe(200); // 5th still ok
    expect((await call('site.lead', lead, '', '5.5.5.5')).json.code).toBe('auth.locked');
  });

  it('staff with leads rights update and delete; the form can be turned off', async () => {
    const c = await owner();
    await call('site.lead', lead);
    const id = ((await call('leads.list', {}, c)).json.leads as { id: string }[])[0]!.id;
    expect((await call('leads.list')).status).toBe(401);
    const up = await call('leads.update', { id, stage: 'contacted', note: 'Coming Monday' }, c);
    expect(up.json.lead).toMatchObject({ stage: 'contacted', note: 'Coming Monday' });
    expect((await call('leads.update', { id, stage: 'weird', note: '' }, c)).status).toBe(400);
    expect((await call('leads.delete', { id }, c)).json).toEqual({ ok: true });
    expect((await call('leads.list', {}, c)).json.leads).toEqual([]);
    await call('website.save', { trialOn: false }, c);
    expect((await call('site.lead', lead, '', '7.7.7.7')).status).toBe(403);
  });
});

describe('website tools', () => {
  it('BMI and calories', () => {
    expect(bmi(175, 70)).toBe(22.9);
    expect(bmiBand(22.9)).toBe('normal');
    expect(bmiBand(31)).toBe('obese');
    expect(bmi(10, 70)).toBe(0);
    expect(dailyCalories({ sex: 'male', age: 30, heightCm: 175, weightKg: 70, activity: 'moderate' })).toBe(2560);
    expect(dailyCalories({ sex: 'female', age: 5, heightCm: 160, weightKg: 55, activity: 'low' })).toBe(0);
  });
});
