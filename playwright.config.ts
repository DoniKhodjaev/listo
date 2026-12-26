import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  // Серверы GitHub в несколько раз медленнее обычного компьютера
  timeout: process.env.CI ? 90_000 : 20_000,
  expect: { timeout: process.env.CI ? 20_000 : 5_000 },
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5173', channel: 'chrome', locale: 'ru-RU' },
  webServer: { command: 'node node_modules/vite/bin/vite.js --strictPort', url: 'http://localhost:5173/app.html', reuseExistingServer: true, env: { ...process.env, SITE_REPO: 'DoniKhodjaev/listo' } as Record<string, string> },
});
