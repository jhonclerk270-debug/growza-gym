/** In-memory store and identity for tests and the local dev server. Never used on Vercel. */
import { randomBytes } from 'node:crypto';
import type { Identity } from './identity.js';
import type { Change, Doc, DocStore, QueryOpts, Write } from './store.js';

const clone = <T>(v: T): T => structuredClone(v);

export function memoryStore(seed: Record<string, object> = {}): DocStore & { dump(): Map<string, object> } {
  const docs = new Map<string, { data: object; v: number }>();
  for (const [p, d] of Object.entries(seed)) docs.set(p, { data: clone(d), v: 1 });
  const inColl = (path: string, coll: string) => path.startsWith(`${coll}/`) && path.split('/').length === coll.split('/').length + 1;
  const val = (o: object, f: string) => (o as Record<string, unknown>)[f];
  const test = (o: object, [f, op, v]: NonNullable<QueryOpts['where']>[number]) => {
    const x = val(o, f) as never;
    switch (op) {
      case '==': return x === v;
      case '>=': return x >= (v as never);
      case '>': return x > (v as never);
      case '<': return x < (v as never);
      case '<=': return x <= (v as never);
      case 'in': return (v as unknown[]).includes(x);
      case 'array-contains': return Array.isArray(x) && (x as unknown[]).includes(v);
    }
  };
  const apply = (writes: Write[]) => {
    for (const w of writes) if ('set' in w && w.ifMissing && docs.has(w.set)) throw Object.assign(new Error('exists'), { clash: true });
    for (const w of writes) {
      if ('del' in w) docs.delete(w.del);
      else docs.set(w.set, { data: clone(w.data), v: (docs.get(w.set)?.v ?? 0) + 1 });
    }
  };
  const store = {
    async get<T>(path: string): Promise<Doc<T> | null> {
      const d = docs.get(path);
      return d ? { id: path.split('/').pop() ?? '', data: clone(d.data) as T, updateTime: String(d.v) } : null;
    },
    async query<T>(coll: string, opts: QueryOpts = {}): Promise<Doc<T>[]> {
      let out = [...docs.entries()].filter(([p, d]) => inColl(p, coll) && (opts.where ?? []).every(w => test(d.data, w)))
        .map(([p, d]) => ({ id: p.split('/').pop() ?? '', data: clone(d.data) as T, updateTime: String(d.v) }));
      if (opts.orderBy) {
        const [f, dir] = opts.orderBy;
        out.sort((a, b) => { const x = val(a.data as object, f) as never, y = val(b.data as object, f) as never; return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'desc' ? -1 : 1); });
      }
      if (opts.limit) out = out.slice(0, opts.limit);
      return out;
    },
    async page<T>(coll: string, after: string, limit: number): Promise<Doc<T>[]> {
      return (await store.query<T>(coll)).filter(d => d.id > after).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, limit);
    },
    async set(path: string, data: object) { apply([{ set: path, data }]); },
    async create(path: string, data: object) { if (docs.has(path)) return false; apply([{ set: path, data }]); return true; },
    async del(path: string) { docs.delete(path); },
    async mutate<T, R>(path: string, fn: (cur: T | null) => Change<T, R> | Promise<Change<T, R>>) {
      const cur = docs.get(path);
      const out = await fn(cur ? clone(cur.data) as T : null);
      if (out.data) apply([{ set: path, data: out.data as object }, ...(out.also ?? [])]);
      return out.result;
    },
    async commit(writes: Write[]) { apply(writes); },
    dump: () => new Map([...docs.entries()].map(([p, d]) => [p, clone(d.data)]))
  };
  return store;
}

/** Fake Firebase Auth: keeps emails/passwords in memory and records "sent" emails. */
export function memoryIdentity(): Identity & { users: Map<string, { uid: string; password: string }>; sent: string[] } {
  const users = new Map<string, { uid: string; password: string }>();
  const sent: string[] = [];
  return {
    users, sent,
    async signIn(email, password) { const u = users.get(email.toLowerCase()); return u && u.password === password ? { uid: u.uid } : null; },
    async createUser(email, password) {
      const e = email.toLowerCase();
      if (users.has(e)) return 'exists';
      const uid = randomBytes(14).toString('hex');
      users.set(e, { uid, password });
      return { uid };
    },
    async sendReset(email) { if (users.has(email.toLowerCase())) sent.push(email.toLowerCase()); }
  };
}
