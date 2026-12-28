import { FontBook, newPdf, textWidth, type Face } from './doc';
import type { Raster } from './env';
import { lettersOf, pageWords, wordsToLines, type Word } from './layout';
import { once } from './once';
import type { Box, Glyph, Patch, PdfiumDoc } from './pdfium';

/**
 * Буквы на снимке. В слое распознавания есть только слова и их места, а шрифт, размер и цвет там случайные.
 * Настоящие видно на самом снимке: их берут отсюда и перевод скана, и правка слова в редакторе, и замена текста.
 */

/** Слово на снимке: где стоит и какого размера */
export interface Ink extends Box {
  by: number;
  size: number;
  /** Точки или прочерк, а не слово */
  run?: true;
}

/** Место, занятое буквами: от верха заглавных до хвостов под строкой. Рамки распознанных слов бывают уже самих букв. */
export const inked = (b: { x: number; w: number; by: number; size: number }): Box => ({ x: b.x - b.size * 0.12, y: b.by - b.size * 0.92, w: b.w + b.size * 0.24, h: b.size * 1.2 });

export const middle = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;

/* ------------------------------ Краска и бумага ------------------------------ */

export interface Tones {
  paper: string;
  ink: string;
  /** Толщина штриха в пунктах: по ней узнаём жирный шрифт */
  stem: number;
  /** Чем закрыть старые строки */
  boxes: Box[];
}

const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Цвета куска снимка: бумага, краска и насколько закрашена каждая точка, от 0 до 1 */
function coloursOf(r: Raster, k: number, boxes: Box[]) {
  const spot = (x: number, y: number) => (Math.min(r.height - 1, Math.max(0, y)) * r.width + Math.min(r.width - 1, Math.max(0, x))) * 4;
  // Похожие цвета складываем вместе, по 16 ступеней на канал: сумма трёх каналов и число точек
  const sums = new Float64Array(4096 * 4);
  let total = 0;
  for (const b of boxes) for (let y = Math.round(b.y * k); y < (b.y + b.h) * k; y++) for (let x = Math.round(b.x * k); x < (b.x + b.w) * k; x++) {
    const i = spot(x, y);
    const bin = (((r.data[i] >> 4) << 8) | ((r.data[i + 1] >> 4) << 4) | (r.data[i + 2] >> 4)) * 4;
    for (let c = 0; c < 3; c++) sums[bin + c] += r.data[i + c];
    sums[bin + 3]++;
    total++;
  }
  if (!total) return null;
  const bins: number[][] = [];
  for (let i = 0; i < sums.length; i += 4) if (sums[i + 3]) bins.push([sums[i] / sums[i + 3], sums[i + 1] / sums[i + 3], sums[i + 2] / sums[i + 3], sums[i + 3]]);
  const apart = (a: number[], c: number[]) => Math.abs(a[0] - c[0]) + Math.abs(a[1] - c[1]) + Math.abs(a[2] - c[2]);
  const mean = (list: number[][]) => {
    const n = list.reduce((sum, c) => sum + c[3], 0);
    return [0, 1, 2].map((c) => list.reduce((sum, v) => sum + v[c] * v[3], 0) / n);
  };
  // Бумага — самый частый цвет вместе с ближайшими: шум снимка разносит её по соседним ступеням
  const most = bins.reduce((a, c) => (c[3] > a[3] ? c : a));
  const paper = mean(bins.filter((c) => apart(c, most) < 30));
  // Краска — самая далёкая от бумаги сороковая часть: у краёв букв цвет уже смешан с бумагой
  bins.sort((a, c) => apart(c, paper) - apart(a, paper));
  let dark = 0;
  const far = mean(bins.filter((c) => {
    if (dark > total / 40) return false;
    dark += c[3];
    return true;
  }));
  // Почти цвет бумаги — это её шум: букв тут нет, а белый текст на белом листе никому не нужен
  const ink = apart(far, paper) < 45 ? [0, 0, 0] : far;
  const range = apart(ink, paper) || 1;
  const tint = (x: number, y: number) => {
    const i = spot(x, y);
    return Math.min(1, (Math.abs(r.data[i] - paper[0]) + Math.abs(r.data[i + 1] - paper[1]) + Math.abs(r.data[i + 2] - paper[2])) / range);
  };
  return { paper, ink, tint };
}

export function tonesOf(r: Raster, k: number, lines: Ink[]): Tones {
  const full = lines.map(inked);
  const only = lines.every((l) => l.run);
  const colours = coloursOf(r, k, full.filter((_, i) => only || !lines[i].run));
  if (!colours) return { paper: '#ffffff', ink: '#000000', stem: 0, boxes: [] };
  const { paper, ink, tint } = colours;
  // Линейку таблицы под строкой не закрашиваем: она темна почти по всей ширине, а хвосты букв редки.
  // Подчёркивание тоже линия, но за пределы строки оно не выходит.
  const ruled = (i: number, y: number) => {
    const b = full[i];
    let n = 0;
    const [from, to] = [Math.round(b.x * k), Math.round((b.x + b.w) * k)];
    for (let x = from; x < to; x++) if (tint(x, y) > 0.5) n++;
    if (n <= (to - from) * 0.6) return false;
    const row = full.filter((_, j) => Math.abs(lines[j].by - lines[i].by) < lines[i].size * 0.5);
    const reach = (x: number, step: number) => {
      const end = step < 0 ? Math.min(...row.map((a) => a.x)) * k - 4 : Math.max(...row.map((a) => a.x + a.w)) * k + 4;
      let at = y;
      for (; step < 0 ? x > end : x < end; x += step) {
        const next = [at, at - 1, at + 1].find((v) => tint(x, v) > 0.5);
        if (next === undefined) return false;
        at = next;
      }
      return true;
    };
    return reach(from, -1) || reach(to, 1);
  };
  const strokes: number[] = [];
  const boxes = full.map((b, i) => {
    const { by, size } = lines[i];
    let [top, bottom] = [Math.round(b.y * k), Math.round((b.y + b.h) * k)];
    for (let y = Math.round((by + size * 0.05) * k); y <= bottom; y++) if (ruled(i, y)) bottom = y - 2;
    for (let y = Math.round((by - size * 0.75) * k); y >= top; y--) if (ruled(i, y)) top = y + 2;
    // Посередине строчных букв почти все штрихи прямые, поэтому середина их ширин и есть толщина. Края штриха серые, их считаем долями.
    if (!lines[i].run) for (let y = Math.round((by - size * 0.4) * k); y < (by - size * 0.1) * k; y++) {
      let [run, peak] = [0, 0];
      for (let x = Math.round(b.x * k); x <= (b.x + b.w) * k; x++) {
        const v = tint(x, y);
        if (v > 0.2) [run, peak] = [run + v, Math.max(peak, v)];
        else {
          if (peak > 0.6) strokes.push(run);
          [run, peak] = [0, 0];
        }
      }
    }
    // Промежуток до следующего слова тоже: по нему идёт подчёркивание
    const next = full[i + 1];
    const w = next && Math.abs(lines[i + 1].by - by) < size * 0.3 && next.x > b.x && next.x - b.x - b.w < size * 3 ? Math.max(b.w, next.x - b.x) : b.w;
    // Боковая линейка ячейки темна по всей высоте строки. Закрываем только до неё, оставляя точку на её мягкий край.
    const reach = (from: number, to: number) => {
      const step = to < from ? -1 : 1;
      for (let x = Math.round(from * k); x * step < to * k * step; x += step) {
        let n = 0;
        for (let y = top; y < bottom; y++) if (tint(x, y) > 0.3) n++;
        if (n > (bottom - top) * 0.85) return step < 0 ? Math.min(from, (x + 2) / k) : Math.max(from, (x - 1) / k);
      }
      return to;
    };
    const x = reach(lines[i].x, b.x);
    return { x, y: top / k, w: reach(lines[i].x + lines[i].w, b.x + w) - x, h: (bottom - top) / k };
  });
  return { paper: hex(paper), ink: hex(ink), stem: middle(strokes) / k, boxes };
}

/* ------------------------------ Шрифт ------------------------------ */

/** Слово, его ширина и кегль из слоя распознавания */
export type Sample = [text: string, w: number, size: number];

/** Рамка слова кончается вместе с краской, а ширина в шрифте включает поля крайних букв. Сколько их вместе, в долях кегля. */
export const FIELD = 0.07;
const long = (list: Sample[]) => list.filter(([text]) => [...text].length > 2);
/** Кегль, при котором слово заняло бы столько места */
const sizeBy = (face: Face, [text, w]: Sample) => w / Math.max(0.1, textWidth(face, text, 1) - FIELD);

/** Семейство. На снимке оно не подписано, но его выдают сами слова: у своего шрифта их ширина расходится меньше всего. */
export async function familyOf(book: FontBook, groups: Sample[][]): Promise<string> {
  let best = { id: 'arial', off: Infinity };
  for (const id of ['arial', 'times', 'courier']) {
    const face = await book.face(id);
    let [off, count] = [0, 0];
    for (const g of groups) {
      const list = long(g).map((s) => [sizeBy(face, s) / s[2], s[0].length] as const);
      const total = list.reduce((sum, [, n]) => sum + n, 0);
      const mean = list.reduce((sum, [r, n]) => sum + r * n, 0) / total;
      if (list.length > 1) for (const [r, n] of list) [off, count] = [off + Math.abs(r / mean - 1) * n, count + n];
    }
    if (count && off / count < best.off) best = { id, off: off / count };
  }
  return best.id;
}

/** Размер по ширине слов */
export const sizeOf = (face: Face, list: Sample[]): number => middle((long(list).length ? long(list) : list).map((s) => sizeBy(face, s)));

/**
 * Жирный ли штрих: сравниваем его с обычным на странице, оба в долях кегля. На сканах обычные слова бывают толще обычного
 * до 1,2 раза: заглавные толще строчных, «ООО» толще всех. Жирные начинаются с 1,37.
 */
export const heavier = (stem: number, usual: number): boolean => stem > usual * 1.27;

/** Строка: слова из слоя распознавания и толщина её штриха в пунктах */
export interface Sampled {
  cover: Sample[];
  stem: number;
}

/** Размер и жирность строк. Жирные буквы шире, поэтому толщину делим на тот размер, который вышел бы у жирных. */
export function weigh(lines: Sampled[], light: Face, heavy: Face): { usual: number; looks: { size: number; bold: boolean }[] } {
  const thin = lines.map((l) => sizeOf(light, l.cover));
  // У каждого слова один голос: обычная та толщина, которой набрано большинство
  const usual = middle(lines.flatMap((l, i) => l.cover.map(() => l.stem / (thin[i] || 1))));
  return {
    usual,
    looks: lines.map((l, i) => {
      const wide = sizeOf(heavy, l.cover);
      const bold = wide > 0 && heavier(l.stem / wide, usual);
      return { size: bold ? wide : thin[i], bold };
    }),
  };
}

/* ------------------------------ Слова одной страницы ------------------------------ */

export interface Seen {
  /** Те же слова с настоящим видом: место, шрифт, размер, жирность и цвет взяты со снимка */
  words: Word[];
  /** Полоски бумаги поверх старых букв */
  patches: Patch[];
}

/** Точек на пункт: хватает и для толщины штриха, и для линеек таблицы */
const K = 3;
/** Шрифты, которыми только меряют: в документ они не попадают */
export const ruler = once(async () => new FontBook(await newPdf()));
const straight = (w: Word) => w.angle < 1 || w.angle > 359;
const isRun = (text: string) => /^[.…·_\-–—]+$/.test(text);
/** Какую часть кегля буквы занимают над строкой и под ней */
const above = (text: string) => (/[ЁЙÀ-Ý]/u.test(text) ? 0.92 : /[\p{Lu}\dbdfhijkltбёй|/()[\]!?«»"'„“”%§№$€£]/u.test(text) ? 0.76 : 0.52);
const below = (text: string) => (/[gjpqyруфцщдЦЩДQ|/()[\],;„$]/u.test(text) ? 0.24 : 0.03);
const letters = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
/** Кегль почти всегда целый или с половиной, а измерение ошибается на процент */
const neat = (size: number) => (Math.abs(Math.round(size * 2) / 2 / size - 1) < 0.015 ? Math.round(size * 2) / 2 : Math.round(size * 10) / 10);

/** Кусок листа у слова под углом: вдоль строки от from до to, поперёк от верха до низа, считая от базовой линии */
function aside(w: Word, from: number, to: number, top: number, low: number): Box {
  const rad = (w.angle * Math.PI) / 180;
  const spots = [from, to].flatMap((u) => [top, low].map((v) => [(w.bx ?? w.x) + u * Math.cos(rad) - v * Math.sin(rad), w.by + u * Math.sin(rad) + v * Math.cos(rad)]));
  const [xs, ys] = [spots.map((s) => s[0]), spots.map((s) => s[1])];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

interface Row {
  /** Слова, как они стоят в невидимом слое, и как на самом снимке */
  was: Word[];
  words: Word[];
  size: number;
  bold: boolean;
}

/** Рассмотреть страницу с распознанным сканом. Дальше про любые её слова можно спрашивать сразу. */
export async function scanned(d: PdfiumDoc, page: number): Promise<{ see(words: Word[]): Seen }> {
  const all = pageWords(d.glyphs(page)).filter((w) => w.hidden);
  const shot = d.render(page, K, { annots: false });
  const samples = (list: Word[]) => list.filter((w) => !isRun(w.text)).map((w): Sample => [w.text, w.w, w.size]);
  const inks = (list: Word[], size: number) => list.map((w): Ink => ({ x: w.x, y: w.y, w: w.w, h: w.h, by: w.by, size, ...(isRun(w.text) && { run: true }) }));

  const lines = wordsToLines(all.filter(straight)).map(({ words }) => ({ was: words, words: settle(shot, words) }));
  const book = await ruler();
  const font = await familyOf(book, lines.map((l) => samples(l.was)));
  const light = await book.face(font);
  // Ширину берём из рамок слоя: у самой краски края размыты, и по ним размер вышел бы больше
  const { usual, looks } = weigh(lines.map((l) => {
    const cover = samples(l.was);
    return { cover, stem: tonesOf(shot, K, inks(l.words, sizeOf(light, cover) || l.was[0].size)).stem };
  }), light, await book.face(font, { bold: true }));
  const body = middle(lines.flatMap((l, i) => (looks[i].bold ? [] : l.words.map(() => looks[i].size))));
  const rows = lines.map((l, i): Row => {
    const { bold, size: own } = looks[i];
    // Строки одного текста отличаются на доли пункта только из-за промахов измерения
    return { ...l, bold, size: neat(Math.abs(own / body - 1) < 0.05 ? body : own || l.was[0].size) };
  });

  /** Полоска не залезает на соседей: вбок до середины промежутка, вверх и вниз до букв соседних строк */
  const trim = (b: Box, w: Word, size: number, mine: Set<Word>): Box => {
    let [x0, y0, x1, y1] = [b.x, b.y, b.x + b.w, b.y + b.h];
    for (const r of rows) for (const n of r.words) {
      if (mine.has(n)) continue;
      if (Math.abs(n.by - w.by) < size * 0.5) {
        if (n.x >= w.x + w.w * 0.9) x1 = Math.min(x1, Math.max(w.x + w.w, (w.x + w.w + n.x) / 2));
        else if (n.x + n.w <= w.x + w.w * 0.1) x0 = Math.max(x0, Math.min(w.x, (n.x + n.w + w.x) / 2));
      } else if (n.x < x1 && n.x + n.w > x0) {
        if (n.by < w.by) y0 = Math.max(y0, Math.min(n.by + below(n.text) * r.size, w.by - size * above(w.text)));
        else y1 = Math.min(y1, Math.max(n.by - above(n.text) * r.size, w.by + size * below(w.text)));
      }
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };

  return {
    see(words) {
      const same = (a: Word, b: Word) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.by - b.by) < 0.5;
      const spots = words.map((w) => {
        for (const row of rows) {
          const i = row.was.findIndex((x) => same(x, w));
          if (i >= 0) return { row, word: row.words[i] };
        }
        return null;
      });
      const mine = new Set(spots.flatMap((s) => (s ? [s.word] : [])));
      const patches: Patch[] = [];
      const seen = words.map((w): Word => ({ ...w, font, serif: font === 'times', mono: font === 'courier', italic: false }));
      for (const row of rows) {
        const own = row.words.filter((w) => mine.has(w));
        if (!own.length) continue;
        const { boxes } = tonesOf(shot, K, inks(own, row.size));
        const whole = tonesOf(shot, K, inks(row.words, row.size));
        for (const [i, word] of own.entries()) {
          const at = spots.findIndex((s) => s?.word === word);
          const old = words[at];
          const tones = tonesOf(shot, K, inks([word], row.size));
          // В слове из одной-двух букв измерять почти нечего: оно такое же, как вся строка
          const short = letters(word.text) < 3;
          Object.assign(seen[at], { x: word.x, w: word.w, by: word.by, size: row.size, bold: short ? row.bold : heavier(tones.stem / row.size, usual), color: short ? whole.ink : tones.ink });
          patches.push({
            ...trim(boxes[i], word, row.size, mine), color: tones.paper,
            // Рамки невидимых слов соседних строк порой заходят друг на друга, поэтому берём середину
            word: { x: old.x + Math.min(0.4, old.w * 0.05), y: old.y + old.h * 0.25, w: old.w - Math.min(0.8, old.w * 0.1), h: old.h * 0.5 },
          });
        }
      }
      // Слово, стоящее боком, строки не образует. Размер считаем по длине, а закрываем от верха букв до хвостов.
      for (const [i, w] of words.entries()) if (!spots[i]) {
        const length = Math.max(w.w, w.h);
        const size = neat(sizeOf(light, [[w.text, length, w.size]]) || w.size);
        const box = aside(w, -size * 0.12, length + size * 0.12, -size * 0.92, size * 0.28);
        const colours = coloursOf(shot, K, [box]);
        Object.assign(seen[i], { ...aside(w, 0, length, -size * 0.9, size * 0.22), size, color: hex(colours?.ink ?? [0, 0, 0]) });
        patches.push({ ...box, color: hex(colours?.paper ?? [255, 255, 255]), word: aside(w, length * 0.05, length * 0.95, -size * 0.6, -size * 0.2) });
      }
      return { words: seen, patches };
    },
  };
}

/**
 * Буквы страницы такими, какими их видно. У слов распознанного скана шрифт, размер и цвет в файле случайные, их берём со снимка.
 * Полоски закрывают сами нарисованные буквы: они нужны тому, кто печатает текст поверх снимка.
 */
export async function seenGlyphs(d: PdfiumDoc, page: number): Promise<{ glyphs: Glyph[]; patches: Patch[] }> {
  const glyphs = d.glyphs(page);
  if (!glyphs.some((g) => g.hidden)) return { glyphs, patches: [] };
  const all = pageWords(glyphs);
  const own = lettersOf(all, glyphs);
  const drawn = all.map((_, i) => i).filter((i) => all[i].hidden);
  const { words, patches } = (await scanned(d, page)).see(drawn.map((i) => all[i]));
  const now = new Map(drawn.flatMap((i, k) => own[i].map((g) => [g, words[k]] as const)));
  // Краска у каждого слова снимка чуть своя. Чёрная выходит тёмно-серой, её возвращаем в чёрную, а похожие цвета сводим к одному.
  const tones: number[][] = [];
  const calm = (color: string): string => {
    const c = [1, 3, 5].map((k) => parseInt(color.slice(k, k + 2), 16));
    if (Math.max(...c) < 100 && Math.max(...c) - Math.min(...c) < 40) return '#000000';
    const like = tones.find((v) => v.every((x, k) => Math.abs(x - c[k]) < 30));
    if (!like) tones.push(c);
    return hex(like ?? c);
  };
  const wear = ({ by, size, font, bold, italic, serif, mono, color }: Word) => ({ by, size, font, bold, italic, serif, mono, color: calm(color) });
  return { glyphs: glyphs.map((g) => (now.has(g) ? { ...g, ...wear(now.get(g)!) } : g)), patches };
}

/** Распознаватель промахивается: у коротких слов на пару пунктов вбок, у чисел в таблице на пункт вверх. Место уточняем по самой краске. */
function settle(shot: Raster, words: Word[]): Word[] {
  const size = words[0].size * 0.9;
  const colours = coloursOf(shot, K, words.map((w) => inked({ ...w, size })));
  if (!colours) return words;
  const { tint } = colours;

  // Низ строки там, где краски резко становится меньше. Сплошная линия под словом не в счёт.
  const span = Math.round(size * 0.3 * K);
  let best = { drop: -Infinity, by: 0 };
  for (let s = -span; s <= span; s++) {
    let [drop, dark, count] = [0, 0, 0];
    for (const w of words) for (let x = Math.round(w.x * K), y = Math.round(w.by * K) + s; x < (w.x + w.w) * K; x++) {
      const last = tint(x, y - 1);
      drop += last + tint(x, y - 2) - tint(x, y) - tint(x, y + 1);
      dark += +(last > 0.5);
      count++;
    }
    if (dark < count * 0.92 && drop > best.drop) best = { drop, by: s / K };
  }

  let left = -Infinity;
  return words.map((w, i) => {
    const by = w.by + best.by;
    const [top, low] = [Math.round((by - size * 0.75) * K), Math.round(by * K)];
    const inky = (x: number) => {
      for (let y = top; y < low; y++) if (tint(x, y) > 0.35) return true;
      return false;
    };
    const next = words[i + 1];
    const far = Math.round(size * 0.6 * K);
    /** Край краски рядом с краем рамки. Слово кончилось раньше рамки — идём внутрь, буква торчит из неё — наружу. */
    const edge = (from: number, out: 1 | -1, stop: number): number => {
      let x = Math.round(from * K);
      const step = inky(x) ? out : -out;
      for (let n = 0; n < far; n++) {
        if (step === out && x * out > stop * out * K) return from;
        if (inky(x) !== (step === out)) return (step === out ? x : x + out) / K;
        x += step;
      }
      return from;
    };
    const x0 = Math.max(left, edge(Math.max(w.x, left), -1, left));
    const x1 = edge(w.x + w.w, 1, next ? next.x + size * 0.35 : Infinity);
    if (x1 <= x0) return { ...w, by };
    left = x1;
    return { ...w, x: x0, w: x1 - x0, by };
  });
}
