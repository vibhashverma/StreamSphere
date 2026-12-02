import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    fileParallelism: false, // the files share one test database
    testTimeout: 30000,
    hookTimeout: 60000,
    env: { LOG_SILENT: '1' },
  },
});
