import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The admin is served at /app (the classic screens keep /, /gate and /m.html until phase 2).
export default defineConfig({
  base: '/app/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022' },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } }
});
