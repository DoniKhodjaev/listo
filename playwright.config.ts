import { defineConfig } from '@playwright/test';

/** По умолчанию проверяем в Chrome. BROWSER=firefox или BROWSER=webkit берёт движок Firefox или Safari: npx playwright install firefox webkit */
const other = process.env.BROWSER as 'firefox' | 'webkit' | undefined;
/** Порт 5173 любит не только Listo: если он занят другим сервером, PORT=5180 запустит проверки рядом */
const port = process.env.PORT ?? '5173';

export default defineConfig({
  testDir: 'tests/e2e',
  // @chrome: то, чего у других браузеров нет вовсе
  ...(other && { grepInvert: /@chrome/ }),
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  // Серверы GitHub в несколько раз медленнее обычного компьютера
  timeout: process.env.CI ? 90_000 : 20_000,
  expect: { timeout: process.env.CI ? 20_000 : 5_000 },
  // На GitHub упавшие проверки видны прямо в коммите, без журнала
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: { baseURL: `http://localhost:${port}`, ...(other ? { browserName: other } : { channel: 'chrome' }), locale: 'ru-RU' },
  webServer: { command: `node node_modules/vite/bin/vite.js --strictPort --port ${port}`, url: `http://localhost:${port}/app.html`, reuseExistingServer: true, env: { ...process.env, SITE_REPO: 'DoniKhodjaev/listo' } as Record<string, string> },
});
