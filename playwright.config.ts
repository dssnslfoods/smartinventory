import { defineConfig, devices } from '@playwright/test';

// E2E runs against a throwaway local backend (e2e/backend.mjs), never a real
// Supabase project: the VITE_* values below override every .env file.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { actionTimeout: 10_000, navigationTimeout: 15_000, baseURL: 'http://127.0.0.1:5199', locale: 'th-TH', timezoneId: 'Asia/Bangkok', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'node e2e/backend.mjs', url: 'http://127.0.0.1:55437/health', timeout: 60_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 } },
    {
      command: 'npx vite --host 127.0.0.1 --port 5199 --strictPort',
      url: 'http://127.0.0.1:5199',
      // An empty Google key keeps the route panel on the v54 fallback (straight
      // line, OpenStreetMap) that the specs exercise, and keeps a real key from
      // calling the Google Routes API during a test run.
      env: { VITE_SUPABASE_URL: 'http://127.0.0.1:55437', VITE_SUPABASE_ANON_KEY: 'e2e-anon', VITE_GOOGLE_MAPS_API_KEY: '' },
    },
  ],
});
