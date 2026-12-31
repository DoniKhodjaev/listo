import { UserError, type OutFile, type PdfFile } from '@/core/env';
import { layerText } from '@/core/layout';
import { dotted } from '@/core/ocr/place';
import { readSheet, type Hands, type Sheet } from '@/core/ocr/sheet';
import { leastOf } from '@/core/ocr/underline';
import type { OcrPageResult } from '@/core/ops/text';
import { baseName, plural } from '@/core/pages';
import type { Box } from '@/core/pdfium';
import { call, tight } from '@/worker/client';
import { View } from '@/worker/views';
import { ocrLangs } from '@/app/settings';
import { t } from '@/i18n';
import { Gate, inTurns } from './gate';
import { finder, findStrips, letters, readLetters, type Wait } from './nets';
import { readers, readersCount, readStrips } from './tesseract';
import { readWhole, readWholePart } from './whole-page';

/**
 * Готовая к чтению страница занимает десятки мегабайт, поэтому впрок держим одну, а не весь документ. Где памяти мало, страницы
 * идут строго по одной: искать строки и читать их сразу тогда не приходится, а строки одной страницы читают всё равно несколько.
 */
const atOnce = () => (tight ? 1 : readersCount() + 1);
const pages = new Gate(atOnce);
const files = new Gate(() => (tight ? 1 : readersCount()));

/** Нейросети не запустились: нет связи, не хватило памяти или браузер слишком старый. Это не повод оставить человека без текста */
class Blind extends Error {}

/**
 * Лист проходит три шага, и потоки каждого держат сотни мегабайт. Пока листы идут, они нужны следующему, а за последним закрываем их
 * сразу: память понадобится следующему шагу. Листы считаем по всем файлам вместе. left — сколько ещё не прошло этот шаг
 */
const steps = [{ by: finder, left: 0 }, { by: readers, left: 0 }, { by: letters, left: 0 }];
const [FOUND, HEARD, READ] = [1, 2, 3];

/** Впереди новый лист. В ответе — чем отметить, сколько шагов он прошёл */
function sheet(): (count: number) => void {
  let done = 0;
  for (const s of steps) s.left++;
  return (count) => {
    for (; done < count; done++) if (!--steps[done].left) steps[done].by.rest();
  };
}

/** Кто читает снимок: строки и сомнительные места достаются нейросетям, всё остальное — Tesseract */
function hands(w: Wait, passed: (count: number) => void = () => {}): Hands {
  const net = <T>(work: Promise<T>) => work.catch((e: Error) => {
    w.signal?.throwIfAborted();
    throw new Blind(e.message);
  });
  return {
    find: (page) => net(findStrips(page, w)).then((found) => {
      passed(FOUND);
      return found;
    }),
    hear: (strips, langs) => readStrips(strips, langs, w.signal),
    see: (parts, kind) => {
      // Иероглифы читают вперемежку с Tesseract, остальные сомнительные места — после него
      if (kind !== 'han') passed(HEARD);
      return net(readLetters(parts, kind, w));
    },
  };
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
  // Сколько в файле листов, узнаем позже, а один считаем уже сейчас: файл может ещё ждать своей очереди
  const sheets = [sheet()];
  return files.pass(() => readFile(input, o, ctx, sheets), ctx.signal).finally(() => { for (const passed of sheets) passed(READ); });
}

/** blind помнит на весь файл, что нейросетей нет: незачем ждать их на каждой странице */
async function readOne(view: View, page: { index: number; width: number }, o: OcrOptions, blind: { yes: boolean }, w: Wait, passed: (count: number) => void): Promise<Sheet> {
  if (!blind.yes) try {
    const { gray, leaders } = await view.scan(page.index, o.dpi, o.clean, w.signal, { gray: true, under: leastOf(o.langs) < 1 });
    const scale = gray!.width / page.width;
    const r = await readSheet(gray!, o.langs, scale, hands(w, passed), o);
    return r.turn ? r : { ...r, words: dotted(r.words, leaders, scale) };
  } catch (e) {
    if (!(e instanceof Blind)) throw e;
    blind.yes = true;
  }
  return readWhole(view, page, o, w.signal);
}

async function readFile(input: PdfFile, o: OcrOptions, ctx: Ctx, sheets: ReturnType<typeof sheet>[]): Promise<OutFile[]> {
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
  const blind = { yes: false };
  if (plan.pages.length) {
    while (sheets.length < plan.pages.length) sheets.push(sheet());
    let begun = 0;
    const view = await View.open(file);
    try {
      const turns = new Map<number, number>();
      let done = 0;
      const total = plan.pages.length;
      const say = (label: string) => ctx.progress(0.04 + (done / total) * 0.9, label);
      ctx.progress(0.03, t('Готовлю распознавание'));
      const readPage = async (page: (typeof plan.pages)[number]): Promise<OcrPageResult> => {
        const passed = sheets[begun++];
        const r = await readOne(view, page, o, blind, { signal: ctx.signal, say }, passed).finally(() => passed(READ));
        if (r.turn) turns.set(page.index, r.turn);
        trust += r.trust / total;
        done++;
        say(t`Распознано страниц: ${done} из ${total}`);
        return { index: page.index, words: r.words, trust: r.trust };
      };
      const results = await inTurns(plan.pages, atOnce(), (p) => pages.pass(() => readPage(p), ctx.signal));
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
    : t`Распознано: ${plan.pages.length} ${plural(plan.pages.length, 'страница', 'страницы', 'страниц')}, уверенность ${Math.min(99, Math.round(trust))}%`
    + (redrawn ? t`. Страниц с испорченным текстом: ${redrawn}, вместо них стоят снимки с новым текстом` : '')
    + (blind.yes ? t('. Модель для трудных сканов не загрузилась, поэтому ошибок может быть больше') : '');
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
  const langs = ocrLangs();
  try {
    const { gray } = await view.scan(page, 300, true, signal, { region, gray: true, under: leastOf(langs) < 1 });
    const { words } = await readSheet(gray!, langs, gray!.width / region.w, hands({ signal }), { turn: false });
    if (words.length) return layerText(words, region.w);
  } catch (e) {
    if (!(e instanceof Blind)) throw e;
  }
  return readWholePart(view, page, region, langs, signal);
}
