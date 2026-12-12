/* Checks that this gym's Firebase is connected correctly. Prints only OK / problems, never the secrets.
 *   node scripts/check-setup.mjs            (reads .env.local in this folder)
 *   vercel env pull .env.local  first, to test the settings that are on Vercel.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, process.argv[2] || '.env.local');
if (!existsSync(envFile)) { console.log(`✗ ${envFile} not found. Copy .env.example to .env.local and fill it in (or run: vercel env pull .env.local).`); process.exit(1); }
for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/); if (!m) continue;
  let v = m[2]; if (/^".*"$|^'.*'$/.test(v)) v = v.slice(1, -1);
  if (!(m[1] in process.env)) process.env[m[1]] = v;
}
let bad = 0;
const ok = t => console.log('✓ ' + t), no = t => { bad++; console.log('✗ ' + t); };
const has = k => String(process.env[k] || '').trim();
for (const k of ['FIREBASE_PROJECT_ID', 'FIREBASE_WEB_API_KEY', 'SERVER_EMAIL', 'SERVER_PASSWORD']) has(k) ? ok(`${k} is set`) : no(`${k} is missing`);
/^\d{4,8}$/.test(has('ADMIN_PIN')) ? ok('ADMIN_PIN is 4–8 digits') : no('ADMIN_PIN must be 4–8 digits');
for (const k of ['SESSION_SECRET', 'QR_SECRET']) has(k).length >= 32 ? ok(`${k} is long enough`) : no(`${k} must be 32+ characters`);
if (has('SESSION_SECRET') && has('SESSION_SECRET') === has('QR_SECRET')) no('SESSION_SECRET and QR_SECRET must be different');
if (bad) { console.log(`\n${bad} problem(s). Fix them, then run this again.`); process.exit(1); }

const fs = await import('../api/_lib/fs.js');
try {
  const path = 'setupCheck/ping', at = Date.now();
  await fs.set(path, { at });
  ok('server user signed in and wrote to Firestore');
  const d = await fs.get(path);
  d && d.data.at === at ? ok('read it back') : no('could not read the test document back');
  await fs.del(path);
  ok('deleted the test document');
} catch (e) {
  const msg = String(e && e.message || e);
  if (/sign-in failed/i.test(msg)) no(`server sign-in failed — check SERVER_EMAIL / SERVER_PASSWORD, FIREBASE_WEB_API_KEY, and that Email/Password sign-in is turned on (${msg.replace(/.*\(/, '(')})`);
  else if (/PERMISSION_DENIED|403/i.test(msg)) no('Firestore said no — deploy firebase/firestore.rules with the server user’s UID in place of SERVER_UID');
  else if (/NOT_FOUND|404/i.test(msg)) no('Firestore not found — turn on Firestore in this Firebase project, and check FIREBASE_PROJECT_ID');
  else no('Firestore check failed: ' + msg);
}
const rules = readFileSync(join(root, 'firebase/firestore.rules'), 'utf8');
/SERVER_UID/.test(rules) ? no('firebase/firestore.rules still has SERVER_UID — put the server user’s UID there and deploy the rules') : ok('rules file has a UID');
console.log(bad ? `\n${bad} problem(s).` : '\nAll good — this gym is connected. Deploy with: vercel --prod');
process.exit(bad ? 1 : 0);
