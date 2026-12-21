/** Reads the gym's data page by page and saves it as one file on this device. */
import { BACKUP_COLLECTIONS, BACKUP_FORMAT, type BackupDocs, type BackupFile, type BackupNote, checkBackup } from '@gym/shared';
import { api } from './api';

export async function downloadBackup(gym: string, today: string, full: boolean, progress: (docs: number) => void): Promise<BackupNote> {
  const file: BackupFile = { format: BACKUP_FORMAT, version: 1, at: Date.now(), gym, full, counts: {}, data: {} };
  let total = 0;
  for (const c of BACKUP_COLLECTIONS) {
    const docs: BackupDocs = {};
    let after = '';
    do {
      const r = await api('backup.page', { collection: c, after, full });
      for (const [id, d] of r.docs) docs[id] = d;
      total += r.docs.length; progress(total);
      after = r.next;
    } while (after);
    file.data[c] = docs;
    file.counts[c] = Object.keys(docs).length;
  }
  const bad = checkBackup(file);
  if (bad) throw new Error(bad);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  a.download = `gym-backup-${gym.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gym'}-${today}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return (await api('backup.done', { docs: total, full })).last;
}
