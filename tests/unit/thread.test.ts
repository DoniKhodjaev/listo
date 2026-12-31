import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Без своего адреса второй поток в Safari не видит сохранённых файлов, см. src/worker/thread.ts. LibreOffice обходится одним потоком
it('новый поток нигде не открывается в обход own', () => {
  const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
  const bare = files.filter((f) => /new Worker\((?!own\()/.test(readFileSync(`src/${f}`, 'utf8')));
  expect(bare.map((f) => f.replaceAll('\\', '/'))).toEqual(['services/office.ts']);
});
