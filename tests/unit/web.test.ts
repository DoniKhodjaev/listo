import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { wayFor } from '@/app/install';
import { mimeOf } from '@/core/kinds';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('как поставить сайт', () => {
  it.each([
    ['Chrome на Android', 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Mobile Safari/537.36', false, false, 'menu'],
    ['Firefox на Android', 'Mozilla/5.0 (Android 16; Mobile; rv:147.0) Gecko/147.0 Firefox/147.0', false, false, 'menu'],
    ['Safari на iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1', false, true, 'share'],
    ['iPad, который называет себя Mac', `${SAFARI} Version/26.1 Safari/605.1.15`, false, true, 'share'],
    ['Safari на Mac', `${SAFARI} Version/26.1 Safari/605.1.15`, true, false, 'dock'],
    ['Safari 16: такого пункта там ещё нет', `${SAFARI} Version/16.6 Safari/605.1.15`, true, false, null],
    ['Chrome на Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36', true, false, null],
    ['Firefox на Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:147.0) Gecko/20100101 Firefox/147.0', false, false, null],
  ])('%s', (_, agent, mac, touch, way) => {
    expect(wayFor(agent, mac, touch)).toBe(way);
  });
});

it('тип файла узнаётся по имени', () => {
  expect(mimeOf('Договор.PDF')).toBe('application/pdf');
  expect(mimeOf('Смета.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  expect(mimeOf('фото.jpeg')).toBe('image/jpeg');
  expect(mimeOf('без расширения')).toBe('application/octet-stream');
});

it('описания сайта для браузеров на двух языках отличаются только словами', () => {
  const [en, ru] = ['public/manifest.webmanifest', 'public/manifest.ru.webmanifest'].map((f) => JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>);
  const bare = (x: unknown): unknown => Array.isArray(x) ? x.map(bare) : x && typeof x === 'object'
    ? Object.fromEntries(Object.entries(x).filter(([k]) => !['name', 'short_name', 'description', 'label', 'lang'].includes(k)).map(([k, v]) => [k, bare(v)]))
    : typeof x === 'string' ? x.replace(/\.(en|ru)\.webp$/, '.webp') : x;
  expect(bare(ru)).toEqual(bare(en));
  expect(Object.keys(ru!)).toEqual(Object.keys(en!));
});
