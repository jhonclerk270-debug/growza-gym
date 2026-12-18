import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/shared/test/**/*.test.ts', 'server/test/**/*.test.ts'],
    environment: 'node'
  }
});
