import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    // Перед проверкой иногда загружается целый экран программы. Занятому компьютеру десяти секунд на это не хватает
    hookTimeout: 30_000,
    pool: 'threads',
  },
});
