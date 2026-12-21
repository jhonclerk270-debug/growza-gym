/** A tiny document-store interface. Firestore (live) and memory (tests, local dev) both implement it. */

export interface Doc<T> { id: string; data: T; updateTime?: string }
export type Op = '==' | '>=' | '>' | '<' | '<=' | 'in' | 'array-contains';
export type Where = [field: string, op: Op, value: unknown];
export interface QueryOpts { where?: Where[]; orderBy?: [field: string, dir: 'asc' | 'desc']; limit?: number }
export type Write = { set: string; data: object; ifMissing?: boolean } | { del: string };
/** What a mutate callback returns: data null = write nothing. `also` is saved together with data: all of it or none. */
export interface Change<T, R> { data: T | null; result?: R; also?: Write[] }

export interface DocStore {
  get<T>(path: string): Promise<Doc<T> | null>;
  query<T>(collection: string, opts?: QueryOpts): Promise<Doc<T>[]>;
  /** Up to `limit` documents in id order, after the id `after` ('' = from the start). For backups. */
  page<T>(collection: string, after: string, limit: number): Promise<Doc<T>[]>;
  set(path: string, data: object): Promise<void>;
  /** Writes only if the document does not exist yet. false = it already existed. */
  create(path: string, data: object): Promise<boolean>;
  del(path: string): Promise<void>;
  /** Read-modify-write that retries when someone else changed the document in between. */
  mutate<T, R = undefined>(path: string, fn: (cur: T | null) => Change<T, R> | Promise<Change<T, R>>): Promise<R | undefined>;
  commit(writes: Write[]): Promise<void>;
}

export class StoreConfigError extends Error {}
export class StoreError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}
