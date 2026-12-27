import { createWorker, PSM, type Worker as Reader } from 'tesseract.js';
import { UserError, type OutFile, type PdfFile } from '@/core/env';
import type { LayerWord, OcrPageResult } from '@/core/ops/text';
import type { Leader } from '@/core/pixels';
import { baseName, plural } from '@/core/pages';
import type { Box } from '@/core/pdfium';
import { call } from '@/worker/client';
import { View } from '@/worker/views';
import { ocrLangs, useSettings } from '@/app/settings';
import { t } from '@/i18n';
import { Gate, inTurns } from './gate';
import { OCR_LANGS } from './langs';

const LOCAL = new Set(['rus', 'eng']);

const base = () => new URL('./vendor/tesseract/', document.baseURI).href;
/** Адрес словаря служит и ключом в кэше: по нему же его ищет public/ocr-worker.js */
const remote = (code: string) => `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`;

const title = (code: string) => OCR_LANGS.find(([c]) => c === code)?.[1] ?? code;

/** Скачать язык в кэш браузера. Дальше он работает и без интернета. */
async function ensureLang(code: string): Promise<void> {
  if (LOCAL.has(code)) return;
  let box: Cache;
  try {
    box = await caches.open('listo-ocr');
  } catch {
    throw new UserError(t`Язык «${title(code)}» некуда сохранить: браузер закрыл хранилище. Откройте приложение в обычном окне, не в режиме инкогнито.`);
  }
  if (await box.match(remote(code))) return;
  let r: Response;
  try {
    r = await fetch(remote(code));
  } catch {
    throw new UserError(navigator.onLine ? t('Сервер со словарями не отвечает. Проверьте интернет или попробуйте позже.') : t`Язык «${title(code)}» нужно скачать один раз, а интернета нет`);
  }
  if (!r.ok) throw new UserError(t`Не удалось загрузить язык «${title(code)}»`);
  // Заголовки сервера не переносим: иначе браузер сам распакует архив, и Tesseract его не узнает
  await box.put(remote(code), new Response(await r.arrayBuffer(), { headers: { 'Content-Type': 'application/octet-stream' } }));
}

/* ---------- Распознаватели: несколько страниц сразу ---------- */

const readersCount = () => Math.max(1, useSettings.getState().workers);
/** Готовая к чтению страница занимает десятки мегабайт, поэтому впрок держим одну, а не весь документ */
const pages = new Gate(() => readersCount() + 1);
const files = new Gate(readersCount);

class Readers {
  private free: Reader[] = [];
  /** Каждый распознаватель помнит свои языки: рядом могут идти два задания с разными словарями */
  private all = new Map<Reader, string>();
  private making = 0;
  private wait: (() => void)[] = [];
  private idle = 0;

  async use<T>(langs: string[], signal: AbortSignal | undefined, fn: (r: Reader) => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    clearTimeout(this.idle);
    const key = langs.join('+');
    const limit = readersCount();
    let r = this.pick(key, limit);
    while (!r && this.all.size + this.making >= limit) {
      await this.turn(signal);
      r = this.pick(key, limit);
    }
    if (!r) {
      this.making++;
      try {
        r = await this.make(langs);
        this.all.set(r, key);
      } finally {
        this.making--;
        if (!r) this.next();
      }
    }
    const reader = r;
    const stop = () => this.drop(reader);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      signal?.throwIfAborted();
      return await new Promise<T>((ok, no) => {
        signal?.addEventListener('abort', () => no(signal.reason), { once: true });
        fn(reader).then(ok, no);
      });
    } finally {
      signal?.removeEventListener('abort', stop);
      // Остановить могли, пока распознаватель запускался: тогда ему ещё нечего бросать, но и ждать здесь незачем
      if (signal?.aborted) this.drop(reader);
      if (this.all.has(reader)) this.free.push(reader);
      this.next();
      // Каждый распознаватель держит десятки мегабайт: без работы отпускаем через минуту
      this.idle = window.setTimeout(() => this.free.splice(0).forEach((x) => this.drop(x)), 60_000);
    }
  }

  /** Сколько распознавателей заняты или запускаются */
  busy = (): number => this.all.size - this.free.length + this.making;

  /** Свободный распознаватель с нужными языками. Чужой свободный закрываем, если он занимает последнее место */
  private pick(key: string, limit: number): Reader | undefined {
    const i = this.free.findIndex((r) => this.all.get(r) === key);
    if (i >= 0) return this.free.splice(i, 1)[0];
    const other = this.all.size + this.making >= limit ? this.free.shift() : undefined;
    if (other) this.drop(other);
    return undefined;
  }

  /** Подождать своей очереди. Остановленное задание сразу уступает её следующему */
  private async turn(signal?: AbortSignal): Promise<void> {
    let mine = () => {};
    await new Promise<void>((ok) => {
      mine = ok;
      this.wait.push(ok);
      signal?.addEventListener('abort', mine, { once: true });
    });
    if (!signal?.aborted) return;
    const i = this.wait.indexOf(mine);
    if (i >= 0) this.wait.splice(i, 1);
    else this.next();
    signal.throwIfAborted();
  }

  private next(): void {
    this.wait.shift()?.();
  }

  private drop(r: Reader): void {
    if (!this.all.delete(r)) return;
    void r.terminate();
    this.next();
  }

  private async make(langs: string[]): Promise<Reader> {
    await Promise.all(langs.map(ensureLang));
    // О сбое при запуске tesseract.js сообщает только обработчику ошибок, а обещание оставляет висеть
    const r = await new Promise<Reader>((ok, no) => {
      createWorker(langs, 1, {
        workerPath: new URL('./ocr-worker.js', document.baseURI).href,
        corePath: base().replace(/\/$/, ''),
        langPath: `${base()}lang`,
        workerBlobURL: false,
        cacheMethod: 'none',
        gzip: true,
        errorHandler: (e: unknown) => no(new UserError(t`Распознавание не запустилось: ${String((e as Error)?.message ?? e)}`)),
      }).then(ok, no);
    });
    await r.setParameters({ preserve_interword_spaces: '1' });
    return r;
  }
}

const readers = new Readers();
export const busyReaders = readers.busy;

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
    await r.setParameters({ tessedit_pageseg_mode: layout, user_defined_dpi: String(Math.round(scale * 72)) });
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
  // Точки оглавления стёрты перед чтением, возвращаем их в строку между названием и номером
  for (const d of leaders) {
    const by = (d.y + d.h) / scale;
    const near = words.filter((w) => w.by && Math.abs(w.by - by) < (w.size ?? usual) * 0.4);
    if (near.length) words.push({ text: '.'.repeat(d.count), x: d.x / scale, y: d.y / scale, w: d.w / scale, h: d.h / scale, size: near[0].size, by: near[0].by });
  }
  const long = words.reduce((s, w) => s + (w.text.length > 2 ? w.text.length : 0), 0);
  return { words, trust: weight ? sum / weight : 0, text: data.text ?? '', sideways: upright(words) < long / 2 };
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

export interface OcrOptions {
  langs: string[];
  /** Распознать и те страницы, где текст уже есть */
  force: boolean;
  dpi: number;
  clean: boolean;
  turn: boolean;
  deskew: boolean;
  pages?: string;
  output: 'pdf' | 'txt' | 'docx' | 'xlsx' | 'md';
}

export interface Ctx {
  signal?: AbortSignal;
  progress(done: number, label?: string): void;
}

export async function ocr(input: PdfFile, o: OcrOptions, ctx: Ctx): Promise<OutFile[]> {
  if (!o.langs.length) throw new UserError(t('Выберите хотя бы один язык распознавания'));
  return files.pass(() => readFile(input, o, ctx), ctx.signal);
}

async function readFile(input: PdfFile, o: OcrOptions, ctx: Ctx): Promise<OutFile[]> {
  let file = input;
  if (o.deskew) {
    ctx.progress(0.01, t('Выравниваю страницы'));
    const [r] = await call('deskew', [file, { pages: o.pages }], { signal: ctx.signal });
    if (r) file = { name: input.name, bytes: r.bytes };
  }
  const plan = await call('ocrPlan', [file, { force: o.force, pages: o.pages }], { signal: ctx.signal });
  let out: Uint8Array | null = null;
  let trust = 0;
  let redrawn = 0;
  if (plan.pages.length) {
    const view = await View.open(file);
    try {
      const turns = new Map<number, number>();
      let done = 0;
      const total = plan.pages.length;
      ctx.progress(0.03, t('Готовлю распознавание'));
      const readPage = async ({ index, width }: (typeof plan.pages)[number]): Promise<OcrPageResult> => {
        const { bitmap, leaders } = await view.scan(index, o.dpi, o.clean, ctx.signal);
        const bmp = bitmap!;
        try {
          const scale = bmp.width / width;
          let r = await readCanvas(toCanvas(bmp), o.langs, scale, ctx.signal, leaders);
          if (o.turn && (r.trust < 62 || r.words.length < 4 || r.sideways)) {
            const turn = await findTurn(view, index, o.langs, r, ctx.signal);
            if (turn) {
              r = await readCanvas(toCanvas(bmp, turn), o.langs, scale, ctx.signal);
              turns.set(index, turn);
            }
          }
          if (!turns.has(index)) {
            const read = r.words.map((w) => ({ x: w.x - w.size! * 0.1, y: Math.min(w.y, w.by! - w.size! * 0.8), w: w.w + w.size! * 0.2, h: Math.max(w.h, w.size!) + w.size! * 0.1 }));
            const { bitmap: rest } = await view.scan(index, o.dpi, o.clean, ctx.signal, { read });
            if (rest) {
              // Остатки страницы читаем как разрозненные надписи: обычная разметка их уже пропустила
              const more = await readCanvas(toCanvas(rest), o.langs, scale, ctx.signal, [], PSM.SPARSE_TEXT);
              rest.close();
              r.words.push(...more.words);
            }
          }
          trust += r.trust / total;
          ctx.progress(0.04 + (++done / total) * 0.9, t`Распознано страниц: ${done} из ${total}`);
          return { index, words: r.words, trust: r.trust };
        } finally {
          bmp.close();
        }
      };
      const results = await inTurns(plan.pages, readersCount() + 1, (p) => pages.pass(() => readPage(p), ctx.signal));
      for (const angle of new Set(turns.values())) {
        const pages = [...turns].filter(([, a]) => a === angle).map(([i]) => i + 1).join(',');
        const [r] = await call('rotatePages', [file, { angle, pages }], { signal: ctx.signal });
        file = { name: input.name, bytes: r.bytes };
      }
      ctx.progress(0.96, t('Записываю текстовый слой'));
      ({ bytes: out, redrawn } = await call('applyOcr', [file, { pages: results, replace: o.force }], { signal: ctx.signal }));
    } finally {
      view.close();
    }
  } else if (o.output === 'pdf') throw new UserError(t`В файле «${input.name}» уже есть текст на всех страницах. Чтобы распознать его заново, включите «Заменить имеющийся текст».`);

  const pdf: PdfFile = { name: input.name, bytes: out ?? file.bytes, password: out ? undefined : file.password };
  const note = !plan.pages.length ? t('Текст уже был в файле')
    : t`Распознано: ${plan.pages.length} ${plural(plan.pages.length, 'страница', 'страницы', 'страниц')}, уверенность ${Math.round(trust)}%`
    + (redrawn ? t`. Страниц с испорченным текстом: ${redrawn}, вместо них стоят снимки с новым текстом` : '');
  const add = (list: OutFile[]) => list.map((f, i) => (i ? f : { ...f, note }));
  const c = { signal: ctx.signal };
  if (o.output === 'txt') return add(await call('toText', [pdf, { layout: 'flow', dropRunning: false, pageMarks: false, pages: o.pages }], c));
  if (o.output === 'docx') return add(await call('toDocx', [pdf, { pictures: false, dropRunning: false, pageBreaks: true, pages: o.pages }], c));
  if (o.output === 'xlsx') return add(await call('toXlsx', [pdf, { mode: 'auto', numbers: true, pages: o.pages }], c));
  if (o.output === 'md') return add(await call('toMarkdown', [pdf, { pictures: false, dropRunning: false, pages: o.pages }], c));
  return [{ name: t`${baseName(input.name)} с текстом.pdf`, bytes: pdf.bytes, mime: 'application/pdf', note }];
}

/** Прочитать кусок страницы, вырезанный ножницами */
export async function readPart(view: View, page: number, region: Box, signal?: AbortSignal): Promise<string> {
  const bmp = (await view.scan(page, 300, true, signal, { region })).bitmap!;
  try {
    // Одинокое слово разметка целого листа порой не замечает, тогда читаем кусок как один абзац
    for (const layout of [PSM.AUTO, PSM.SINGLE_BLOCK]) {
      const { text } = await readCanvas(toCanvas(bmp), ocrLangs(), 300 / 72, signal, [], layout);
      if (text.trim()) return text.replace(/\n{3,}/g, '\n\n').trim();
    }
    return '';
  } finally {
    bmp.close();
  }
}
