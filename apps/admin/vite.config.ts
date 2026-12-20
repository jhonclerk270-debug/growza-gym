import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Three pages: the admin (/app, index.html), the check-in screen (/checkin → /app/checkin.html)
// the counter screen (/reception → /app/desk.html) and the member app (/me → /app/me.html).
export default defineConfig({
  base: '/app/',
  plugins: [react()],
  build: {
    outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022',
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), checkin: fileURLToPath(new URL('./checkin.html', import.meta.url)), desk: fileURLToPath(new URL('./desk.html', import.meta.url)), me: fileURLToPath(new URL('./me.html', import.meta.url)) } }
  },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } }
});
