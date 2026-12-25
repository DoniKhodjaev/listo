import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Цвета оформления читаются в обеих темах: текст не слабее 4,5 к 1, значки на плитках не слабее 3 к 1 */

type Rgba = [number, number, number, number];
const css = fs.readFileSync('src/ui/tokens.css', 'utf8');
const block = (start: string) => css.slice(css.indexOf(start), css.indexOf('\n}', css.indexOf(start)));
const table = (text: string) => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
const light = table(block(':root {'));
const dark = { ...light, ...table(block(":root[data-theme='dark'] {")) };

function color(text: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgba;
  const m = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(text);
  if (!m) throw new Error('Не цвет: ' + text);
  return [+m[1], +m[2], +m[3], m[4] ? +m[4] : 1];
}
const over = (top: Rgba, base: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + base[i] * (1 - top[3])).concat(1) as Rgba;
const light1 = (c: Rgba) => {
  const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: Rgba, b: Rgba) => {
  const [x, y] = [light1(a), light1(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

for (const [name, theme] of [['светлая', light], ['тёмная', dark]] as const) {
  const c = (key: string) => color(key.startsWith('#') ? key : theme[key]);
  /** 'fill/surface' — полупрозрачная заливка поверх карточки */
  const ground = (path: string) => path.split('/').reverse().reduce<Rgba>((base, key) => over(c(key), base), [0, 0, 0, 1]);
  const weak = (pairs: [string[], string[]][], least: number) =>
    pairs.flatMap(([inks, grounds]) => inks.flatMap((i) => grounds.map((g) => [i, g, ratio(over(c(i), ground(g)), ground(g))] as const)))
      .filter(([, , r]) => r < least).map(([i, g, r]) => `${i} на ${g}: ${r.toFixed(2)}`);

  describe(`${name} тема`, () => {
    it('текст читается на каждой поверхности', () => {
      expect(weak([
        [['ink', 'ink-2', 'ink-3'], ['bg', 'surface', 'raised', 'canvas', 'field/surface', 'fill/bg', 'fill/surface', 'fill/raised']],
        [['ink', 'ink-2'], ['fill-2/bg', 'fill-2/surface', 'fill-2/raised']],
        [['accent-ink'], ['bg', 'surface', 'raised', 'accent-wash/bg', 'accent-wash/surface', 'accent-wash/raised', 'fill/surface']],
        [['on-accent'], ['accent', 'accent-press']],
        [['bad'], ['bg', 'surface', 'raised', 'bad-wash']],
        [['good'], ['bg', 'surface', 'raised', 'good-wash']],
        [['warn'], ['bg', 'surface', 'raised', 'warn-wash']],
      ], 4.5)).toEqual([]);
    });
    it('шапка из стекла читается над белым и над чёрным', () => {
      expect(weak([[['ink', 'ink-2'], ['glass/#ffffff', 'glass/#000000', 'glass/bg']]], 4.5)).toEqual([]);
    });
    it('белый значок виден на плитке любого раздела', () => {
      expect(weak([[['#ffffff'], Object.keys(theme).filter((k) => k.startsWith('t-'))]], 3)).toEqual([]);
    });
  });
}
