import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

/** Словари перевода берём из node_modules, а не из сети. Остальных пар языков как будто нет, если instead не скажет, чей словарь отдать вместо них. */
export async function packs(page: Page, spoil?: (body: Buffer, file: string) => Buffer, instead = (name: string) => name): Promise<string[]> {
  const asked: string[] = [];
  await page.route('https://cdn.jsdelivr.net/npm/@langle/**', async (route) => {
    const [, name, file] = /@langle\/(mt-[a-z]+-[a-z]+)@[\d.]+\/(.+)$/.exec(route.request().url())!;
    asked.push(`${name}/${file}`);
    const at = path.resolve('node_modules/@langle', instead(name), file);
    if (!fs.existsSync(at)) return route.fulfill({ status: 404 });
    const body = fs.readFileSync(at);
    return route.fulfill({ body: spoil ? spoil(body, file) : body, headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
  });
  return asked;
}
