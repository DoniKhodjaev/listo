/** Лист целиком читает один Tesseract. Запасной путь: им пользуемся, когда нейросети не загрузились */
import { PSM } from 'tesseract.js';
import { dotted } from '@/core/ocr/place';
import type { Sheet } from '@/core/ocr/sheet';
import type { LayerWord } from '@/core/ops/text';
import type { Box } from '@/core/pdfium';
import type { Leader } from '@/core/pixels';
import type { View } from '@/worker/views';
import { readers } from './tesseract';

interface Read {
  words: LayerWord[];
  /** Средняя уверенность, 0..100 */
  trust: number;
  text: string;
  /** Строки идут сверху вниз: Tesseract читает и такой лист, но слова в нём перемешаны */
  sideways: boolean;
}

/** Сколько букв в словах, которые стоят прямо. Короткие не в счёт: «и» бывает выше своей ширины и на ровном листе */
const upright = (words: LayerWord[]) => words.reduce((s, w) => s + (w.text.length > 2 && w.w > w.h ? w.text.length : 0), 0);
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
/** Какую часть кегля занимает слово по высоте: есть ли в нём верхние и нижние выносные */
const LOW = /[gjpqyруфцщд|/()[\],;]/u;
const shape = (text: string) => (/[\p{Lu}\dbdfhkltбёй|/()[\]!?]/u.test(text) ? 0.71 : 0.5) + (LOW.test(text) ? 0.2 : 0);

/** Кружок в начале пункта Tesseract читает как «+», «»» или «е». Узнаём его по размеру и по тому, что он висит над строкой. */
function isBullet(w: Tesseract.Word, l: Tesseract.Line, size: number): boolean {
  const { x0, y0, x1, y1 } = w.bbox;
  const [wide, high] = [x1 - x0, y1 - y0];
  const rise = (l.baseline.y0 - (y0 + y1) / 2) / size;
  return w.text.trim().length === 1 && l.words.length > 1 && high < size * 0.42 && high > size * 0.12 && wide < high * 1.5 && high < wide * 1.5 && rise > 0.12 && rise < 0.5;
}

/** В одной строке Tesseract порой соединяет две колонки, а стоят они на разной высоте. Поправляем базовую линию каждой по самим буквам. */
function shifts(l: Tesseract.Line, size: number): (w: Tesseract.Word) => number {
  const line = l.baseline;
  const parts: Tesseract.Word[][] = [];
  for (const w of l.words) {
    const last = parts.at(-1)?.at(-1);
    if (last && w.bbox.x0 - last.bbox.x1 < size * 1.6) parts.at(-1)!.push(w);
    else parts.push([w]);
  }
  if (!line || line.x1 === line.x0 || parts.length < 2) return () => 0;
  const by = (w: Tesseract.Word) => line.y0 + ((line.y1 - line.y0) / (line.x1 - line.x0)) * ((w.bbox.x0 + w.bbox.x1) / 2 - line.x0);
  const moves = new Map(parts.flatMap((p) => {
    // Слово, к рамке которого прилипла линейка таблицы, выше положенного: по нему не судим
    const d = middle(p.filter((w) => /[\p{L}\p{N}]/u.test(w.text) && w.bbox.y1 - w.bbox.y0 < (shape(w.text) + 0.2) * size).map((w) => w.bbox.y1 - (LOW.test(w.text) ? size * 0.2 : 0) - by(w)));
    return p.map((w) => [w, Math.abs(d) < size * 0.5 ? d : 0] as const);
  }));
  return (w) => moves.get(w) ?? 0;
}

async function readCanvas(canvas: OffscreenCanvas, langs: string[], scale: number, signal?: AbortSignal, leaders: Leader[] = [], layout = PSM.AUTO): Promise<Read> {
  const rest = layout === PSM.SPARSE_TEXT;
  const { data } = await readers.use(langs, signal, async (r) => {
    // Каждый раз заново: распознаватель помнит прошлую разметку, а у нового она рассчитана на один абзац
    await r.setParameters({ tessedit_pageseg_mode: layout, user_defined_dpi: String(Math.round(scale * 72)), tessedit_do_invert: '1' });
    return r.recognize(canvas as never, {}, { blocks: true, text: true });
  });
  // Память холста возвращаем сразу, не дожидаясь сборщика мусора
  canvas.width = canvas.height = 0;
  const words: LayerWord[] = [];
  let sum = 0;
  let weight = 0;
  const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  // Кегль меряем по строке целиком: у слова «на» нет ни верхних, ни нижних выносных
  const rows = lines.map((l) => (l.rowAttributes?.rowHeight || l.bbox.y1 - l.bbox.y0) / scale / 0.92);
  // Строку через две колонки Tesseract меряет вместе с перекосом листа. Если буквы заметно мельче, верим буквам.
  const letters = lines.map((l) => middle(l.words.map((w) => (w.bbox.y1 - w.bbox.y0) / scale / shape(w.text))));
  const k = middle(rows.map((s, i) => s / letters[i]).filter(Number.isFinite)) || 1;
  const sizes = rows.map((s, i) => (lines[i].words.length > 2 && Math.abs(s / (letters[i] * k) - 1) > 0.13 ? letters[i] * k : s));
  const usual = middle(sizes);
  lines.forEach((l, i) => {
    const size = Math.abs(sizes[i] - usual) < usual * 0.14 ? usual : sizes[i];
    const drop = shifts(l, size * scale);
    for (const w of l.words) {
      const dot = w === l.words[0] && isBullet(w, l, size * scale);
      const text = dot ? '•' : w.text.trim();
      if (!text) continue;
      sum += w.confidence * text.length;
      weight += text.length;
      // Грязь на скане превращается в одиночные знаки с низкой уверенностью
      if (!dot && w.confidence < (rest ? 60 : /[\p{L}\p{N}]/u.test(text) ? 25 : 55) || (rest && !/[\p{L}\p{N}]{2}/u.test(text))) continue;
      const { x0, y0, x1, y1 } = w.bbox;
      const line = l.baseline;
      const cx = (x0 + x1) / 2;
      const slope = line && line.x1 !== line.x0 ? (line.y1 - line.y0) / (line.x1 - line.x0) : 0;
      words.push({ text, x: x0 / scale, y: y0 / scale, w: (x1 - x0) / scale, h: (y1 - y0) / scale, size, by: line ? (line.y0 + slope * (cx - line.x0) + drop(w)) / scale : undefined });
    }
  });
  const long = words.reduce((s, w) => s + (w.text.length > 2 ? w.text.length : 0), 0);
  return { words: dotted(words, leaders, scale), trust: weight ? sum / weight : 0, text: data.text ?? '', sideways: upright(words) < long / 2 };
}

function toCanvas(bmp: ImageBitmap, turn = 0): OffscreenCanvas {
  const side = turn % 180 !== 0;
  const c = new OffscreenCanvas(side ? bmp.height : bmp.width, side ? bmp.width : bmp.height);
  // Без видеокарты: страницу всё равно сразу читать обратно, а память карты занимать незачем
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((turn * Math.PI) / 180);
  g.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
  return c;
}

/** Страница лежит на боку или вверх ногами? Проверяем уменьшенной копией. */
async function findTurn(view: View, page: number, langs: string[], now: Read, signal?: AbortSignal): Promise<number> {
  const bmp = (await view.scan(page, 130, true, signal)).bitmap!;
  const score = (r: Read) => (r.trust / 100) ** 2 * upright(r.words);
  let best = { turn: 0, score: score(now) * 1.35 + 4 };
  for (const turn of now.sideways ? [90, 270] : [90, 270, 180]) {
    const s = score(await readCanvas(toCanvas(bmp, turn), langs, 130 / 72, signal));
    if (s > best.score) best = { turn, score: s };
  }
  bmp.close();
  return best.turn;
}

export async function readWhole(view: View, { index, width }: { index: number; width: number }, o: { langs: string[]; dpi: number; clean: boolean; turn: boolean }, signal?: AbortSignal): Promise<Sheet> {
  const { bitmap, leaders } = await view.scan(index, o.dpi, o.clean, signal);
  const bmp = bitmap!;
  try {
    const scale = bmp.width / width;
    let r = await readCanvas(toCanvas(bmp), o.langs, scale, signal, leaders);
    if (o.turn && (r.trust < 62 || r.words.length < 4 || r.sideways)) {
      const turn = await findTurn(view, index, o.langs, r, signal);
      if (turn) {
        r = await readCanvas(toCanvas(bmp, turn), o.langs, scale, signal);
        return { words: r.words, trust: r.trust, turn };
      }
    }
    const read = r.words.map((w) => ({ x: w.x - w.size! * 0.1, y: Math.min(w.y, w.by! - w.size! * 0.8), w: w.w + w.size! * 0.2, h: Math.max(w.h, w.size!) + w.size! * 0.1 }));
    const { bitmap: rest } = await view.scan(index, o.dpi, o.clean, signal, { read });
    if (!rest) return { words: r.words, trust: r.trust, turn: 0 };
    // Остатки страницы читаем как разрозненные надписи: обычная разметка их уже пропустила
    const more = await readCanvas(toCanvas(rest), o.langs, scale, signal, [], PSM.SPARSE_TEXT);
    rest.close();
    return { words: [...r.words, ...more.words], trust: r.trust, turn: 0 };
  } finally {
    bmp.close();
  }
}

/** Прочитать кусок страницы, вырезанный ножницами */
export async function readWholePart(view: View, page: number, region: Box, langs: string[], signal?: AbortSignal): Promise<string> {
  const bmp = (await view.scan(page, 300, true, signal, { region })).bitmap!;
  try {
    // Одинокое слово разметка целого листа порой не замечает, тогда читаем кусок как один абзац
    for (const layout of [PSM.AUTO, PSM.SINGLE_BLOCK]) {
      const { text } = await readCanvas(toCanvas(bmp), langs, 300 / 72, signal, [], layout);
      if (text.trim()) return text.replace(/\n{3,}/g, '\n\n').trim();
    }
    return '';
  } finally {
    bmp.close();
  }
}
