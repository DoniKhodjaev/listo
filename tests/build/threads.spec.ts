import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Поток открывают по адресу с номером, см. own в src/worker/thread.ts. Кто попросит его первый файл без номера, получит в том же потоке вторую копию кода, в которой ничего не настроено
test('первый файл потока не нужен никому, кроме самого потока', () => {
  const files = readdirSync('dist/assets').filter((f) => f.endsWith('.js'));
  const first = files.filter((f) => /^(worker|mt)-[\w-]{8}\.js$/.test(f));
  expect(first).toHaveLength(2);
  const asked = files.flatMap((f) => [...readFileSync(`dist/assets/${f}`, 'utf8').matchAll(/(?:from|import\(?)\s*["'`]\.\/([\w.-]+)["'`]/g)].map(([, name]) => name));
  expect(asked.length).toBeGreaterThan(100);
  expect(first.filter((f) => asked.includes(f))).toEqual([]);
});
