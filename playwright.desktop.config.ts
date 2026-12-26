import { defineConfig } from '@playwright/test';

/** Проверка программы для компьютера: сначала npm run build. LISTO_EXE указывает на собранную программу. */
export default defineConfig({
  testDir: 'tests/desktop',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  // Компьютеры GitHub медленнее обычных, особенно Mac
  timeout: process.env.CI ? 240_000 : 90_000,
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  // На GitHub упавшие проверки видны прямо в коммите, без журнала
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
});
