/**
 * Firestore over REST for the Vercel functions (same approach as the classic api/_lib/fs.js).
 * The server signs in as its own Firebase Auth user; firestore.rules allow only that user.
 * Env: FIREBASE_PROJECT_ID, FIREBASE_WEB_API_KEY, SERVER_EMAIL, SERVER_PASSWORD
 */
import { type Change, type Doc, type DocStore, type QueryOpts, StoreConfigError, StoreError, type Write } from './store.js';

type Json = Record<string, unknown>;
type FsValue = Record<string, unknown>;

export interface FirestoreConfig { projectId: string; apiKey: string; email: string; password: string }

export function firestoreStore(cfg: FirestoreConfig): DocStore {
  const root = `projects/${cfg.projectId}/databases/(default)`;
  const base = `https://firestore.googleapis.com/v1/${root}/documents`;
  const docName = (path: string) => `${root}/documents/${path}`;
  let cached: { token: string; exp: number } | null = null;

  async function token(): Promise<string> {
    if (cached && cached.exp - 300_000 > Date.now()) return cached.token;
    if (!cfg.projectId || !cfg.apiKey || !cfg.email || !cfg.password) throw new StoreConfigError('Server is missing its Firebase settings.');
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg.apiKey)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cfg.email, password: cfg.password, returnSecureToken: true })
    });
    const d = (await r.json().catch(() => ({}))) as { idToken?: string; expiresIn?: string; error?: { message?: string } };
    if (!r.ok || !d.idToken) throw new StoreConfigError(`Server sign-in failed (${r.status} ${d.error?.message ?? ''})`);
    cached = { token: d.idToken, exp: Date.now() + Number(d.expiresIn ?? 3600) * 1000 };
    return cached.token;
  }

  async function call<T>(method: string, url: string, body?: unknown): Promise<T | null> {
    const r = await fetch(url, { method, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 404 && method === 'GET') return null;
    const d = (await r.json().catch(() => ({}))) as T & { error?: { message?: string; status?: string } };
    if (!r.ok) throw new StoreError(d.error?.message ?? `Firestore ${r.status}`, r.status, d.error?.status);
    return d;
  }

  const enc = (v: unknown): FsValue => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'string') return { stringValue: v };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isFinite(v) ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : { nullValue: null };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
    if (typeof v === 'object') return { mapValue: { fields: encFields(v as Json) } };
    return { nullValue: null };
  };
  const encFields = (o: Json) => { const f: Json = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined) f[k] = enc(v); return f; };
  const dec = (v: FsValue): unknown => {
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('nullValue' in v) return null;
    if ('timestampValue' in v) return Date.parse(String(v.timestampValue));
    if ('arrayValue' in v) return (((v.arrayValue as { values?: FsValue[] }).values) ?? []).map(dec);
    if ('mapValue' in v) return decFields((v.mapValue as { fields?: Record<string, FsValue> }).fields ?? {});
    return null;
  };
  const decFields = (f: Record<string, FsValue>) => { const o: Json = {}; for (const [k, v] of Object.entries(f)) o[k] = dec(v); return o; };
  interface RawDoc { name: string; fields?: Record<string, FsValue>; updateTime: string }
  const fromDoc = <T>(d: RawDoc): Doc<T> => ({ id: d.name.split('/').pop() ?? '', data: decFields(d.fields ?? {}) as T, updateTime: d.updateTime });

  const OPS = { '==': 'EQUAL', '>=': 'GREATER_THAN_OR_EQUAL', '>': 'GREATER_THAN', '<': 'LESS_THAN', '<=': 'LESS_THAN_OR_EQUAL', in: 'IN', 'array-contains': 'ARRAY_CONTAINS' } as const;

  async function commitRaw(writes: (Write & { updateTime?: string })[]) {
    const w = writes.map(x => 'del' in x ? { delete: docName(x.del) } : {
      update: { name: docName(x.set), fields: encFields(x.data as Json) },
      ...(x.ifMissing ? { currentDocument: { exists: false } } : x.updateTime ? { currentDocument: { updateTime: x.updateTime } } : {})
    });
    await call('POST', `https://firestore.googleapis.com/v1/${root}/documents:commit`, { writes: w });
  }
  const clash = (e: unknown) => e instanceof StoreError && (e.code === 'FAILED_PRECONDITION' || e.code === 'ALREADY_EXISTS' || e.code === 'ABORTED' || e.status === 409);

  const store: DocStore = {
    async get<T>(path: string) { const d = await call<RawDoc>('GET', `${base}/${path}`); return d ? fromDoc<T>(d) : null; },
    async query<T>(collection: string, opts: QueryOpts = {}) {
      const filters = (opts.where ?? []).map(([field, op, value]) => ({ fieldFilter: { field: { fieldPath: field }, op: OPS[op], value: enc(value) } }));
      const sq: Json = { from: [{ collectionId: collection }] };
      if (filters.length) sq.where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } };
      if (opts.orderBy) sq.orderBy = [{ field: { fieldPath: opts.orderBy[0] }, direction: opts.orderBy[1] === 'desc' ? 'DESCENDING' : 'ASCENDING' }];
      if (opts.limit) sq.limit = opts.limit;
      const d = await call<{ document?: RawDoc }[]>('POST', `${base}:runQuery`, { structuredQuery: sq });
      return (d ?? []).filter(x => x.document).map(x => fromDoc<T>(x.document as RawDoc));
    },
    async page<T>(collection: string, after: string, limit: number) {
      const sq: Json = { from: [{ collectionId: collection }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit };
      if (after) sq.startAt = { before: false, values: [{ referenceValue: docName(`${collection}/${after}`) }] };
      const d = await call<{ document?: RawDoc }[]>('POST', `${base}:runQuery`, { structuredQuery: sq });
      return (d ?? []).filter(x => x.document).map(x => fromDoc<T>(x.document as RawDoc));
    },
    set: (path, data) => commitRaw([{ set: path, data }]),
    async create(path, data) {
      try { await commitRaw([{ set: path, data, ifMissing: true }]); return true; } catch (e) { if (clash(e)) return false; throw e; }
    },
    del: path => commitRaw([{ del: path }]),
    async mutate<T, R>(path: string, fn: (cur: T | null) => Change<T, R> | Promise<Change<T, R>>) {
      for (let i = 0; i < 5; i++) {
        const cur = await store.get<T>(path);
        const out = await fn(cur ? cur.data : null);
        if (!out.data) return out.result;
        try {
          await commitRaw([cur ? { set: path, data: out.data as object, updateTime: cur.updateTime } : { set: path, data: out.data as object, ifMissing: true }, ...(out.also ?? [])]);
          return out.result;
        } catch (e) { if (clash(e)) continue; throw e; }
      }
      throw new StoreError('Busy, please try again.', 409, 'ABORTED');
    },
    commit: writes => commitRaw(writes)
  };
  return store;
}
