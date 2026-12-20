// Builds the folder Vercel serves (dist/): the classic screens (index.html becomes /admin), the website's css/js (/site) and the new admin (/app).
// There is no dist/index.html on purpose: / is the public website, rendered by api/site.ts (see vercel.json).
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out);

for (const [f, to = f] of [['index.html', 'admin.html'], ['gate.html'], ['m.html'], ['js'], ['css'], ['site']]) {
  const src = join(root, f);
  if (!existsSync(src)) throw new Error(`missing ${f}`);
  cpSync(src, join(out, to), { recursive: true });
}
const admin = join(root, 'apps', 'admin', 'dist');
if (!existsSync(join(admin, 'index.html'))) throw new Error('admin not built: run npm run build -w apps/admin');
cpSync(admin, join(out, 'app'), { recursive: true });
console.log('dist ready: classic screens (/admin, /gate, /m.html) + /site + /app');
