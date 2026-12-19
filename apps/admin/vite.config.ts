import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Two pages: the admin (/app, index.html) and the check-in screen (/checkin → /app/checkin.html).
export default defineConfig({
  base: '/app/',
  plugins: [react()],
  build: {
    outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022',
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), checkin: fileURLToPath(new URL('./checkin.html', import.meta.url)) } }
  },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } }
});
