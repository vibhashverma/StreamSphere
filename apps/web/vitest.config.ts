import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  esbuild: { jsx: 'automatic' },
  css: { postcss: {} },
  test: { environment: 'jsdom', include: ['tests/**/*.test.tsx'], testTimeout: 20000 },
});
