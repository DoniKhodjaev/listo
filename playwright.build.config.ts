import { defineConfig } from '@playwright/test';

/** Проверка собранной программы на простом хостинге: сначала npm run build */
const other = process.env.BROWSER as 'firefox' | 'webkit' | undefined;

export default defineConfig({
  testDir: 'tests/build',
  ...(other && { grepInvert: /@chrome/ }),
  fullyParallel: true,
  workers: 3,
  timeout: 150_000,
  reporter: [['list']],
  use: { ...(other ? { browserName: other } : { channel: 'chrome' }), locale: 'ru-RU' },
});
