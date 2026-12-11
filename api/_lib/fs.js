/* Minimal Firestore REST client for the Vercel functions.
 * The server signs in as its own Firebase Auth user (no service-account key needed), the same
 * approach as the Halcyon café app. firestore.rules give ONLY that user access to the database.
 *
 * Env: FIREBASE_PROJECT_ID, FIREBASE_WEB_API_KEY, SERVER_EMAIL, SERVER_PASSWORD
 */
export class ConfigError extends Error {}
export class FsError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }

const env = k => (process.env[k] || '').trim();
const pid = () => env('FIREBASE_PROJECT_ID');
const root = () => `projects/${pid()}/databases/(default)`;
const base = () => `https://firestore.googleapis.com/v1/${root()}/documents`;
export const docName = path => `${root()}/documents/${path}`;

let cached = null;
async function token() {
  if (cached && cached.exp - 300000 > Date.now()) return cached.token;
  const key = env('FIREBASE_WEB_API_KEY'), email = env('SERVER_EMAIL'), password = process.env.SERVER_PASSWORD || '';
  if (!pid() || !key || !email || !password) throw new ConfigError('Server is missing its Firebase settings.');
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.idToken) throw new ConfigError(`Server sign-in failed (${r.status} ${d.error?.message || ''})`);
  cached = { token: d.idToken, exp: Date.now() + Number(d.expiresIn || 3600) * 1000 };
  return cached.token;
}

async function call(method, url, body) {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 404 && method === 'GET') return null;
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new FsError(d.error?.message || `Firestore ${r.status}`, r.status, d.error?.status);
  return d;
}

/* ---------- value encoding ---------- */
const enc = v => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : { nullValue: null };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  if (typeof v === 'object') return { mapValue: { fields: encFields(v) } };
  return { nullValue: null };
};
const encFields = o => { const f = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined) f[k] = enc(v); return f; };
const dec = v => {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return Date.parse(v.timestampValue);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue.fields || {});
  return null;
};
const decFields = f => { const o = {}; for (const [k, v] of Object.entries(f || {})) o[k] = dec(v); return o; };
const fromDoc = d => ({ id: d.name.split('/').pop(), data: decFields(d.fields), updateTime: d.updateTime });

/* ---------- short memory cache ----------
   A warm server instance answers many requests; reads that rarely change (PINs, menu, settings)
   are kept for a few seconds. Writes from this instance clear the cache for that collection at once. */
const memo = new Map();
const coll = path => String(path).split('/')[0];
export async function remember(key, ttl, fn) {
  const m = memo.get(key);
  if (ttl > 0 && m && Date.now() - m.at < ttl) return m.v;
  const v = await fn(); memo.set(key, { at: Date.now(), v }); return v;
}
const forget = colls => { for (const k of [...memo.keys()]) if (colls.has(k.split('|')[0])) memo.delete(k); };

/* ---------- reads ---------- */
const getNow = async path => { const d = await call('GET', `${base()}/${path}`); return d ? fromDoc(d) : null; };
/** ttl (ms) > 0 allows an answer up to that old from this instance's memory */
export const get = (path, ttl = 0) => ttl > 0 ? remember(`${coll(path)}|get|${path}`, ttl, () => getNow(path)) : getNow(path);
export async function getMany(paths) {
  if (!paths.length) return new Map();
  const d = await call('POST', `https://firestore.googleapis.com/v1/${root()}/documents:batchGet`, { documents: paths.map(docName) });
  const out = new Map(paths.map(p => [p, null]));
  for (const x of d) if (x.found) { const p = x.found.name.split('/documents/')[1]; out.set(p, fromDoc(x.found)); }
  return out;
}
export const list = (collection, ttl = 0) => ttl > 0 ? remember(`${collection}|list`, ttl, () => listNow(collection)) : listNow(collection);
async function listNow(collection) {
  const docs = []; let page = '';
  do {
    const d = await call('GET', `${base()}/${collection}?pageSize=300${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
    (d && d.documents || []).forEach(x => docs.push(fromDoc(x)));
    page = d && d.nextPageToken;
  } while (page);
  return docs;
}

/** Only the documents that match; each one costs one read (an empty answer costs one).
    where: [[field, '==' | '>=' | '>' | '<' | 'in', value], ...] */
const OPS = { '==': 'EQUAL', '>=': 'GREATER_THAN_OR_EQUAL', '>': 'GREATER_THAN', '<': 'LESS_THAN', in: 'IN' };
export async function query(collection, where = []) {
  const f = where.map(([field, op, value]) => ({ fieldFilter: { field: { fieldPath: field }, op: OPS[op], value: enc(value) } }));
  const sq = { from: [{ collectionId: collection }] };
  if (f.length) sq.where = f.length === 1 ? f[0] : { compositeFilter: { op: 'AND', filters: f } };
  const d = await call('POST', `${base()}:runQuery`, { structuredQuery: sq });
  return (d || []).filter(x => x.document).map(x => fromDoc(x.document));
}

/* ---------- writes (atomic batch) ----------
   write: {set: path, data, exists?: false, updateTime?}  |  {del: path} */
export async function commit(writes) {
  const w = writes.map(x => x.del ? { delete: docName(x.del) } : {
    update: { name: docName(x.set), fields: encFields(x.data) },
    ...(x.exists === false ? { currentDocument: { exists: false } } : x.updateTime ? { currentDocument: { updateTime: x.updateTime } } : {})
  });
  const out = await call("POST", `https://firestore.googleapis.com/v1/${root()}/documents:commit`, { writes: w });
  forget(new Set(writes.map(x => coll(x.del || x.set))));
  return out;
}
export const set = (path, data) => commit([{ set: path, data }]);
export const del = path => commit([{ del: path }]);

/** Read-modify-write with an optimistic lock (retries when another request changed the doc). */
export async function mutate(path, fn, extraWrites = () => []) {
  for (let i = 0; i < 5; i++) {
    const cur = await get(path);
    const out = await fn(cur ? cur.data : null); // fn may be async
    if (!out || !out.data) return out ? out.result : undefined;
    try {
      await commit([{ set: path, data: out.data, ...(cur ? { updateTime: cur.updateTime } : { exists: false }) }, ...extraWrites(out)]);
      return out.result;
    } catch (e) {
      if (e instanceof FsError && (e.code === 'FAILED_PRECONDITION' || e.code === 'ALREADY_EXISTS' || e.code === 'ABORTED' || e.status === 409)) continue;
      throw e;
    }
  }
  throw new FsError('Busy, please try again.', 409, 'ABORTED');
}
