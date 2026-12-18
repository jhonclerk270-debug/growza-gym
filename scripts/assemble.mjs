// Builds the folder Vercel serves (dist/): the classic screens as they are, plus the new admin under /app.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out);

for (const f of ['index.html', 'gate.html', 'm.html', 'js', 'css']) {
  const src = join(root, f);
  if (!existsSync(src)) throw new Error(`missing ${f}`);
  cpSync(src, join(out, f), { recursive: true });
}
const admin = join(root, 'apps', 'admin', 'dist');
if (!existsSync(join(admin, 'index.html'))) throw new Error('admin not built: run npm run build -w apps/admin');
cpSync(admin, join(out, 'app'), { recursive: true });
console.log('dist ready: classic screens + /app');
