import { defineConfig } from '@playwright/test';

/** Проверка собранной программы на простом хостинге: сначала npm run build */
export default defineConfig({
  testDir: 'tests/build',
  fullyParallel: true,
  workers: 3,
  timeout: 150_000,
  reporter: [['list']],
  use: { channel: 'chrome', locale: 'ru-RU' },
});
