/* Growza Gym server: request helpers, sign-in, wrong-PIN limits and the Firestore store for js/actions.js.
 *
 * Env (Vercel → Settings → Environment Variables):
 *   FIREBASE_PROJECT_ID, FIREBASE_WEB_API_KEY, SERVER_EMAIL, SERVER_PASSWORD  (see README)
 *   ADMIN_PIN        owner PIN, 4–8 digits
 *   SESSION_SECRET   32+ random characters (signs logins)
 *   QR_SECRET        32+ random characters (makes member card codes; changing it = every card must be re-sent)
 * Nothing set → /api/ping says live:false and the site runs as a browser demo.
 */
import crypto from 'node:crypto';
import '../../js/core.js';
import '../../js/actions.js';
import * as fs from './fs.js';

export const G = globalThis.G;
export { fs };

/* ---------- http ---------- */
export class HttpError extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
export const send = (res, status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
export async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 256 * 1024) throw new HttpError(413, 'Request too large.'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}
export const clientIp = req => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim().slice(0, 64);
export function handle(fn) {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'Use POST.');
      await fn(req, res, await readBody(req));
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...e.extra });
      if (e instanceof G.ActionError) return send(res, e.status, { error: e.message });
      console.error('[api]', e);
      if (e instanceof fs.ConfigError) return send(res, 503, { error: 'The gym’s server isn’t set up yet.' });
      return send(res, 503, { error: 'Could not reach the gym’s server. Please try again.' });
    }
  };
}

/* ---------- secrets ---------- */
const env = k => String(process.env[k] || '').trim();
export const configured = () => ['FIREBASE_PROJECT_ID', 'FIREBASE_WEB_API_KEY', 'SERVER_EMAIL', 'SERVER_PASSWORD', 'ADMIN_PIN'].every(k => env(k)) && env('SESSION_SECRET').length >= 32 && env('QR_SECRET').length >= 32;
export const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const secret = k => { const v = process.env[k] || ''; if (v.length < 32) throw new fs.ConfigError(`${k} missing`); return v; };
const hmac = (k, s) => crypto.createHmac('sha256', secret(k)).update(s).digest('hex');
export const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/* ---------- sessions ----------
   Signed token {exp, pv, role}. owner: pv = start of the PIN hash (a new ADMIN_PIN signs every phone out), 14 days.
   gate: pv = gate PIN version (a new gate PIN signs the gate tablet out), 90 days. */
const ownerPv = () => sha256('pin:' + env('ADMIN_PIN')).slice(0, 12);
export function signSession(pv, role) {
  const ttl = role === 'owner' ? 14 * 864e5 : 90 * 864e5;
  const p = Buffer.from(JSON.stringify({ exp: Date.now() + ttl, pv, role })).toString('base64url');
  return `${p}.${hmac('SESSION_SECRET', p)}`;
}
/** → 'owner' | 'gate' (an owner login also opens the gate screen) */
export async function requireSession(req, allowed) {
  const out = (m = 'Please sign in again.') => new HttpError(401, m, { signedOut: true });
  const t = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const [p, sig] = t.split('.');
  if (!p || !sig || !safeEq(sig, hmac('SESSION_SECRET', p))) throw out();
  let d; try { d = JSON.parse(Buffer.from(p, 'base64url').toString()); } catch { throw out(); }
  if (!(d.exp > Date.now())) throw out('Your login ended. Please sign in again.');
  if (!allowed.includes(d.role)) throw out();
  if (d.role === 'owner') { if (d.pv !== ownerPv()) throw out(); return 'owner'; }
  const g = await store.gate(10000);
  if (!g || !g.pin || d.pv !== `gate:${g.v}`) throw out('The owner made a new gate PIN. Please sign in with the new PIN.');
  return 'gate';
}

/** PIN sign-in with a wrong-PIN limit per network: 5 wrong = 15 minutes locked. */
export async function login(req, b, role) {
  const limPath = `limits/ip_${sha256(clientIp(req) + '|' + role).slice(0, 32)}`;
  const lim = await fs.get(limPath), now = Date.now();
  if (lim && lim.data.blockedUntilMs > now) throw new HttpError(429, `Too many wrong PINs. Try again in ${Math.ceil((lim.data.blockedUntilMs - now) / 60000)} minutes.`);
  const pin = String(b.pin || '');
  let ok = false, token = '';
  if (role === 'owner') {
    ok = /^\d{4,8}$/.test(pin) && safeEq(sha256('pin:' + pin), sha256('pin:' + env('ADMIN_PIN')));
    token = ok && signSession(ownerPv(), 'owner');
  } else {
    const g = await store.gate();
    if (!g || !g.pin) throw new HttpError(409, 'The gate screen has no PIN yet. The owner makes one in Admin → Settings → Gate screen.');
    ok = /^\d{6}$/.test(pin) && safeEq(sha256('g:' + pin), sha256('g:' + g.pin));
    token = ok && signSession(`gate:${g.v}`, 'gate');
  }
  if (!ok) {
    await fs.mutate(limPath, l => { const inWin = l && now - l.windowStartMs < 900000; let n = (inWin ? l.count : 0) + 1, until = 0; if (n >= 5) { until = now + 900000; n = 0; } return { data: { windowStartMs: inWin ? l.windowStartMs : now, count: n, blockedUntilMs: until } }; });
    throw new HttpError(401, 'Wrong PIN. Try again.');
  }
  if (lim) await fs.del(limPath);
  return { token, role };
}

/* ---------- Firestore store (see js/actions.js) ---------- */
const data = d => (d ? d.data : null);
export const store = {
  async settings() { const s = data(await fs.get('config/main', 10000)) || {}; return { ...G.DEFAULT_SETTINGS, ...s, tpl: { ...G.DEFAULT_TPL, ...(s.tpl || {}) } }; },
  setSettings: s => fs.set('config/main', s),
  async plans() { const p = data(await fs.get('config/plans', 10000)); return p && p.list && p.list.length ? p.list : G.DEFAULT_PLANS; },
  setPlans: list => fs.set('config/plans', { list }),
  members: (ttl = 0) => fs.list('members', ttl).then(l => l.map(d => d.data)),
  member: id => fs.get(`members/${id}`).then(data),
  findByKey: hash => fs.query('members', [['keyHash', '==', hash]]).then(l => (l[0] ? l[0].data : null)),
  createMembers: list => fs.commit(list.map(m => ({ set: `members/${m.id}`, data: m, exists: false }))),
  updateMember: (id, fn) => fs.mutate(`members/${id}`, fn),
  deleteMember: id => fs.del(`members/${id}`),
  addPayment: p => fs.set(`payments/${p.id}`, p),
  payments: month => fs.query('payments', [['month', '==', month]]).then(l => l.map(d => d.data).sort((a, b) => b.at - a.at)),
  checkin: c => fs.set(`checkins/${c.id}`, c),
  checkins: day => fs.query('checkins', [['day', '==', day]]).then(l => l.map(d => d.data).sort((a, b) => b.at - a.at)),
  /* security alerts: one per member per day; more scans the same day add to its count and open it again */
  alert: a => fs.mutate(`alerts/${a.id}`, cur => ({ data: cur
    ? { ...cur, at: a.at, color: a.color, key: a.key, text: a.text, fee: a.fee, how: a.how, count: (cur.count || 1) + 1, seen: false, paid: false }
    : { ...a, firstAt: a.at, count: 1, seen: false, paid: false } })),
  alerts: sinceDay => fs.query('alerts', [['day', '>=', sinceDay]]).then(l => l.map(d => d.data)),
  unseenAlerts: () => fs.query('alerts', [['seen', '==', false]]).then(l => l.map(d => d.data)),
  memberAlerts: id => fs.query('alerts', [['memberId', '==', id]]).then(l => l.map(d => d.data)),
  putAlerts: list => fs.commit(list.map(a => ({ set: `alerts/${a.id}`, data: a }))),
  gate: (ttl = 0) => fs.get('secure/gate', ttl).then(data),
  setGate: g => fs.set('secure/gate', g),
  /** Member card code: derived from QR_SECRET (never stored); only its hash is saved on the member. */
  tokenOf: (id, v) => hmac('QR_SECRET', `member:${id}:v${v}`).slice(0, 32),
  hashOf: token => sha256('card:' + token)
};
/* The gate's name search reads the member list; a few seconds of memory keeps a busy desk cheap. */
store.membersCached = () => store.members(20000);
