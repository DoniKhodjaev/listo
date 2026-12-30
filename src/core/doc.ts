import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFPage,
  PDFPageLeaf,
  PDFRef,
  PDFStream,
  ParseSpeeds,
  type PDFContext,
  type PDFFont,
  type PDFImage,
  type PDFObject,
} from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { t } from '@/i18n';
import { env, UserError, type PdfFile } from './env';
import { decrypt, looksEncrypted, repairBytes } from './qpdf';
import { withPdfium } from './pdfium';
import { fontBytes, fontFile, type FontStyle } from './fonts';
import { sweep } from './graph';
import { headed } from './parser';
import { frame, mend, type Mended } from './mend';
import { addLayers } from './layers';
import { chain, rotate, scale, translate, type Mat } from './matrix';
import { BLEND_MODES, sniffImage, type Blend } from './light';
import { once } from './once';

export { BLEND_MODES, sniffImage, type Blend };

const mended = new WeakMap<PDFDocument, Mended>();
/** Что пришлось исправить, открывая документ */
export const flaws = (doc: PDFDocument): Mended => mended.get(doc) ?? { fixed: 0, lost: 0, clear: true };
/** Документ пришлось чинить. Другие движки о наших исправлениях не знают, поэтому получают его пересохранённым. */
export const flawed = (doc: PDFDocument): boolean => flaws(doc).fixed > 0 || !flaws(doc).clear;

/** Открыть PDF для правки. Пароль снимаем, повреждённый файл чиним: от обычного способа к последней надежде. */
export async function loadPdf(file: PdfFile): Promise<PDFDocument> {
  const bytes = looksEncrypted(file.bytes) ? await decrypt(file) : file.bytes;
  const open = async (b: Uint8Array | null | undefined) => {
    if (!b) return null;
    const doc = await PDFDocument.load(b, { updateMetadata: false, ignoreEncryption: true, parseSpeed: ParseSpeeds.Fastest });
    const r = mend(doc);
    // Прочитать удалось не сам файл, а его исправленную копию
    mended.set(doc, { ...r, clear: r.clear && b === bytes });
    const whole = doc.getPageCount() - r.lost;
    if (whole <= 0) return null;
    frame(doc);
    return { doc, whole, ...r };
  };
  const seen = () => withPdfium({ ...file, bytes }, (d) => (d.pageCount ? d.save() : null));
  for (const way of [() => headed(bytes), () => repairBytes(bytes).then((r) => r.out), seen]) {
    const got = await Promise.resolve().then(way).then(open).catch(() => null);
    if (!got) continue;
    if (got.clear && !got.fixed) return got.doc;
    // Прочитано не всё. PDFium терпимее к ошибкам: если он увидел больше, берём его чтение. По нему человек и выбирает страницы
    const other = await seen().then(open).catch(() => null);
    return other && (other.whole > got.whole || (other.whole === got.whole && other.clear && !got.clear)) ? other.doc : got.doc;
  }
  throw new UserError(t`Не удалось открыть «${file.name}»: файл сильно повреждён`, 'broken');
}

/** Файл без пароля и без поломок. Нужен там, где дальше работает qpdf: потерянные страницы он пропускает, и номера сдвигаются. */
export async function sound(file: PdfFile): Promise<Uint8Array> {
  const bytes = looksEncrypted(file.bytes) ? await decrypt(file) : file.bytes;
  const doc = await loadPdf({ name: file.name, bytes });
  return flawed(doc) ? savePdf(doc) : bytes;
}

export async function newPdf(): Promise<PDFDocument> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setProducer('Listo');
  doc.setCreationDate(new Date());
  return doc;
}

export async function savePdf(doc: PDFDocument, compress = true): Promise<Uint8Array> {
  // Шрифты и картинки попадают в документ только сейчас. Выбрасывать лишнее раньше нельзя: ушло бы то, что нужно им
  await doc.flush();
  sweep(doc);
  // Паузы между порциями объектов нужны странице, а мы в фоновом потоке: с ними большой файл пишется в десятки раз дольше
  const write = (useObjectStreams: boolean) => doc.save({ useObjectStreams, addDefaultPage: false, updateFieldAppearances: false, objectsPerTick: Infinity });
  try {
    return await write(compress);
  } catch (e) {
    // PDF/A-1 не разрешает прятать объекты в сжатые потоки
    if (compress && /PDF\/A-1/.test((e as Error).message)) return write(false);
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* Геометрия страницы                                                  */
/* ------------------------------------------------------------------ */

export interface Geometry {
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** 0..3 — четверть оборота по часовой */
  rot: number;
  /** Видимые размеры */
  vw: number;
  vh: number;
}

export function geometry(page: PDFPage): Geometry {
  const m = page.getMediaBox();
  let box = { x0: m.x, y0: m.y, x1: m.x + m.width, y1: m.y + m.height };
  try {
    const c = page.getCropBox();
    const x0 = Math.max(box.x0, c.x);
    const y0 = Math.max(box.y0, c.y);
    const x1 = Math.min(box.x1, c.x + c.width);
    const y1 = Math.min(box.y1, c.y + c.height);
    if (x1 - x0 > 0.5 && y1 - y0 > 0.5) box = { x0, y0, x1, y1 };
  } catch {
    /* битый CropBox — берём MediaBox */
  }
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const rot = ((Math.round(page.getRotation().angle / 90) % 4) + 4) % 4;
  return { x0: box.x0, y0: box.y0, w, h, rot, vw: rot % 2 ? h : w, vh: rot % 2 ? w : h };
}

/** Из видимых координат (y вверх, ноль слева снизу) в координаты страницы */
export function visualToUser(g: Geometry): Mat {
  switch (g.rot) {
    case 1: return [0, 1, -1, 0, g.x0 + g.w, g.y0];
    case 2: return [-1, 0, 0, -1, g.x0 + g.w, g.y0 + g.h];
    case 3: return [0, -1, 1, 0, g.x0, g.y0 + g.h];
    default: return [1, 0, 0, 1, g.x0, g.y0];
  }
}

/** Обратное преобразование: из координат страницы в видимые (y вверх) */
export function userToVisual(g: Geometry): Mat {
  switch (g.rot) {
    case 1: return [0, -1, 1, 0, -g.y0, g.x0 + g.w];
    case 2: return [-1, 0, 0, -1, g.x0 + g.w, g.y0 + g.h];
    case 3: return [0, 1, -1, 0, g.y0 + g.h, -g.x0];
    default: return [1, 0, 0, 1, -g.x0, -g.y0];
  }
}

/** Точка страницы → видимая: ноль слева сверху, y вниз */
export function visible(page: PDFPage): (x: number, y: number) => [number, number] {
  const g = geometry(page);
  const m = userToVisual(g);
  return (x, y) => [m[0] * x + m[2] * y + m[4], g.vh - (m[1] * x + m[3] * y + m[5])];
}

/** Видимый прямоугольник (y вниз) → Rect страницы [x0 y0 x1 y1] */
export function visualRect(g: Geometry, x: number, y: number, w: number, h: number): [number, number, number, number] {
  const m = visualToUser(g);
  const pt = (vx: number, vy: number) => [m[0] * vx + m[2] * vy + m[4], m[1] * vx + m[3] * vy + m[5]];
  const [ax, ay] = pt(x, g.vh - y);
  const [bx, by] = pt(x + w, g.vh - y - h);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

/* ------------------------------------------------------------------ */
/* Шрифты и картинки                                                   */
/* ------------------------------------------------------------------ */

/** Шрифт с запасными: если буквы нет в основном, берём её из следующего */
export interface Face {
  main: PDFFont;
  chain: PDFFont[];
}

/** Линии буквы в единицах шрифта, ось y смотрит вверх */
export interface Glyph {
  em: number;
  advance: number;
  commands: { command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath'; args: number[] }[];
}
type Kit = {
  hasGlyphForCodePoint(cp: number): boolean;
  unitsPerEm: number;
  layout(text: string, features: Record<string, boolean>): { glyphs: { advanceWidth: number; path: { commands: Glyph['commands'] } }[]; positions: { xAdvance: number }[] };
};
const kitOf = (f: PDFFont) => (f as unknown as { embedder: { font?: Kit } }).embedder.font;

/** Соединённые буквы («fi» одним знаком) не нужны: по ним не ищется текст */
const PLAIN = { liga: false, clig: false, dlig: false };

export class FontBook {
  private cache = new Map<string, Promise<PDFFont>>();

  constructor(readonly doc: PDFDocument) {
    doc.registerFontkit(fontkit as never);
  }

  private load(key: string, bytes: () => Promise<Uint8Array>): Promise<PDFFont> {
    let p = this.cache.get(key);
    if (!p) {
      p = bytes().then((b) => this.doc.embedFont(b, { subset: true, features: PLAIN as never }));
      this.cache.set(key, p);
    }
    return p;
  }

  file(name: string): Promise<PDFFont> {
    return this.load(name, () => fontBytes(name));
  }

  /** custom — шрифт пользователя из системы, если он выбран */
  async face(familyId?: string, style: FontStyle = {}, custom?: { name: string; bytes: Uint8Array }): Promise<Face> {
    const main = custom ? await this.load('custom:' + custom.name, async () => custom.bytes) : await this.file(fontFile(familyId, style));
    return { main, chain: [main] };
  }

  /** Добавить запасные шрифты, только если они правда понадобились для этого текста */
  async cover(face: Face, text: string): Promise<Face> {
    const missing = [...seen(text)].some((ch) => ch.trim() && !has(face.main, ch));
    if (!missing || face.chain.length > 1) return face;
    face.chain = [face.main, await this.file('LiberationSans-Regular.ttf'), await this.file('DejaVuSans.ttf')];
    return face;
  }
}

/** Шрифты, которыми только меряют и рисуют: в документ они не попадают */
export const ruler = once(async () => new FontBook(await newPdf()));

/** Каких букв текста нет ни в его шрифте, ни в запасных: в файле на их месте был бы пустой квадрат. own — шрифт из библиотеки. */
export async function unknown(text: string, font?: string, style?: FontStyle, own?: Uint8Array): Promise<string> {
  const book = await ruler();
  const { chain } = await book.cover(await book.face(font, style, own && { name: font!, bytes: own }), text);
  return [...new Set(seen(text))].filter((ch) => ch.trim() && !chain.some((f) => has(f, ch))).join('');
}

/**
 * Знаки, которых не видно: мягкий перенос, пробел нулевой ширины, указатели направления. fontkit пишет вместо
 * них обычный пробел, и слово рвётся: «Кни га». Соединители букв нужны арабскому и индийским письмам, там они остаются.
 */
const HIDDEN = /[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]|(?<=[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}])[\u200c\u200d]/gu;
export const seen = (text: string): string => text.replace(HIDDEN, '');

function has(font: PDFFont, ch: string): boolean {
  const kit = kitOf(font);
  return !kit || kit.hasGlyphForCodePoint(ch.codePointAt(0)!);
}

/** Разбить строку на куски, каждый — своим шрифтом */
export function runs(face: Face, text: string): { font: PDFFont; text: string }[] {
  if (face.chain.length === 1) return [{ font: face.main, text: seen(text) }];
  const out: { font: PDFFont; text: string }[] = [];
  for (const ch of seen(text)) {
    const font = face.chain.find((f) => has(f, ch)) ?? face.main;
    const last = out.at(-1);
    if (last && (last.font === font || !ch.trim())) last.text += ch;
    else out.push({ font, text: ch });
  }
  return out;
}

/** Буквы строки и сколько места занимает каждая, в единицах шрифта. kern — пары вроде «РА» и «То» сдвинуты друг к другу, как велит шрифт. */
const laid = (face: Face, text: string, kern: boolean) => runs(face, text).flatMap((r) => {
  const kit = kitOf(r.font);
  if (!kit) return [];
  const { glyphs, positions } = kit.layout(r.text, { ...PLAIN, kern });
  return glyphs.map((glyph, i) => ({ glyph, em: kit.unitsPerEm, advance: kern ? positions[i].xAdvance : glyph.advanceWidth }));
});

/** Буквы строки линиями, в том порядке, в каком они стоят */
export const outlines = (face: Face, text: string, kern = false): Glyph[] => laid(face, text, kern).map(({ glyph, em, advance }) => ({ em, advance, commands: glyph.path.commands }));

export function textWidth(face: Face, text: string, size: number, kern = false): number {
  if (kern) return laid(face, text, true).reduce((s, { em, advance }) => s + (advance / em) * size, 0);
  return runs(face, text).reduce((s, r) => s + r.font.widthOfTextAtSize(r.text, size), 0);
}

/** Самый большой сдвиг в парах букв этого текста, в долях кегля */
export const kerning = (face: Face, text: string): number => laid(face, text, true).reduce((most, { glyph, em, advance }) => Math.max(most, Math.abs(glyph.advanceWidth - advance) / em), 0);

export async function embedImage(doc: PDFDocument, bytes: Uint8Array): Promise<PDFImage> {
  const kind = sniffImage(bytes);
  if (kind === 'jpg') {
    try {
      return await doc.embedJpg(bytes);
    } catch {
      /* необычный JPEG — перекодируем ниже */
    }
  }
  // Если PNG записан необычно, браузер прочитает и его, а повреждённый назовёт повреждённым
  const png = kind === 'png' && (await doc.embedPng(bytes).catch(() => null));
  if (png) return png;
  const raster = await env().decodeImage(bytes);
  return doc.embedPng(await env().encodeImage(raster, 'image/png'));
}

/* ------------------------------------------------------------------ */
/* Страница как объект: для наложений, листовок, вырезок               */
/* ------------------------------------------------------------------ */

export interface PageForm {
  ref: PDFRef;
  width: number;
  height: number;
}

/** Превратить страницы в формы: ноль слева снизу, поворот уже применён, 1 единица = 1 пункт */
export async function pagesToForms(
  target: PDFDocument,
  pages: PDFPage[],
  clips?: ({ x: number; y: number; w: number; h: number } | undefined)[],
): Promise<PageForm[]> {
  if (!pages.length) return [];
  const guest = guests(target, pages[0].doc);
  const boxes: { left: number; bottom: number; right: number; top: number }[] = [];
  const mats: Mat[] = [];
  const sizes: { width: number; height: number }[] = [];
  pages.forEach((page, i) => {
    const g = geometry(page);
    ownPage(page);
    const clip = clips?.[i];
    const [l, b, r, t] = clip ? visualRect(g, clip.x, clip.y, clip.w, clip.h) : [g.x0, g.y0, g.x0 + g.w, g.y0 + g.h];
    boxes.push({ left: l, bottom: b, right: r, top: t });
    const w = clip ? clip.w : g.vw;
    const h = clip ? clip.h : g.vh;
    const shift = clip ? translate(-clip.x, -(g.vh - clip.y - clip.h)) : translate(0, 0);
    mats.push(chain(userToVisual(g), shift));
    sizes.push({ width: w, height: h });
  });
  const embedded = await target.embedPages(pages.map(guest), boxes, mats as never);
  return embedded.map((e, i) => ({ ref: e.ref, ...sizes[i] }));
}

const copiers = new WeakMap<PDFContext, WeakMap<PDFContext, PDFObjectCopier>>();

/**
 * Страницы другого документа: переносим рисунок и то, чем он нарисован. Общие шрифты и картинки ложатся в файл один раз,
 * сколько бы страниц их ни брало. Вместе с ними переезжает список слоёв, иначе скрытые стали бы видны.
 */
function guests(target: PDFDocument, source: PDFDocument): (page: PDFPage) => PDFPage {
  const { context } = target;
  if (source.context === context) return (page) => page;
  let known = copiers.get(context);
  if (!known) copiers.set(context, (known = new WeakMap()));
  let copier = known.get(source.context);
  if (!copier) {
    known.set(source.context, (copier = PDFObjectCopier.for(source.context, context)));
    const layers = source.catalog.lookup(PDFName.of('OCProperties'));
    if (layers instanceof PDFDict) addLayers(target, copier.copy(layers));
  }
  return ({ node }) => {
    const leaf = PDFPageLeaf.fromMapWithContext(new Map(), context);
    for (const key of ['Contents', 'Resources'].map((k) => PDFName.of(k))) {
      const value = node.getInheritableAttribute(key);
      const copy = value && context.lookup(copier.copy(value));
      // Список команд у каждого листа свой: при вставке его дополняют скобками
      if (copy) leaf.set(key, copy instanceof PDFArray ? context.obj(copy.asArray() as never) : copier.copy(value));
    }
    return PDFPage.of(leaf, context.nextRef(), target);
  };
}

/** Стереть лист и начать с чистого. Сам он остаётся на месте, поэтому ссылки и закладки по-прежнему ведут на него. */
export function wipe(page: PDFPage, width: number, height: number, except: string[] = []): void {
  const { node, doc } = page;
  const keep = ['Type', 'Parent', ...except].map((k) => PDFName.of(k));
  for (const [key] of node.entries()) if (!keep.includes(key)) node.delete(key);
  const box = [0, 0, width, height];
  for (const [key, value] of Object.entries({ MediaBox: box, CropBox: box, Rotate: 0, Resources: {} })) node.set(PDFName.of(key), doc.context.obj(value as never));
}

/** Кому принадлежит словарь или список. Чего здесь нет, то может быть общим для нескольких листов. */
const owners = new WeakMap<PDFObject, PDFDict>();

function own<T extends PDFDict | PDFArray>(holder: PDFDict, key: string, value: T): T {
  if (owners.get(value) === holder) return value;
  const copy = value.clone() as T;
  owners.set(copy, holder);
  holder.set(PDFName.of(key), copy);
  return copy;
}

/**
 * Подготовить лист к правке. Список содержимого и словарь ресурсов бывают одни на много листов, а pdf-lib дописывает
 * новое прямо в них: рисунок с одного листа попадал бы и на соседний, а в руководстве на тысячу страниц каждая хранила бы
 * список рисунков всей тысячи. Поэтому лист получает свои копии.
 */
export function ownPage(page: PDFPage): void {
  const { node } = page;
  const { context } = page.doc;
  const c = node.get(PDFName.of('Contents'));
  const found = c && context.lookup(c);
  // Всегда списком: pdf-lib приводит страницу к этому виду только один раз
  const list = found instanceof PDFArray && found.size() ? found : context.obj([found instanceof PDFStream ? c : context.register(context.stream(' '))] as never);
  own(node, 'Contents', list as PDFArray);
  const res = own(node, 'Resources', node.Resources() ?? context.obj({}));
  for (const key of ['Font', 'XObject', 'ExtGState']) {
    const part = res.lookup(PDFName.of(key));
    if (part instanceof PDFDict) own(res, key, part);
  }
}

/* ------------------------------------------------------------------ */
/* Размещение на странице                                              */
/* ------------------------------------------------------------------ */

export interface Place {
  /** Левый верхний угол в видимых координатах, y вниз */
  x: number;
  y: number;
  w: number;
  h: number;
  /** По часовой стрелке вокруг центра */
  angle?: number;
  opacity?: number;
  blend?: Blend;
  /** Под содержимым страницы */
  under?: boolean;
  flipX?: boolean;
  flipY?: boolean;
}

export function placeForm(page: PDFPage, form: PageForm, at: Place): void {
  const g = geometry(page);
  const m = chain(
    scale((at.w / form.width) * (at.flipX ? -1 : 1), (at.h / form.height) * (at.flipY ? -1 : 1)),
    translate(at.flipX ? at.w / 2 : -at.w / 2, at.flipY ? at.h / 2 : -at.h / 2),
    rotate(-(at.angle ?? 0)),
    translate(at.x + at.w / 2, g.vh - at.y - at.h / 2),
    visualToUser(g),
  );
  drawForm(page, form.ref, m, at);
}

/** Вид поля или пометки. На повёрнутой странице рисунок поворачиваем вместе с ней. */
export function widgetLook(page: PDFPage, form: PageForm): PDFDict {
  const g = geometry(page);
  const { context } = page.doc;
  if (g.rot) {
    const [a, b, c, d] = visualToUser(g);
    (context.lookup(form.ref) as PDFStream).dict.set(PDFName.of('Matrix'), context.obj([a, b, c, d, 0, 0]));
  }
  return context.obj({ N: form.ref });
}

export function drawForm(page: PDFPage, ref: PDFRef, m: Mat, opts: { opacity?: number; blend?: Blend; under?: boolean }): void {
  const { context } = page.doc;
  ownPage(page);
  const name = page.node.newXObject('Ot', ref);
  const parts = ['q'];
  const opacity = opts.opacity ?? 1;
  const blend = opts.blend ?? 'normal';
  if (opacity < 1 || blend !== 'normal') {
    const gs = page.node.newExtGState('OtGs', context.obj({ Type: 'ExtGState', ca: opacity, CA: opacity, BM: BLEND_MODES[blend] }));
    parts.push(`${gs} gs`);
  }
  parts.push(`${m.map(num).join(' ')} cm`, `${name} Do`, 'Q');
  const stream = context.register(context.flateStream(parts.join('\n') + '\n'));
  // Обращение к normalizedEntries оборачивает исходное содержимое в q…Q,
  // поэтому чужие незакрытые преобразования нам не мешают
  const contents = page.node.normalizedEntries().Contents as PDFArray;
  if (opts.under) contents.insert(0, stream);
  else contents.push(stream);
}

export function num(v: number): string {
  if (!Number.isFinite(v)) return '0';
  const s = v.toFixed(5);
  return s.includes('.') ? s.replace(/\.?0+$/, '') || '0' : s;
}

/** Страница «закрывает» фон: например, скан во весь лист. Тогда рисовать под ней бессмысленно. */
export function dictNumber(dict: PDFDict, key: string): number | undefined {
  const v = dict.lookup(PDFName.of(key));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

export function isStream(v: unknown): v is PDFStream {
  return v instanceof PDFStream;
}
