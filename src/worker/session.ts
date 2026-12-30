import type { PdfFile, Raster } from '@/core/env';
import { openPdfium, type Box, type Erase, type ImageRef, type PageInfo, type PdfiumDoc } from '@/core/pdfium';
import { pageBlocks, pageWords, wordsToLines, type Block, type Line, type Word } from '@/core/layout';
import { blankOut, dotLeaders, eraseRules, lettersOnly, toGray, whiten, type Leader } from '@/core/pixels';
import { eraseStamps } from '@/core/ocr/stamp';
import type { Gray } from '@/core/ocr/strips';
import { knownOf, readied, rewrite, type Ask, type Known } from '@/core/scan/retype';
import type { Seen } from '@/core/scanned';

/**
 * Открытые документы для показа на экране. Держим их в памяти движка,
 * чтобы листать и приближать без повторной загрузки.
 */
const docs = new Map<string, { doc: Promise<PdfiumDoc>; size: number }>();
const LIMIT = 16;
/** Движку на всё доступно 2 ГБ, а просмотренный документ занимает до двух своих размеров */
const ROOM = 300 * 1024 * 1024;

export interface ViewInfo {
  pages: PageInfo[];
  hasForm: boolean;
}

export async function viewOpen(key: string, file: PdfFile): Promise<ViewInfo> {
  let d = docs.get(key);
  if (!d) {
    await makeRoom(file.bytes.length);
    d = { doc: openPdfium(file), size: file.bytes.length };
    docs.set(key, d);
    d.doc.catch(() => docs.delete(key));
  }
  const doc = await d.doc;
  return { pages: doc.pages(), hasForm: doc.hasForm };
}

/** Документы, которых давно не касались, выгружаем. Понадобятся — откроются снова */
async function makeRoom(size: number): Promise<void> {
  for (const key of [...docs.keys()]) {
    const held = [...docs.values()].reduce((s, d) => s + d.size, size);
    if (docs.size < LIMIT && held <= ROOM) return;
    await viewClose(key);
  }
}

export async function viewClose(key: string): Promise<void> {
  const d = docs.get(key);
  docs.delete(key);
  if (read?.key === key) read = null;
  for (const id of learnt.keys()) if (id.startsWith(`${key}:`)) learnt.delete(id);
  (await d?.doc.catch(() => null))?.close();
}

async function opened(key: string): Promise<PdfiumDoc> {
  const d = docs.get(key);
  if (!d) throw new Error('view-closed');
  // Недавно тронутый документ уходит в конец очереди на выгрузку
  docs.delete(key);
  docs.set(key, d);
  return d.doc;
}

export interface RenderOptions {
  region?: Box;
  transparent?: boolean;
  annots?: boolean;
  erase?: Erase;
  hide?: string[];
}

/** Без памяти Safari не жалуется, а молча отдаёт картинку в одну точку. Такую считаем не полученной. */
async function toBitmap(r: Raster): Promise<ImageBitmap | null> {
  const bmp = await createImageBitmap(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height));
  if (bmp.width === r.width && bmp.height === r.height) return bmp;
  bmp.close();
  return null;
}

export async function viewRender(key: string, page: number, scale: number, o: RenderOptions = {}): Promise<ImageBitmap | null> {
  return toBitmap(await (await opened(key)).view(page, scale, o));
}

/** Строки страницы с положением, шрифтом и цветом: для выделения, поиска и правки на месте */
export async function viewText(key: string, page: number): Promise<Line[]> {
  return wordsToLines(pageWords((await opened(key)).glyphs(page)));
}

/** Абзацы и таблицы в порядке чтения: для чтения вслух и правки целым абзацем */
export async function viewBlocks(key: string, page: number): Promise<Block[]> {
  const d = await opened(key);
  return pageBlocks(d.glyphs(page), d.page(page).width);
}

/** Последняя рассмотренная страница скана. На ней обычно правят сразу несколько слов, а больше одной не держим: снимок большой. */
let read: { key: string; page: number; known: Promise<Known> } | null = null;
/** Шрифты и готовые правки весят мало. Их держим и для страниц, к которым могут вернуться: заново ничего искать не придётся. */
const learnt = new Map<string, Pick<Known, 'families' | 'done'>>();
const PAGES = 30;

async function examined(key: string, page: number): Promise<Known> {
  const d = await opened(key);
  if (read?.key === key && read.page === page) return read.known;
  const id = `${key}:${page}`;
  const known = knownOf(d, page, learnt.get(id));
  read = { key, page, known };
  known.then(({ families, done }) => {
    learnt.delete(id);
    learnt.set(id, { families, done });
    for (const old of [...learnt.keys()].slice(0, -PAGES)) learnt.delete(old);
  }, () => { if (read?.known === known) read = null; });
  return known;
}

/** Как слова скана выглядят на снимке и чем закрыть их старые буквы */
export async function viewSeen(key: string, page: number, words: Word[]): Promise<Seen> {
  return (await examined(key, page)).scan.see(words);
}

/** Вписать исправленные слова в снимок листа */
export async function viewRewrite(key: string, page: number, { list, gone, busy }: Ask): ReturnType<typeof rewrite> {
  const known = await examined(key, page);
  return rewrite(await opened(key), page, list, { known, gone, busy });
}

/** Рассмотреть место, где человек сейчас набирает */
export async function viewReady(key: string, page: number, { list, gone, busy }: Ask): Promise<void> {
  const known = await examined(key, page);
  return readied(await opened(key), page, list, { known, gone, busy });
}

export async function viewImages(key: string, page: number): Promise<ImageRef[]> {
  return (await opened(key)).images(page);
}

/** Линии чертежа: к ним прилипают измерения */
export async function viewStrokes(key: string, page: number): Promise<Float32Array> {
  return (await opened(key)).strokes(page);
}

export async function viewFind(key: string, query: string, o: { matchCase?: boolean; wholeWord?: boolean }): Promise<{ page: number; boxes: Box[] }[]> {
  const d = await opened(key);
  const out: { page: number; boxes: Box[] }[] = [];
  for (let i = 0; i < d.pageCount && out.length < 2000; i++) for (const h of d.find(i, query, o)) out.push({ page: i, boxes: h.boxes });
  return out;
}

/** Строгая проверка структуры файла: ею пользуются сквозные тесты */
export async function inspectFile(bytes: Uint8Array): Promise<{ ok: boolean; log: string }> {
  const { checkPdf } = await import('@/core/qpdf');
  return checkPdf(bytes);
}

/** Заранее поднять движок, чтобы первое действие не ждало */
export async function warm(): Promise<void> {
  const { pdfium } = await import('@/core/pdfium');
  await pdfium();
}

/**
 * Снимок страницы или её куска для распознавания: без отточий и линеек, а с clean и без теней. В read — уже
 * прочитанные слова: они закрашены, и если после этого букв не осталось, снимка нет, а стоит пометка blank.
 * С gray вместо картинки приходит яркость точек, без печатей и росчерков поверх текста: новому чтению большего не нужно.
 * С under подчёркивания остаются на месте.
 */
export async function viewScan(key: string, page: number, dpi: number, clean: boolean, o: { read?: Box[]; region?: Box; gray?: boolean; under?: boolean } = {}): Promise<{ bitmap: ImageBitmap | null; gray?: Gray; blank?: boolean; leaders: Leader[] }> {
  const d = await opened(key);
  const [width, height] = o.region ? [o.region.w, o.region.h] : [d.page(page).width, d.page(page).height];
  // Больше 5000 точек по стороне Tesseract не становится точнее, только медленнее
  const scale = Math.min(dpi / 72, 5000 / Math.max(width, height));
  let r = d.render(page, scale, { region: o.region });
  if (clean) r = whiten(r);
  if (clean && o.gray) eraseStamps(r, scale * 72);
  const leaders = dotLeaders(r, scale * 72);
  eraseRules(r, scale * 72, o.under);
  if (o.read) {
    blankOut(r, o.read.map((b) => ({ x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale })));
    if (!lettersOnly(r, scale * 72)) return { bitmap: null, blank: true, leaders };
  }
  if (o.gray) return { bitmap: null, gray: { data: toGray(r), width: r.width, height: r.height }, leaders };
  return { bitmap: await toBitmap(r), leaders };
}
