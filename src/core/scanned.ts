import { ruler, textWidth, type Face, type FontBook } from './doc';
import { lengthOf, lettersOf, pageWords, wordsToLines, type Word } from './layout';
import type { Box, Glyph, Patch, PdfiumDoc } from './pdfium';
import { airy, BARRED, barUnder } from './scan/bars';
import { bendOf, type Bend } from './scan/bend';
import { evened, hued, inksOf, sunk, type Even, type Inks, type Slab } from './scan/even';
import { footOf, spansOf } from './scan/strip';
import { bodyOf, boldOf, massOf } from './scan/weight';

/**
 * Буквы на снимке. В слое распознавания есть только слова и их места, а шрифт, размер и цвет там случайные.
 * Настоящие видно на самом снимке: их берут отсюда и перевод скана, и правка слова в редакторе, и замена текста.
 */

/** Слово на снимке: где стоит и какого размера. Если строка наклонена, by — под серединой слова. */
export interface Ink extends Slab {
  by: number;
  size: number;
  /** В самом слове есть длинная черта: это ряд чёрточек или буквы, которые на ней держатся */
  barred?: boolean;
  /** Внизу слова между буквами заметны просветы */
  open?: boolean;
  /** Слово кончается знаком препинания: подчёркивают его часто без знака */
  mark?: boolean;
}

/** Место, занятое буквами: от верха заглавных до хвостов под строкой. Рамки распознанных слов бывают уже самих букв. */
export const inked = (b: { x: number; w: number; by: number; size: number }): Box => ({ x: b.x - b.size * 0.12, y: b.by - b.size * 0.92, w: b.w + b.size * 0.24, h: b.size * 1.2 });

/** Сами буквы, без полей: на узкой цветной полосе поля уже заходят за её край */
const bodied = ({ x, w, by, size, lean }: Pick<Ink, 'x' | 'w' | 'by' | 'size' | 'lean'>): Slab => ({ x, y: by - size * 0.72, w, h: size * 0.72, lean });

export const middle = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;

const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Подчёркивание: от какого столбца до какого оно идёт, на каком ряду в каждом из них его середина и сколько рядов оно занимает */
interface Stroke {
  a: number;
  b: number;
  y: Map<number, number>;
  thick: number;
}

/**
 * Подчёркивания строки. Такая черта идёт от начала слова до конца слова или до следующего, и промежутки над ней обычные.
 * Черта бланка кончается где придётся, а линейка таблицы проходит и под просветами между столбцами.
 */
function strokesOf({ k, shot: { width } }: Even, inks: Inks, words: Ink[]): Stroke[] {
  const middle = (w: Ink) => Math.round((w.x + w.w / 2) * k);
  const out: Stroke[] = [];
  for (const w of words) {
    const { by, size, barred, open } = w;
    if (barred || out.some((s) => s.a < middle(w) && middle(w) < s.b)) continue;
    const box = inked(w);
    const [low, side] = [sunk(w, k), k * 2 + 1];
    /** Краска вдоль строки: x — столбец, v — ряд под серединой слова */
    const tint = (x: number, v: number) => inks.tint(x, v + low(x));
    const dark = (x: number, v: number) => tint(x, v) > 0.3;
    const bar = barUnder(dark, width, [Math.round(by * k) + 1, Math.round((box.y + box.h) * k)], { x: box.x * k, w: box.w * k, h: box.h * k }, { soft: 1, side, open });
    if (bar?.step !== 1) continue;
    // На фото черта чуть гнётся, а на копии местами вытерта. Поэтому от слова идём в обе стороны вдоль неё самой.
    const y = new Map<number, number>();
    const tall: number[] = [];
    const [start, stride] = [middle(w), Math.round(size * k * 0.5)];
    /** Сколько краски на этом ряду в ближайших столбцах */
    const near = (x: number, v: number, step: number) => {
      let sum = 0;
      for (let n = 0; n < stride; n++) sum += tint(x + n * step, v);
      return sum;
    };
    const walk = (step: number) => {
      let [at, last] = [bar.top, start];
      for (let v = bar.top; v <= bar.end; v++) if (near(start - (stride >> 1), v, 1) > near(start - (stride >> 1), at, 1)) at = v;
      for (let x = start; x >= 0 && x < width && Math.abs(x - last) <= size * 0.15 * k; x += step) {
        if ((x - start) % stride === 0) {
          const [here, up, down] = [at, at - 1, at + 1].map((v) => near(x, v, step));
          if (Math.max(up, down) > here * 1.2) at += up > down ? -1 : 1;
        }
        const v = [at, at - 1, at + 1].find((v) => dark(x, v));
        if (v !== undefined) {
          let [top, end] = [v, v];
          while (end - top < side && dark(x, top - 1)) top--;
          while (end - top < side && dark(x, end + 1)) end++;
          tall.push(end - top + 1);
          last = x;
        }
        y.set(x, at + low(x));
      }
      return last;
    };
    const [a, b] = [walk(-1), walk(1)];
    const list = words.filter((o) => middle(o) > a && middle(o) < b);
    if (!list.length || list.some((o, i) => i && o.x - list[i - 1].x - list[i - 1].w > size * 1.2)) continue;
    const slack = size * 0.12 * k + 4;
    const [first, last] = [list[0], list.at(-1)!];
    const [end, next] = [(last.x + last.w) * k, words[words.indexOf(last) + 1]];
    if (Math.abs(a - first.x * k) > slack || b < end - slack - (last.mark ? size * 0.2 * k : 0) || b > Math.max(end + slack, next ? Math.min(next.x * k + 4, end + size * k) : end + size * 0.35 * k)) continue;
    out.push({ a, b, y, thick: tall.sort((p, q) => p - q)[tall.length >> 2] });
  }
  return out;
}

/** Рамка слова и подчёркивание, которое в неё вошло */
type Frame = Box & Pick<Patch, 'under'>;

/** Чем закрыть старые слова: рамки без линеек таблицы и черты бланка. А подчёркивание strokes уходит вместе со словами. */
function framesOf({ k, shot }: Even, inks: Inks, words: Ink[], strokes: Stroke[] = []): Frame[] {
  const full = words.map(inked);
  const low = words.map((w) => sunk(w, k));
  // Линейку таблицы под строкой не закрашиваем: она темна почти по всей ширине, а хвосты букв редки.
  // Подчёркивание тоже линия, но за пределы строки оно не выходит.
  const ruled = (i: number, y: number) => {
    const b = full[i];
    const tint = (x: number, y: number) => inks.tint(x, y + low[i](x));
    let n = 0;
    const [from, to] = [Math.round(b.x * k), Math.round((b.x + b.w) * k)];
    for (let x = from; x < to; x++) if (tint(x, y) > 0.5) n++;
    if (n <= (to - from) * 0.6) return false;
    const row = full.filter((_, j) => Math.abs(words[j].by - words[i].by) < words[i].size * 0.5);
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
  return full.map((b, i) => {
    const { x: left, w: wide, by, size, barred } = words[i];
    let [top, bottom] = [Math.round(b.y * k), Math.round((b.y + b.h) * k)];
    const stroke = strokes.find((s) => s.a < (left + wide / 2) * k && (left + wide / 2) * k < s.b);
    /** На каких рядах рамки оно лежит */
    const lies = stroke ? [...stroke.y].filter(([x]) => x >= left * k && x <= (left + wide) * k).map(([x, y]) => y - low[i](x)) : [];
    const [from, to] = stroke ? [Math.min(...lies) - (stroke.thick >> 1), Math.max(...lies) + (stroke.thick >> 1)] : [0, 0];
    if (stroke) bottom = Math.max(bottom, to + 2);
    else {
      for (let y = Math.round((by + size * 0.05) * k); y <= bottom; y++) if (ruled(i, y)) bottom = y - 2;
      // Черта бланка до края строки не идёт. Толще двух пунктов она не бывает, и ещё точка уходит на её мягкий край.
      const line = !barred && barUnder((x, y) => inks.tint(x, y + low[i](x)) > 0.3, shot.width, [Math.round(by * k) + 1, bottom], { x: b.x * k, w: b.w * k, h: b.h * k }, { soft: 1, side: k * 2 + 1 });
      if (line) bottom = line.top - 2;
    }
    for (let y = Math.round((by - size * 0.75) * k); y >= top; y--) if (ruled(i, y)) top = y + 2;
    // Промежуток до следующего слова тоже: по нему идёт подчёркивание
    const next = full[i + 1];
    const w = next && Math.abs(words[i + 1].by - by) < size * 0.3 && next.x > b.x && next.x - b.x - b.w < size * 3 ? Math.max(b.w, next.x - b.x) : b.w;
    // Боковая линейка ячейки темна по всей высоте строки. Закрываем только до неё, оставляя точку на её мягкий край.
    // На листе под углом она наклонена вместе с ним, а на фото ещё и чуть иначе, чем строки.
    const lean = words[i].lean ?? 0;
    const near = lean ? [0, -1, 1] : [0];
    const slack = (Math.abs(lean) * (bottom - top)) / 2;
    const reach = (from: number, to: number) => {
      const step = to < from ? -1 : 1;
      for (let x = Math.round(from * k); x * step < to * k * step + slack; x += step) {
        let n = 0;
        for (let y = top; y < bottom; y++) {
          const at = x - Math.round((y - (top + bottom) / 2) * lean);
          if (near.some((d) => inks.tint(at + d, y + low[i](at)) > 0.3)) n++;
        }
        if (n > (bottom - top) * 0.85) return step < 0 ? Math.min(from, Math.max(to, (x + 2 + slack) / k)) : Math.max(from, Math.min(to, (x - 1 - slack) / k));
      }
      return to;
    };
    const x = reach(words[i].x, b.x);
    return { x, y: top / k, w: reach(words[i].x + words[i].w, b.x + w) - x, h: (bottom - top) / k, ...(stroke && { under: { from: stroke.a / k, to: (stroke.b + 1) / k, h: stroke.thick / k, up: (bottom - from + 1) / k } }) };
  });
}

/* ------------------------------ Шрифт ------------------------------ */

/** Слово, его ширина и кегль из слоя распознавания */
type Sample = [text: string, w: number, size: number];

/** Рамка слова кончается вместе с краской, а ширина в шрифте включает поля крайних букв. Сколько их вместе, в долях кегля. */
const FIELD = 0.07;
const long = (list: Sample[]) => list.filter(([text]) => [...text].length > 2);
/** Кегль, при котором слово заняло бы столько места */
const sizeBy = (face: Face, [text, w]: Sample, kern?: boolean) => w / Math.max(0.1, textWidth(face, text, 1, kern) - FIELD);

/** Насколько слова одной строки расходятся в ширине с этим шрифтом и сколько в них букв */
function strayOf(face: Face, group: Sample[], kern?: boolean): { off: number; count: number } {
  const list = long(group).map((s) => [sizeBy(face, s, kern) / s[2], s[0].length] as const);
  if (list.length < 2) return { off: 0, count: 0 };
  const count = list.reduce((sum, [, n]) => sum + n, 0);
  const mean = list.reduce((sum, [r, n]) => sum + r * n, 0) / count;
  return { off: list.reduce((sum, [r, n]) => sum + Math.abs(r / mean - 1) * n, 0), count };
}

/** Семейство. На снимке оно не подписано, но его выдают сами слова: у своего шрифта их ширина расходится меньше всего. */
async function familyOf(book: FontBook, groups: Sample[][]): Promise<string> {
  let best = { id: 'arial', off: Infinity };
  for (const id of ['arial', 'times', 'courier']) {
    const face = await book.face(id);
    const list = groups.map((g) => strayOf(face, g));
    const off = list.reduce((sum, s) => sum + s.off, 0) / list.reduce((sum, s) => sum + s.count, 0);
    if (off < best.off) best = { id, off };
  }
  return best.id;
}

/**
 * Сдвинуты ли друг к другу буквы в парах вроде «РА» и «То»: так набирают браузеры и LibreOffice, а Word не всегда. Если сдвинуты,
 * то с ними ширина слов сойдётся лучше. Когда строк мало или они спорят друг с другом, ответа нет.
 */
function kernOf(face: Face, groups: Sample[][]): boolean | undefined {
  const gain = groups.map((g) => strayOf(face, g).off - strayOf(face, g, true).off);
  const sum = gain.reduce((a, b) => a + b, 0);
  return Math.abs(sum) > Math.hypot(...gain) * 1.5 ? sum > 0 : undefined;
}

/** Размер по ширине слов */
const sizeOf = (face: Face, list: Sample[], kern?: boolean): number => middle((long(list).length ? long(list) : list).map((s) => sizeBy(face, s, kern)));

/* ------------------------------ Слова одной страницы ------------------------------ */

export interface Seen {
  /** Те же слова с настоящим видом: место, шрифт, размер, жирность и цвет взяты со снимка */
  words: Word[];
  /** Цвета слов, какими их задумали: на белом листе и при ровном свете */
  meant: string[];
  /** Места старых букв */
  patches: Patch[];
}

/** Точек на пункт: хватает и для букв, и для линеек таблицы */
const K = 3;
/** Наклон слова в радианах: вправо вниз — больше нуля */
const tiltOf = (w: Word) => ((w.angle > 180 ? w.angle - 360 : w.angle) * Math.PI) / 180;
/** Слова, под которыми на снимке ничего нет */
const BLACK: Inks = { ink: [0, 0, 0], clear: [0, 0, 0], paper: [255, 255, 255], light: false, deep: 1, tint: () => 0 };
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

/**
 * Лист положили криво, и распознаватель записал слова под тем же углом. Строки и толщину букв ищем у таких же слов без наклона:
 * базовая линия проходит у них под серединой. Круче 15° — это уже надпись вбок, в строку она не встаёт.
 */
const lying = (w: Word) => Math.abs(tiltOf(w)) < 0.26;
function upright(w: Word): Word {
  const a = tiltOf(w);
  if (!a) return w;
  const { bx = w.x, ...rest } = w;
  const wide = lengthOf(w) * Math.cos(a);
  const by = w.by + (Math.tan(a) * wide) / 2;
  return { ...rest, angle: 0, x: bx, y: by - w.size * 0.8, w: wide, h: w.size, by };
}

/**
 * Как наклонены строки. На фото лист лежит криво, а слова в слое чаще всего записаны ровно, каждое на своей высоте: тогда наклон
 * видно по соседям. Строке из одного слова достаётся наклон ближайшей.
 */
function leansOf(lines: { flat: Word[]; was: Word[] }[]): number[] {
  const own = lines.map(({ flat, was }): number | null => {
    const tilt = was.find((w) => tiltOf(w));
    if (tilt) return Math.tan(tiltOf(tilt));
    const at = flat.map((w) => w.x + w.w / 2);
    if (Math.max(...at) - Math.min(...at) < flat[0].size * 4) return null;
    const [cx, cy] = [at, flat.map((w) => w.by)].map((v) => v.reduce((a, b) => a + b) / v.length);
    const lean = flat.reduce((sum, w, i) => sum + (at[i] - cx) * (w.by - cy), 0) / at.reduce((sum, x) => sum + (x - cx) ** 2, 0);
    return Math.abs(lean) < 0.003 ? 0 : Math.max(-0.27, Math.min(0.27, lean));
  });
  return own.map((lean, i) => {
    if (lean !== null) return lean;
    const far = (j: number) => Math.abs(lines[j].flat[0].by - lines[i].flat[0].by) + Math.abs(lines[j].flat[0].x - lines[i].flat[0].x) * 0.1;
    const near = own.map((_, j) => j).filter((j) => own[j] !== null).sort((a, b) => far(a) - far(b));
    return own[near[0]] ?? 0;
  });
}

export interface Row {
  /** Слова, как они стоят в невидимом слое, и как на самом снимке */
  was: Word[];
  words: Word[];
  size: number;
  bold: boolean;
}

export interface Scan {
  /** Семейство шрифта страницы */
  font: string;
  /** Сдвинуты ли друг к другу буквы в парах вроде «РА» и «То». Если по ширине слов этого не видно, ответа нет. */
  kern?: boolean;
  /** Наклон строк в каждом месте листа, если они изогнуты */
  bend: Bend | null;
  rows: Row[];
  /** leave — подчёркивание оставить на листе. Обычно оно уходит вместе со своими словами. */
  see(words: Word[], leave?: boolean): Seen;
}

/** Рассмотреть страницу с распознанным сканом. Дальше про любые её слова можно спрашивать сразу. */
export async function scanned(d: PdfiumDoc, page: number): Promise<Scan> {
  const { width, height } = d.page(page);
  /** Слово за краем листа: лист обрезали, а слой распознавания остался целым. Увидеть его на снимке нельзя. */
  const beyond = (w: Word) => w.x + w.w < 1 || w.y + w.h < 1 || w.x > width - 1 || w.y > height - 1;
  const all = pageWords(d.glyphs(page)).filter((w) => w.hidden && !beyond(w));
  const samples = (list: Word[]) => list.filter((w) => !isRun(w.text)).map((w): Sample => [w.text, w.w, w.size]);
  const placed = (list: Word[], lean: (w: Word) => number, size: number) => list.map((w): Ink => ({ x: w.x, y: w.y, w: w.w, h: w.h, by: w.by, size, lean: lean(w), barred: isRun(w.text) || BARRED.test(w.text), open: airy(w.text, w.w, size || w.size), mark: /[.,:;!?)»”]$/.test(w.text) }));

  const linesOf = (source: Map<Word, Word>) => {
    const found = wordsToLines([...source.keys()]).map(({ words }) => ({ flat: words, was: words.map((w) => source.get(w)!) }));
    const leans = leansOf(found);
    return found.map((l, i) => ({ ...l, lean: leans[i] }));
  };
  const found = linesOf(new Map(all.filter(lying).map((w) => [upright(w), w])));
  const frames = found.flatMap(({ flat, lean }) => placed(flat, () => lean, 0).map((w, n): Slab => ({ ...inked({ ...w, size: flat[n].size }), lean })));
  const even = evened(d.render(page, K, { annots: false }), K, [...frames, ...all.filter((w) => !lying(w)).map((w) => aside(w, 0, lengthOf(w), -w.size * 0.92, w.size * 0.28))]);
  const settled = (list: typeof found) => list.map((l) => ({ ...l, words: settle(even, l.flat, l.lean) }));
  let lines = settled(found);
  const fit = fitted(even, lines);
  if (fit) lines = settled(linesOf(fit));
  // У корешка книги строка гнётся, и у каждого слова наклон свой
  const bend = bendOf(lines.map((l) => l.words.map((w) => ({ x: w.x + w.w / 2, y: w.by, size: w.size }))));
  const leanOf = (r: number) => (w: Word) => Math.max(-0.27, Math.min(0.27, bend?.(w.x + w.w / 2, w.by) ?? lines[r].lean));
  const book = await ruler();
  const font = await familyOf(book, lines.map((l) => samples(l.flat)));
  const [light, heavy] = [await book.face(font), await book.face(font, { bold: true })];
  // Рамки слоя у отдельных слов бывают мимо, а краска не ошибается, только края у неё размыты: насколько, видно по всему листу
  const blur = middle(lines.flatMap((l) => l.words.flatMap((w, i) => (letters(w.text) > 2 ? [w.w - l.flat[i].w] : []))));
  const covers = lines.map((l) => samples(l.words.map((w) => ({ ...w, w: Math.max(w.w * 0.5, w.w - blur) }))));
  const kern = kernOf(light, covers);
  const measured = covers.map((cover, i) => {
    const { size } = lines[i].was[0];
    return { thin: sizeOf(light, cover, kern) || size, fat: sizeOf(heavy, cover, kern) || size, sure: long(cover).length > 0 };
  });
  // По одной цифре в ячейке кегль не узнать: берём его у соседей по строке таблицы
  const sizes = measured.map((own, i) => {
    if (own.sure) return own;
    const { by, x } = lines[i].words[0];
    const far = (j: number) => Math.abs(lines[j].words[0].by - by) * 4 + Math.abs(lines[j].words[0].x - x);
    const near = measured[measured.map((_, j) => j).filter((j) => measured[j].sure).sort((a, b) => far(a) - far(b))[0]];
    return near && Math.abs(own.thin / near.thin - 1) < 0.5 ? near : own;
  });
  const framed = lines.map((l, i) => placed(l.words, leanOf(i), sizes[i].thin));
  const common = inksOf(even, framed.flat().map(bodied)) ?? BLACK;
  const usual = common.deep;
  const inks = framed.map((list) => inksOf(even, list.map(bodied)) ?? BLACK);
  const fat = boldOf(lines.map((l, i) => {
    const frames = framesOf(even, inks[i], framed[i]);
    // Краска всего листа измерена точнее, чем одной строки. Своя нужна только бледным строкам и белым буквам на тёмной полосе.
    const deep = !inks[i].light && inks[i].deep > usual * 0.7 ? usual : inks[i].deep;
    return l.words.map((w, n) => {
      const { thin, fat: wide } = sizes[i];
      const [from, to] = [Math.max(frames[n].x, w.x - thin * 0.1), Math.min(frames[n].x + frames[n].w, w.x + w.w + thin * 0.1)];
      const [top, low] = [Math.max(frames[n].y, w.by - thin * (above(w.text) + 0.06)), Math.min(frames[n].y + frames[n].h, w.by + thin * (below(w.text) + 0.05))];
      const prev = l.words[n - 1];
      return {
        letters: w.text.match(/[\p{L}\p{N}№%&§@#$€£₽]/gu)?.length ?? 0, mass: massOf(even, inks[i], deep, { x: from, y: top, w: Math.max(0, to - from), h: Math.max(0, low - top), lean: framed[i][n].lean }),
        thin: bodyOf(light, w.text, thin), fat: bodyOf(heavy, w.text, wide), far: !!prev && w.x - prev.x - prev.w > thin * 1.5, light: inks[i].light,
      };
    });
  }));
  const looks = lines.map((l, i) => {
    const count = (list: Word[]) => list.reduce((n, w) => n + letters(w.text), 0);
    const bold = count(l.words.filter((_, n) => fat[i][n])) > count(l.words) / 2;
    return { bold, size: bold ? sizes[i].fat : sizes[i].thin };
  });
  const body = middle(lines.flatMap((l, i) => (looks[i].bold ? [] : l.words.map(() => looks[i].size))));
  const rows = lines.map(({ was, words }, i): Row => {
    const { bold, size: own } = looks[i];
    // Строки одного текста отличаются на доли пункта только из-за промахов измерения
    return { was, words: words.map((w, n) => ({ ...w, bold: fat[i][n] })), bold, size: neat(Math.abs(own / body - 1) < 0.05 ? body : own) };
  });
  const range = (list: number[]) => Math.max(...list) - Math.min(...list);
  const white = common.paper.map((v) => (v / Math.max(1, ...common.paper)) * 255);
  /**
   * Обычная краска листа и есть чёрная, как бы бледно её ни напечатали, а буквы светлее бумаги — белые.
   * Цветной считаем ту, что отличается от них оттенком: на жёлтом фото желтеет всё сразу.
   */
  const meantOf = ({ clear, light: pale, deep }: Inks): string => {
    const own = pale ? white : common.clear;
    if (range(clear.map((v, c) => v - own[c])) > (pale ? 70 : 45) || (!pale && range(own) > 60)) return hex(clear);
    return pale ? '#ffffff' : deep > usual * 0.7 || Math.max(...clear) < 100 ? '#000000' : hex(clear);
  };

  /** Полоска не залезает на соседей: вбок до середины промежутка, вверх и вниз до букв соседних строк. На кривом листе она наклонена вместе со строкой. */
  const trim = (b: Frame, w: Word, size: number, mine: Set<Word>, lean: number): Frame & { lean?: number } => {
    let [x0, y0, x1, y1] = [b.x, b.y, b.x + b.w, b.y + b.h];
    for (const r of rows) for (const n of r.words) {
      if (mine.has(n)) continue;
      // Высота соседа над серединой нашего слова
      const by = n.by + (w.x + w.w / 2 - n.x - n.w / 2) * lean;
      if (Math.abs(by - w.by) < size * 0.5) {
        if (n.x >= w.x + w.w * 0.9) x1 = Math.min(x1, Math.max(w.x + w.w, (w.x + w.w + n.x) / 2));
        else if (n.x + n.w <= w.x + w.w * 0.1) x0 = Math.max(x0, Math.min(w.x, (n.x + n.w + w.x) / 2));
      } else if (n.x < x1 && n.x + n.w > x0) {
        if (by < w.by) y0 = Math.max(y0, Math.min(by + below(n.text) * r.size, w.by - size * above(w.text)));
        else y1 = Math.min(y1, Math.max(by - above(n.text) * r.size, w.by + size * below(w.text)));
      }
    }
    const slide = ((x0 + x1 - b.x * 2 - b.w) / 2) * lean;
    const up = (b.under?.up ?? 0) - b.y - b.h + y1;
    return { x: x0, y: y0 + slide, w: x1 - x0, h: y1 - y0, ...(lean && { lean }), ...(b.under && up > 0 && { under: { ...b.under, up } }) };
  };

  const known = new Map<number, Stroke[]>();
  const strokes = (r: number) => {
    const list = known.get(r) ?? strokesOf(even, inks[r], placed(rows[r].words, leanOf(r), rows[r].size));
    known.set(r, list);
    return list;
  };

  return {
    font,
    kern,
    bend,
    rows,
    see(words, leave) {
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
      const meant: string[] = [];
      const seen = words.map((w): Word => ({ ...w, font, serif: font === 'times', mono: font === 'courier', italic: false }));
      for (const [r, row] of rows.entries()) {
        const own = row.words.filter((w) => mine.has(w));
        if (!own.length) continue;
        const boxes = framesOf(even, inks[r], placed(own, leanOf(r), row.size), leave ? [] : strokes(r));
        for (const [i, word] of own.entries()) {
          const at = spots.findIndex((s) => s?.word === word);
          const old = words[at];
          const lean = leanOf(r)(word);
          const body = bodied({ ...word, size: row.size, lean });
          const own = letters(word.text) ? inksOf(even, [body]) : null;
          const other = !!own && hued(even, own, inks[r], body);
          // В слове из одной-двух букв измерять почти нечего: оно такое же, как вся строка, если только не другого цвета
          const ink = own && (letters(word.text) > 2 || other) ? own : inks[r];
          const tilt = tiltOf(old);
          const by = word.by - (Math.tan(tilt) * word.w) / 2;
          const place = tilt ? { bx: word.x, by, ...aside({ ...old, bx: word.x, by }, 0, word.w / Math.cos(tilt), -row.size * 0.9, row.size * 0.22) } : { x: word.x, w: word.w, by };
          Object.assign(seen[at], { ...place, size: row.size, bold: word.bold, color: hex(ink.ink) });
          meant[at] = meantOf(ink);
          patches.push({
            ...trim(boxes[i], word, row.size, mine, lean), ink: hex((other ? ink : inks[r]).ink),
            // Рамки невидимых слов соседних строк порой заходят друг на друга, поэтому берём середину
            word: tilt ? aside(old, lengthOf(old) * 0.05, lengthOf(old) * 0.95, -old.size * 0.45, -old.size * 0.25) : { x: old.x + Math.min(0.4, old.w * 0.05), y: old.y + old.h * 0.25, w: old.w - Math.min(0.8, old.w * 0.1), h: old.h * 0.5 },
          });
        }
      }
      // Слово, стоящее боком, строки не образует. Размер считаем по длине, а закрываем от верха букв до хвостов.
      for (const [i, w] of words.entries()) if (!spots[i]) {
        const length = lengthOf(w);
        const core = aside(w, length * 0.05, length * 0.95, -w.size * 0.45, -w.size * 0.25);
        // За краем листа закрывать нечего, такое слово есть только в слое
        if (beyond(w)) {
          meant[i] = '#000000';
          patches.push({ x: w.x, y: w.y, w: 0, h: 0, word: core });
          continue;
        }
        const size = neat(sizeOf(light, [[w.text, length, w.size]], kern) || w.size);
        const box = aside(w, -size * 0.12, length + size * 0.12, -size * 0.92, size * 0.28);
        const ink = inksOf(even, [box]) ?? BLACK;
        Object.assign(seen[i], { ...aside(w, 0, length, -size * 0.9, size * 0.22), size, color: hex(ink.ink) });
        meant[i] = meantOf(ink);
        patches.push({ ...box, ink: hex(ink.ink), word: aside(w, length * 0.05, length * 0.95, -size * 0.6, -size * 0.2) });
      }
      return { words: seen, meant, patches };
    },
  };
}

/**
 * Буквы страницы такими, какими их видно. У слов распознанного скана шрифт, размер и цвет в файле случайные, их берём со снимка.
 * Полоски закрывают сами нарисованные буквы: они нужны тому, кто печатает текст поверх снимка. under — и подчёркивание тоже.
 */
export async function seenGlyphs(d: PdfiumDoc, page: number, under = false): Promise<{ glyphs: Glyph[]; patches: Patch[] }> {
  const glyphs = d.glyphs(page);
  if (!glyphs.some((g) => g.hidden)) return { glyphs, patches: [] };
  const all = pageWords(glyphs);
  const own = lettersOf(all, glyphs);
  const drawn = all.map((_, i) => i).filter((i) => all[i].hidden);
  const { words, meant, patches } = (await scanned(d, page)).see(drawn.map((i) => all[i]), !under);
  const now = new Map(drawn.flatMap((i, k) => own[i].map((g) => [g, { ...words[k], color: meant[k] }] as const)));
  // Краска у каждого слова снимка чуть своя: похожие цвета сводим к одному
  const tones: number[][] = [];
  const calm = (color: string): string => {
    const c = [1, 3, 5].map((k) => parseInt(color.slice(k, k + 2), 16));
    const like = tones.find((v) => v.every((x, k) => Math.abs(x - c[k]) < 30));
    if (!like) tones.push(c);
    return hex(like ?? c);
  };
  const wear = ({ by, size, font, bold, italic, serif, mono, color }: Word) => ({ by, size, font, bold, italic, serif, mono, color: calm(color) });
  return { glyphs: glyphs.map((g) => (now.has(g) ? { ...g, ...wear(now.get(g)!) } : g)), patches };
}

/** Меньше этого рамки расходятся со словами и у хорошего слоя: края букв на снимке мягкие */
const LOOSE = 0.05;

/**
 * Чужая программа порой пишет слой своим шрифтом и ширину под снимок не подгоняет: рамки выходят уже или шире самих слов. Тогда края
 * слов берём по краске, а пока рамки верны, менять нечего.
 */
function fitted(even: Even, lines: { flat: Word[]; was: Word[]; words: Word[]; lean: number }[]): Map<Word, Word> | null {
  const boxes = new Map(lines.flatMap(({ flat, was, words, lean }) => flat.map((w, i) => [{ ...w, by: words[i].by }, { lean, was: was[i] }] as const)));
  const rows = wordsToLines([...boxes.keys()], Infinity).map((r) => r.words);
  const look = (part: number) => rows.map((words) => spread(even, words.map((w) => ({ ...w, w: w.w / part })), boxes.get(words[0])!.lean));
  const own = look(1);
  const parts = rows.flatMap((words, r) => words.flatMap((w, i) => (letters(w.text) > 2 ? [w.w / own[r][i].w] : [])));
  if (middle(parts.map((p) => Math.abs(p - 1))) < LOOSE) return null;
  // У последнего слова строки соседа нет, и далеко за рамку мы не смотрим. Насколько она мимо, видно по остальным словам.
  const better = look(middle(parts));
  return new Map(rows.flatMap((words, r) => words.map((w, i) => [better[r][i], boxes.get(w)!.was] as const)));
}

/** Слова строки от края до края их краски */
function spread(even: Even, words: Word[], lean: number): Word[] {
  const size = words[0].size * 0.9 * K;
  const inks = inksOf(even, words.map((w) => bodied({ ...w, size: size / K, lean })));
  if (!inks) return words;
  // Вокруг слов оставляем место: рамка бывает уже слова, а линейки таблицы выше и ниже букв
  const [x0, up] = [Math.floor(words[0].x * K - size * 2), Math.ceil(size)];
  const [width, height] = [Math.ceil(Math.max(...words.map((w) => w.x + w.w)) * K + size * 2) - x0, Math.ceil(size * 1.4)];
  const ink = new Uint8Array(width * height);
  words.forEach((w, i) => {
    const low = sunk({ ...w, lean }, K);
    const next = words[i + 1];
    for (let x = i ? Math.round(w.x * K) - x0 : 0; x < (next ? Math.round(next.x * K) - x0 : width); x++) for (let y = 0; y < height; y++) if (inks.tint(x0 + x, Math.round(w.by * K) - up + y + low(x0 + x)) > 0.35) ink[y * width + x] = 1;
  });
  return spansOf({ width, height, ink }, { size, slope: lean, base: () => up }, words.map((w) => ({ from: w.x * K - x0, to: (w.x + w.w) * K - x0 }))).map(({ from, to }, i) => ({ ...words[i], x: (x0 + from) / K, w: (to - from) / K }));
}

/** Распознаватель промахивается: у коротких слов на пару пунктов вбок, у чисел в таблице на пункт вверх. Место уточняем по самой краске. */
function settle(even: Even, words: Word[], lean: number): Word[] {
  const size = words[0].size * 0.9;
  const inks = inksOf(even, words.map((w) => bodied({ ...w, size, lean })));
  if (!inks) return words;
  const low = words.map((w) => sunk({ ...w, lean }, K));

  const spans = words.map((w) => ({ from: w.x * K, to: (w.x + w.w) * K, text: w.text }));
  // Черты толще двух пунктов под словами не бывает, и ещё точка уходит на её мягкий край
  const { foot } = footOf(spans, { size: size * K, thick: K * 2 + 1, reach: Math.round(size * 0.3 * K) }, (i, x, v) => inks.tint(x, Math.round(words[i].by * K) + v + low[i](x)));

  let left = -Infinity;
  return words.map((w, i) => {
    const by = w.by + foot / K;
    const [top, end] = [Math.round((by - size * 0.75) * K), Math.round(by * K)];
    const inky = (x: number) => {
      for (let y = top; y < end; y++) if (inks.tint(x, y + low[i](x)) > 0.35) return true;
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
