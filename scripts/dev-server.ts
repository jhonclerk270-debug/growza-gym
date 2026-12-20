/**
 * Local test server on http://localhost:8787 — POST /api/app with an in-memory database
 * (nothing touches the real Firebase). Also serves dist/ so the built admin works at /app.
 * Run `npm run dev:admin` beside it for hot reload on :5173.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { createHandler } from '../server/app.js';
import { memoryIdentity, memoryStore } from '../server/memory.js';
import { createPortalHandler } from '../server/portal.js';
import { createSiteHandler } from '../server/site.js';

const pin = String(100000 + (randomBytes(4).readUInt32BE() % 900000));
const identity = memoryIdentity();
identity.users.set('server@local.test', { uid: 'serveruid000', password: 'x' });
// No real email here: a "set your password" link instead sets this test password and says so in the log.
const DEV_PASSWORD = 'member-pass-123';
identity.sendReset = async email => { const u = identity.users.get(email.toLowerCase()); if (u) { u.password = DEV_PASSWORD; console.log(`[dev] password for ${email} is now ${DEV_PASSWORD}`); } };
// One store for the whole run (createHandler calls getDeps on every request).
const deps = { store: memoryStore(), identity, sessionSecret: randomBytes(32).toString('hex'), qrSecret: randomBytes(32).toString('hex'), adminPin: pin, serverEmail: 'server@local.test', configured: true };
const api = createHandler(() => deps);
const site = createSiteHandler(() => deps);
const portal = createPortalHandler(() => deps);
const SITE = /^\/(plans|gallery|tools|contact|join|privacy|sitemap\.xml|robots\.txt|theme\.css|img\/[a-z0-9]{12}\.jpg)?\/?$/;

const dist = join(import.meta.dirname, '..', 'dist');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  // Browsers accept "Secure" cookies on http://localhost, so sign-in works here too.
  if (url.pathname === '/api/app') return void api(req, res);
  if (url.pathname === '/api/portal') return void portal(req, res);
  if (SITE.test(url.pathname)) return void site(req, res); // the website (vercel.json rewrites these to api/site)
  if (url.pathname === '/checkin') url.pathname = '/app/checkin.html'; // same as the vercel.json rewrites
  if (/^\/reception(\/|$)/.test(url.pathname)) url.pathname = '/app/desk.html';
  if (/^\/me(\/|$)/.test(url.pathname)) url.pathname = '/app/me.html';
  if (url.pathname === '/admin') url.pathname = '/admin.html';
  let file = normalize(join(dist, decodeURIComponent(url.pathname)));
  if (!file.startsWith(dist)) { res.statusCode = 403; return res.end(); }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file) && url.pathname.startsWith('/app')) file = join(dist, 'app', 'index.html');
  if (!existsSync(file)) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
  res.end(readFileSync(file));
}).listen(8787, () => console.log(`dev api on http://localhost:8787  (in-memory data; setup PIN for this run: ${pin})`));
