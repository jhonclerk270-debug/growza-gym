import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  // Old vanilla app (kept running until phase 2 replaces it) and build output are not linted.
  { ignores: ['dist', '**/dist', 'node_modules', 'js/**', 'api/_lib/**', 'api/*.js', 'scripts/check-setup.mjs', 'scripts/assemble.mjs'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': ['warn', { allow: ['error', 'warn'] }]
    }
  },
  {
    files: ['apps/**/*.tsx', 'apps/**/*.ts'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules }
  },
  { files: ['scripts/**/*.ts'], rules: { 'no-console': 'off' } },
  // The public website's small script (plain ES5, no build step).
  { files: ['site/**/*.js'], languageOptions: { sourceType: 'script', globals: globals.browser } }
);
