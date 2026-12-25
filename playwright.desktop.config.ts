import { defineConfig } from '@playwright/test';

/** Проверка приложения для Windows: сначала npm run build. OTTISK_EXE указывает на собранную программу. */
export default defineConfig({
  testDir: 'tests/desktop',
  fullyParallel: true,
  workers: 3,
  timeout: 90_000,
  reporter: [['list']],
});
