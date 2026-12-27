// Что пишут на чужих сайтах: таблички с требованиями, которые облепили лист. Настоящих названий нет
import { NAGS } from '../pc';
import { dice } from '../kit';
import { drawn } from './sheet';
import type { Lang } from './stage';
import { Cards, tile } from './things';
import type { V3, World } from './world';

const SIZE: [number, number] = [1.9, 1.14];
const CELL: [number, number] = [1000, 600];
const COLUMNS = 5;
const HUES = ['#ff5a36', '#7a4dff', '#00a676', '#ff9f0a', '#e0245e', '#3a6df0'];

/** Разбить на строки, чтобы влезло */
function wrap(g: CanvasRenderingContext2D, text: string, wide: number): string[] {
  const lines = [''];
  for (const w of text.split(' ')) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${w}` : w;
    if (g.measureText(next).width > wide && lines.at(-1)) lines.push(w); else lines[lines.length - 1] = next;
  }
  return lines;
}

export async function demands(world: World, lang: Lang): Promise<Cards> {
  const all = NAGS[lang];
  await Promise.all(['660', '500', '600'].map((w) => document.fonts.load(`${w} 40px Inter`, 'Файл File')));
  const rows = Math.ceil(all.length / COLUMNS);
  const map = drawn(CELL[0] * COLUMNS, CELL[1] * rows, (g) => {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, CELL[0] * COLUMNS, CELL[1] * rows);
    all.forEach(([title, text, act], i) => {
      g.save();
      g.translate((i % COLUMNS) * CELL[0], Math.floor(i / COLUMNS) * CELL[1]);
      const hue = HUES[(i * 5) % HUES.length];
      const round = (x: number, y: number, w: number, h: number, r: number, color: string) => { g.fillStyle = color; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
      for (let k = 0; k < 3; k++) round(66 + k * 40, 56, 24, 24, 12, '#d3d3d9');
      round(206, 44, 730, 48, 24, '#ececf0');
      g.textBaseline = 'alphabetic';
      g.fillStyle = '#1d1d1f';
      g.font = '660 78px Inter';
      g.letterSpacing = '-2.4px';
      let y = 210;
      for (const l of wrap(g, title, 870)) { g.fillText(l, 64, y); y += 86; }
      if (text) {
        g.font = '500 47px Inter';
        g.letterSpacing = '-1px';
        g.fillStyle = '#6a6a70';
        g.fillText(text, 66, y - 8);
      }
      if (act.startsWith('%')) {
        round(66, 440, 868, 30, 15, '#e4e4ea');
        round(66, 440, 8.68 * Number(act.slice(1)), 30, 15, hue);
      } else {
        g.font = '600 48px Inter';
        g.letterSpacing = '-0.8px';
        round(66, 436, g.measureText(act).width + 92, 104, 52, hue);
        g.fillStyle = '#fff';
        g.fillText(act, 112, 505);
      }
      g.restore();
    });
  });
  return new Cards(world, PILE, tile(...SIZE, 0.1, 0.07), { map, rough: 0.35, shine: 0.3 });
}
/** Клетка с рисунком таблички */
export const face = (i: number, lang: Lang): [number, number, number, number] => {
  const n = NAGS[lang].length;
  const [k, rows] = [(i * 3) % n, Math.ceil(n / COLUMNS)];
  return [(k % COLUMNS) / COLUMNS, 1 - (Math.floor(k / COLUMNS) + 1) / rows, 1 / COLUMNS, 1 / rows];
};

export const PILE = 34;
/** Когда табличка врезается в стекло: сначала по удару, потом всё чаще */
export const LANDS: number[] = [6, 6.5, 7, 7.5, 8, 8.25, 8.5, 8.75, ...Array.from({ length: 8 }, (_, i) => 9 + i / 8), ...Array.from({ length: 18 }, (_, i) => 10 + i / 20)];
/** Где она прилипает: от середины к краям, каждая следующая ближе к камере */
export function pile(tall: boolean): { at: V3; turn: V3 }[] {
  const roll = dice(23);
  const [w, h] = tall ? [1.05, 1.9] : [2.1, 1.05];
  return Array.from({ length: PILE }, (_, i) => {
    // Первые шестнадцать расходятся от середины, остальные ложатся ровно по всему кадру
    const r = i < 1 ? 0.12 : Math.sqrt((i + 0.6) / 16);
    const a = i * 2.39996 + 0.7;
    const [x, y] = i < 16 ? [Math.cos(a) * r, Math.sin(a) * r] : [((0.5 + i * 0.7549) % 1) * 2.2 - 1.1, ((0.5 + i * 0.5698) % 1) * 2.2 - 1.1];
    return {
      at: [x * w, 1.72 + y * h, 0.24 + i * 0.036],
      turn: [(roll() - 0.5) * 0.08, (roll() - 0.5) * 0.1, (roll() - 0.5) * 0.34],
    };
  });
}
