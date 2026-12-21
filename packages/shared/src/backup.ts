/** The backup file the owner downloads (Admin → Backup) and scripts/restore.ts puts back. */
export const BACKUP_FORMAT = 'growza-gym-backup';
/** Everything a gym needs to start again, in the order it is put back. 'secure' holds only the "set up" mark, never a PIN. */
export const BACKUP_COLLECTIONS = [
  'settings', 'config', 'secure', 'branches', 'users', 'plans', 'promos', 'counters', 'members', 'memberLogins', 'memberRequests', 'payments', 'invoices',
  'leads', 'website', 'siteImages', 'memberPhotos', 'alerts', 'checkins', 'auditLogs'
] as const;
export type BackupCollection = (typeof BACKUP_COLLECTIONS)[number];
/** Not in the file: wrong-try counters, numbers the dashboard works out again, and the backup note itself. */
export const BACKUP_SKIPPED = ['limits', 'stats', 'backups'] as const;
/** These grow every day; a normal backup takes the last BACKUP_DAYS days of them. */
export const BACKUP_RECENT: readonly BackupCollection[] = ['alerts', 'checkins', 'auditLogs'];
export const BACKUP_DAYS = 90;
/** The dashboard reminds the owner when the last backup is older than this. */
export const BACKUP_REMIND_DAYS = 7;

export type BackupDocs = Record<string, Record<string, unknown>>;
export interface BackupFile {
  format: typeof BACKUP_FORMAT; version: 1; at: number; gym: string;
  /** true = all history; false = the last BACKUP_DAYS days of BACKUP_RECENT */
  full: boolean;
  /** Number of documents per collection, to notice a damaged file. */
  counts: Record<string, number>;
  data: Partial<Record<BackupCollection, BackupDocs>>;
}
export interface BackupNote { at: number; by: string; docs: number; full: boolean }

/** What is wrong with a file, or '' when it can be used. */
export function checkBackup(f: unknown): string {
  const b = f as BackupFile | null;
  if (!b || typeof b !== 'object' || b.format !== BACKUP_FORMAT) return 'This is not a gym backup file.';
  if (b.version !== 1) return `Unknown backup version ${String(b.version)}.`;
  if (!b.data || typeof b.data !== 'object' || !b.counts) return 'The file is damaged.';
  for (const c of BACKUP_COLLECTIONS) {
    const n = Object.keys(b.data[c] ?? {}).length;
    if (n !== b.counts[c]) return `The file is damaged: ${c} has ${n} records, expected ${String(b.counts[c])}.`;
  }
  const extra = Object.keys(b.data).find(c => !(BACKUP_COLLECTIONS as readonly string[]).includes(c));
  return extra ? `Unknown data in the file: ${extra}.` : '';
}
