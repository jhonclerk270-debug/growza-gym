/**
 * Puts a downloaded backup back into Firestore.
 *   npx tsx scripts/restore.ts <backup.json> --env <file>               only compares, changes nothing
 *   npx tsx scripts/restore.ts <backup.json> --env <file> --write       adds the records that are missing
 *   ... --write --overwrite                                            also replaces records that differ
 * <file> has the same names as .env.example. It is always given by hand, so a run never hits a gym by accident.
 * Nothing is ever deleted. Take a fresh backup before using --write.
 */
import { readFileSync } from 'node:fs';
import { type BackupFile, checkBackup } from '../packages/shared/src/index.js';
import { restoreBackup } from '../server/backup.js';
import { firestoreStore } from '../server/firestore.js';

const args = process.argv.slice(2), has = (f: string) => args.includes(f);
const envAt = args.indexOf('--env'), envFile = envAt >= 0 ? args[envAt + 1] : undefined;
const path = args.find((a, i) => !a.startsWith('--') && (envAt < 0 || i !== envAt + 1));
if (!path || !envFile) { console.log('Use: npx tsx scripts/restore.ts <backup.json> --env <file> [--write] [--overwrite]'); process.exit(1); }

const env: Record<string, string> = {};
for (const l of readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m) env[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, '$2'); }
const file = JSON.parse(readFileSync(path, 'utf8')) as BackupFile;
const bad = checkBackup(file);
if (bad) { console.log(bad); process.exit(1); }

console.log(`Backup of "${file.gym}" from ${new Date(file.at).toISOString()}${file.full ? '' : ' (last 90 days of attendance, alerts and audit log)'}`);
console.log(`Into Firebase project: ${env.FIREBASE_PROJECT_ID ?? '?'}  ${has('--write') ? (has('--overwrite') ? 'WRITE + OVERWRITE' : 'WRITE missing records') : 'compare only'}`);
const store = firestoreStore({ projectId: env.FIREBASE_PROJECT_ID ?? '', apiKey: env.FIREBASE_WEB_API_KEY ?? '', email: env.SERVER_EMAIL ?? '', password: env.SERVER_PASSWORD ?? '' });
console.table(await restoreBackup(store, file, { write: has('--write'), overwrite: has('--overwrite') }));
if (!has('--write')) console.log('Nothing was changed. Add --write to put the missing records back.');
