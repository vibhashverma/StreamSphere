/**
 * End-to-end tests against the running, seeded stack (`node scripts/stack.mjs`).
 * Uses installed Google Chrome: the open-source Chromium build cannot decode H.264.
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 90000,
  expect: { timeout: 20000 },
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:3600',
    channel: process.env.E2E_CHANNEL || 'chrome',
    screenshot: 'only-on-failure',
  },
});
