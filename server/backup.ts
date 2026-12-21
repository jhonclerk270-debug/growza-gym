/**
 * Backups. The owner's browser reads every collection page by page (a Vercel answer is limited to 4.5 MB) and saves one file.
 * PINs (secure/*) are never sent. Passwords are in Firebase Authentication and are not part of the data.
 * restoreBackup is only used by scripts/restore.ts, never by the website.
 */
import {
  type Action, addDays, BACKUP_COLLECTIONS, BACKUP_DAYS, BACKUP_RECENT, type BackupCollection, type BackupFile, type BackupNote, checkBackup, dayIn
} from '../packages/shared/src/index.js';
import { actorOf, type Def } from './def.js';
import { AppError } from './http.js';
import { audit, getSettings, MAIN_BRANCH } from './repo.js';
import type { DocStore, Write } from './store.js';

/** Pictures are big, so fewer at a time. */
const PAGE: Partial<Record<BackupCollection, number>> = { siteImages: 4, memberPhotos: 15 };
const pageSize = (c: BackupCollection) => PAGE[c] ?? 300;

export const BACKUP_OPS = {
  'backup.info': {
    perm: 'settings.edit',
    async run(ctx) { return { last: (await ctx.deps.store.get<BackupNote>('backups/last'))?.data ?? null }; }
  },

  'backup.page': {
    perm: 'settings.edit',
    async run(ctx, input) {
      const { store } = ctx.deps;
      const c = input.collection as BackupCollection;
      if (!BACKUP_COLLECTIONS.includes(c)) throw new AppError(400, 'validation.invalid', 'collection');
      let after = typeof input.after === 'string' ? input.after.slice(0, 200) : '';
      if (!after && input.full !== true && BACKUP_RECENT.includes(c)) {
        // The ids of these start with their day (or time), so older ones are skipped without reading them.
        const s = await getSettings(store);
        after = c === 'auditLogs' ? String(ctx.now - BACKUP_DAYS * 864e5) : addDays(dayIn(s.timeZone, ctx.now), -BACKUP_DAYS);
      }
      const size = pageSize(c), list = await store.page<Record<string, unknown>>(c, after, size);
      return {
        docs: list.filter(d => c !== 'secure' || d.id === 'setup').map(d => [d.id, d.data] as [string, Record<string, unknown>]),
        next: list.length === size ? list[list.length - 1]!.id : ''
      };
    }
  },

  /** Called after the file is saved: feeds the reminder, and the audit log shows who took the gym's data out. */
  'backup.done': {
    perm: 'settings.edit',
    async run(ctx, input, me) {
      const last: BackupNote = { at: ctx.now, by: me.name, docs: Math.max(0, Math.floor(Number(input.docs) || 0)), full: input.full === true };
      await ctx.deps.store.set('backups/last', last);
      await audit(ctx.deps.store, actorOf(me), { action: 'backup.download', targetType: 'settings', targetId: 'backup', branchId: MAIN_BRANCH, summary: `Backup downloaded (${last.docs} records)`, at: ctx.now });
      return { last };
    }
  }
} satisfies Partial<Record<Action, Def>>;

/* ---------- putting a file back ---------- */
export interface RestoreLine { collection: BackupCollection; inFile: number; missing: number; different: number; written: number }

/** The same content, whatever the order of the fields. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);

/**
 * Compares the file with the database and, with write: true, puts back what is missing. Records that are there but
 * different are only replaced with overwrite: true. Nothing is ever deleted.
 */
export async function restoreBackup(store: DocStore, file: BackupFile, opt: { write: boolean; overwrite: boolean }): Promise<RestoreLine[]> {
  const bad = checkBackup(file);
  if (bad) throw new Error(bad);
  const out: RestoreLine[] = [];
  for (const c of BACKUP_COLLECTIONS) {
    const docs = Object.entries(file.data[c] ?? {});
    const line: RestoreLine = { collection: c, inFile: docs.length, missing: 0, different: 0, written: 0 };
    const writes: Write[] = [];
    for (let i = 0; i < docs.length; i += 20) {
      await Promise.all(docs.slice(i, i + 20).map(async ([id, data]) => {
        const cur = await store.get<object>(`${c}/${id}`);
        if (!cur) { line.missing++; writes.push({ set: `${c}/${id}`, data, ifMissing: true }); }
        else if (canon(cur.data) !== canon(data)) { line.different++; if (opt.overwrite) writes.push({ set: `${c}/${id}`, data }); }
      }));
    }
    if (opt.write) {
      const size = Math.min(200, pageSize(c));
      for (let i = 0; i < writes.length; i += size) { const part = writes.slice(i, i + size); await store.commit(part); line.written += part.length; }
    }
    out.push(line);
  }
  return out;
}
