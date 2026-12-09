import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  use: {
    baseURL: process.env.APP_URL ?? 'http://localhost:8080',
    viewport: { width: 420, height: 900 },
    screenshot: 'only-on-failure',
  },
  reporter: [['list']],
});
