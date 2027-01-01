import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { zlibSync } from 'fflate';
import { t } from '@/i18n';
import { env, PasswordError, UserError, type PdfFile, type Raster } from './env';
import { fontBytes } from './fonts';
import { single } from './layout';
import type { LayerWord } from './ops/text';
import { apply, IDENTITY, inverse, mul, scale, translate, type Mat } from './matrix';
import { once } from './once';
import { gridOn, jobOf, relaid, spanOf, type Grid, type Lattice } from './scan/lay';
import { relettered } from './scan/layer';
import { dotsMender, dotsOf, filed, firstOf, jpegMender, spinOf, type Mender, type Renewed, type Spin } from './scan/mend';
import { ready, type Typed } from './scan/type';

/**
 * Обёртка над PDFium (движок PDF из Chrome).
 * Отвечает за рендер, чтение текста с координатами, картинки и настоящее удаление содержимого.
 * Все координаты наружу — «видимые»: точка отсчёта слева сверху, поворот и обрезка страницы уже учтены.
 */

type M = WrappedPdfiumModule;

interface Wasm {
  malloc(n: number): number;
  free(p: number): void;
}

const FALLBACK = {
  sans: ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', 'LiberationSans-Italic.ttf', 'LiberationSans-BoldItalic.ttf'],
  serif: ['LiberationSerif-Regular.ttf', 'LiberationSerif-Bold.ttf', 'LiberationSerif-Italic.ttf', 'LiberationSerif-BoldItalic.ttf'],
  mono: ['LiberationMono-Regular.ttf', 'LiberationMono-Bold.ttf', 'LiberationMono-Italic.ttf', 'LiberationMono-BoldItalic.ttf'],
};

let live: M | null = null;

export const pdfium = once(start);

const wasmOf = (m: M) => (m.pdfium as unknown as { wasmExports: Wasm }).wasmExports;

/** Сколько байтов памяти занял движок */
export const heapSize = () => (live ? (live.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.length : 0);

async function start(): Promise<M> {
  const [wasmBinary, ...fontData] = await Promise.all([
    env().pdfiumWasm(),
    ...[...FALLBACK.sans, ...FALLBACK.serif, ...FALLBACK.mono].map((f) => fontBytes(f)),
  ]);
  const m = await init({ wasmBinary: wasmBinary as ArrayBuffer });
  m.PDFiumExt_Init();
  installFallbackFonts(m, fontData as Uint8Array[]);
  live = m;
  return m;
}

/**
 * Если шрифт не встроен в PDF (частый случай для старых русских документов),
 * PDFium внутри браузера не найдёт ни одного системного шрифта и кириллица пропадёт.
 * Поэтому подсовываем ему свои, совпадающие по ширине с Arial, Times New Roman и Courier New.
 */
function installFallbackFonts(m: M, fonts: Uint8Array[]): void {
  const P = m.pdfium as unknown as {
    addFunction(fn: (...a: number[]) => number | void, sig: string): number;
    setValue(ptr: number, v: number, type: string): void;
    UTF8ToString(p: number): string;
    stringToUTF8(s: string, p: number, max: number): void;
    HEAPU8: Uint8Array;
  };
  const handles = new Map<number, number>();
  let next = 1;

  const mapFont = (_: number, weight: number, italic: number, _charset: number, pitch: number, face: number) => {
    const name = P.UTF8ToString(face);
    const mono = /courier|mono|consol|fixed/i.test(name) || (pitch & 1) === 1;
    const sans = /arial|helvet|sans|verdana|tahoma|calibri/i.test(name);
    const serif = !sans && (/times|serif|roman|georgia|garamond|cambria/i.test(name) || (pitch & 16) === 16);
    const group = mono ? 8 : serif ? 4 : 0;
    const bold = weight >= 600 || /bold/i.test(name) ? 1 : 0;
    const slant = italic || /italic|oblique/i.test(name) ? 2 : 0;
    const id = next++;
    handles.set(id, group + bold + slant);
    return id;
  };

  const table = (font: Uint8Array, tag: number): Uint8Array | null => {
    const dv = new DataView(font.buffer, font.byteOffset, font.byteLength);
    const count = dv.getUint16(4);
    for (let i = 0; i < count; i++) {
      const at = 12 + i * 16;
      if (dv.getUint32(at) === tag >>> 0) return font.subarray(dv.getUint32(at + 8), dv.getUint32(at + 8) + dv.getUint32(at + 12));
    }
    return null;
  };

  const getData = (_: number, h: number, tag: number, buf: number, size: number) => {
    const font = fonts[handles.get(h) ?? -1];
    if (!font) return 0;
    const data = tag === 0 ? font : table(font, tag);
    if (!data) return 0;
    if (buf && size >= data.length) P.HEAPU8.set(data, buf);
    return data.length;
  };

  const info = wasmOf(m).malloc(36);
  const put = (i: number, v: number) => P.setValue(info + i * 4, v, 'i32');
  put(0, 1);
  put(1, 0);
  put(2, 0);
  put(3, P.addFunction(mapFont, 'iiiiiiii'));
  put(4, P.addFunction(() => 0, 'iii'));
  put(5, P.addFunction(getData, 'iiiiii'));
  // Имя у каждого файла своё: по нему движок запоминает шрифты и с одним именем рисовал бы Courier буквами Arial
  put(6, P.addFunction((_s, h, buf, size) => {
    const name = `Liberation${handles.get(h) ?? 0}`;
    if (buf && size > name.length) P.stringToUTF8(name, buf, size);
    return name.length + 1;
  }, 'iiiii'));
  put(7, P.addFunction(() => 1, 'iii'));
  put(8, P.addFunction((_s, h) => void handles.delete(h), 'vii'));
  m.FPDF_SetSystemFontInfo(info);
}

export interface PageInfo {
  /** Видимый размер в пунктах, с учётом поворота */
  width: number;
  height: number;
  /** 0 | 90 | 180 | 270 по часовой стрелке */
  rotation: number;
}

export interface Glyph {
  c: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Базовая линия */
  bx: number;
  by: number;
  size: number;
  font: string;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
  color: string;
  /** Градусы, 0 — обычная строка */
  angle: number;
  /** Пробел или перенос, которого в файле нет: его добавил движок */
  gen: boolean;
  /** Адрес, если буква внутри ссылки */
  href?: string;
  /** На сколько буква сдвигает следующую. Узкая «1» занимает столько же места, сколько широкая «0». */
  adv?: number;
  /** Буква невидимая: так поверх скана лежит распознанный текст */
  hidden?: boolean;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Сквозь что виден снимок: узор, узор с отдельно заданным цветом или маска */
export type Veil = 'pattern' | 'tint' | 'mask';

/** Слово, нарисованное на снимке. Вместо букв там появляется такая же бумага, а из слоя распознавания слово уходит. */
export interface Patch extends Box {
  /** Где слово лежит в невидимом слое */
  word: Box;
  /** Лист лежит криво: на сколько пунктов рамка опускается на каждый пункт вправо, считая от её середины */
  lean?: number;
  /** Цвет букв: краску другого цвета, например печать, бумага не закрывает */
  ink?: string;
  /** Подчёркивание, которое принадлежит словам: откуда и докуда оно идёт, какой оно толщины и на сколько пунктов начинается выше низа рамки */
  under?: { from: number; to: number; h: number; up: number };
  /** Слово не стирается, а переезжает по снимку вместе со своими точками: на столько пунктов. turn — насколько строка там круче, если лист изогнут. */
  to?: { dx: number; dy: number; turn?: number };
  /** Вместо слова написано другое, буквами этого же снимка */
  as?: Typed;
  /** Какое слово ложится в невидимый слой взамен убранного */
  layer?: LayerWord;
  /** Места ему так мало, что его не прочесть */
  tight?: true;
  /** Набрать его нечем: таких букв в наших шрифтах нет. Слово остаётся как было, и рисовать тут нечего. */
  alien?: true;
}

/** Снимок, на котором стоит слово: какой это объект страницы и как он лежит на листе */
interface Own {
  obj: number;
  /** Матрица снимка на странице и матрица форм, внутри которых он лежит */
  mat: Mat;
  outer: Mat;
  spin: Spin;
  width: number;
  height: number;
  box: Box;
}

/** Чем закрыты слова снимка: он сам с вписанной правкой, а если он необычный, то куски листа поверх него */
interface Cover {
  own: (Renewed & { at: number; mat: Mat; raw: Uint8Array })[];
  cuts: Cut[];
}

/** Чем закрыто место на снимке: прямоугольником одного цвета или картинкой с тенью и зерном листа */
interface Cut extends Box {
  /** Над каким по счёту объектом страницы ложится */
  at: number;
  color?: number[];
  raster?: Raster;
  /** Та же картинка, сжатая для файла */
  jpeg?: Uint8Array;
}

/** Пустое место в невидимом слое узнают по толщине линии, к которой прибавлен его номер: линий в триста метров толщиной не бывает */
export const PLACE = 1e6;

/** Слова, которые встанут на пустое место с таким же номером, как у них в списке */
export interface Slot {
  page: number;
  /** Как стоит на листе форма, внутри которой это место */
  outer: Mat;
  words: LayerWord[];
}

/** Что убрать со страницы: надписи под рамками, слова снимка, картинки по номерам и пометки по их местам в списке страницы */
export interface Erase {
  text?: Box[];
  scan?: Patch[];
  images?: number[];
  notes?: number[];
}

/** Какой нарисовать страницу. region — только этот кусок, without — без объектов этих видов, hide — без этих полей. */
export interface Look {
  annots?: boolean;
  transparent?: boolean;
  print?: boolean;
  region?: Box;
  erase?: Erase;
  without?: number[];
  hide?: string[];
}

export interface ImageRef {
  index: number;
  box: Box;
  width: number;
  height: number;
  filter: string;
  /** Как картинка стоит на листе: размер до поворота, угол по часовой, зеркальность */
  place: { x: number; y: number; w: number; h: number; angle: number; flipY: boolean };
}

interface Geom {
  x0: number;
  y0: number;
  w: number;
  h: number;
  rot: number;
}

const RENDER_ANNOTS = 0x01;
const RENDER_REVERSE_BYTES = 0x10;
const RENDER_PRINTING = 0x800;

/** Больше 60 мегапикселей на страницу не рисуем: не хватит памяти вкладки */
const MAX_PIXELS = 60_000_000;
/** Код мягкого переноса */
const SOFT = 0xad;
/** Пробелы уже обычного. Во французских и немецких файлах такой стоит перед «%» и «:», между цифрами и в «z. B.» */
const NARROW = /[\u2000-\u200a\u202f\u205f]/;

export async function openPdfium(file: PdfFile): Promise<PdfiumDoc> {
  const m = await pdfium();
  const mem = wasmOf(m);
  const ptr = mem.malloc(file.bytes.length);
  if (!ptr) throw new UserError(t`Файлу «${file.name}» не хватило памяти. Закройте другие тяжёлые файлы и попробуйте ещё раз.`, 'memory');
  (m.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8.set(file.bytes, ptr);
  const doc = m.FPDF_LoadMemDocument(ptr, file.bytes.length, file.password ?? '');
  // Документ без единой страницы — тоже поломка: потерян их список
  if (!doc || !m.FPDF_GetPageCount(doc)) {
    const err = doc ? 0 : m.FPDF_GetLastError();
    if (doc) m.FPDF_CloseDocument(doc);
    mem.free(ptr);
    if (err === 4) throw new PasswordError(file.name, !!file.password);
    throw new UserError(t`Не удалось открыть «${file.name}»: файл повреждён или это не PDF`, 'broken');
  }
  return new PdfiumDoc(m, doc, ptr);
}

export class PdfiumDoc {
  readonly pageCount: number;
  private forms = 0;
  private formInfo = 0;
  private closed = false;
  private infos: PageInfo[] = [];
  /** Правки снимков для экрана. Пока человек листает и приближает, собирать их заново незачем. */
  private covers = new Map<string, Cover>();
  /** Сюда попадают снимки с правками: их запишет в файл тот, кто завёл этот список. Без него правка ложится поверх снимка. */
  renewed?: (Renewed & { page: number; raw: Uint8Array })[];
  /** Слова невидимого слоя, для которых на страницах оставлены места: их тоже впишет тот, кто пишет файл */
  readonly slots: Slot[] = [];

  constructor(private m: M, private doc: number, private ptr: number) {
    this.pageCount = m.FPDF_GetPageCount(doc);
  }

  /** Есть ли в документе заполняемые поля */
  get hasForm(): boolean {
    return this.m.FPDF_GetFormType(this.doc) !== 0;
  }

  private get mem(): Wasm {
    return wasmOf(this.m);
  }
  private get heap() {
    return this.m.pdfium as unknown as {
      HEAPU8: Uint8Array;
      HEAPF32: Float32Array;
      HEAPF64: Float64Array;
      HEAP32: Int32Array;
      HEAPU32: Uint32Array;
      UTF16ToString(p: number): string;
      UTF8ToString(p: number): string;
    };
  }

  private withPage<T>(index: number, fn: (page: number, geom: Geom) => T): T {
    const page = this.m.FPDF_LoadPage(this.doc, index);
    if (!page) throw new UserError(t`Страница ${index + 1} повреждена и не открывается`, 'broken');
    try {
      return fn(page, this.geom(page));
    } finally {
      this.m.FPDF_ClosePage(page);
    }
  }

  private geom(page: number): Geom {
    const { m, mem } = this;
    const p = mem.malloc(16);
    try {
      // Рамка с учётом размера, общего для всего документа
      const box = () => (m.FPDF_GetPageBoundingBox(page, p) ? [...this.heap.HEAPF32.subarray(p >> 2, (p >> 2) + 4)] : [0, 792, 612, 0]);
      let [l, t, r, b] = box();
      if (r - l <= 0.5 || t - b <= 0.5) {
        // Рамка обрезки лежит мимо листа, и PDFium показал бы пустоту. Раздвигаем её, чтобы увидеть лист целиком
        m.FPDFPage_SetCropBox(page, -1e6, -1e6, 1e6, 1e6);
        [l, t, r, b] = box();
        m.FPDFPage_SetCropBox(page, l, b, r, t);
      }
      return { x0: l, y0: b, w: r - l, h: t - b, rot: ((m.FPDFPage_GetRotation(page) % 4) + 4) % 4 };
    } finally {
      mem.free(p);
    }
  }

  page(index: number): PageInfo {
    return (this.infos[index] ??= this.withPage(index, (_p, g) =>
      g.rot % 2 ? { width: g.h, height: g.w, rotation: g.rot * 90 } : { width: g.w, height: g.h, rotation: g.rot * 90 },
    ));
  }

  pages(): PageInfo[] {
    return Array.from({ length: this.pageCount }, (_, i) => this.page(i));
  }

  private formEnv(): number {
    if (!this.forms) {
      this.formInfo = this.m.PDFiumExt_OpenFormFillInfo();
      this.forms = this.m.PDFiumExt_InitFormFillEnvironment(this.doc, this.formInfo);
    }
    return this.forms;
  }

  /** Нарисовать страницу вместе с её правками: новым словам снимка сначала нужны шрифты */
  async view(index: number, scale: number, opts: Look = {}): Promise<Raster> {
    await ready((opts.erase?.scan ?? []).map((p) => p.as));
    return this.render(index, scale, opts);
  }

  /** Картинка листа, с которой слова снимка уже стёрты. Сам снимок не переписываем: это в несколько раз быстрее, чем view с erase. */
  bared(index: number, scale: number, patches: Patch[], opts: Look = {}): Raster {
    const r = this.render(index, scale, opts);
    const { width, height } = this.page(index);
    const grid = gridOn({ sx: r.width / width, sy: r.height / height, x: 0, y: 0 }, { x: 0, y: 0, w: width, h: height });
    const list = patches.filter((p) => p.w > 0 && p.h > 0);
    if (list.length) relaid(r, list.map((p) => jobOf(p, grid)), grid.k, true);
    return r;
  }

  /** Нарисовать страницу. scale 1 = 72 точки на дюйм. */
  render(index: number, scale: number, opts: Look = {}): Raster {
    const { annots = true, transparent = false, print = false, region } = opts;
    const { m } = this;
    return this.withPage(index, (page, g) => {
      if (opts.erase) this.eraseOn(page, g, opts.erase, index);
      if (opts.without) this.dropObjects(page, g, opts.without);
      const flags = (annots ? RENDER_ANNOTS : 0) | RENDER_REVERSE_BYTES | (print ? RENDER_PRINTING : 0);
      return this.paint(g, region ?? sheetOf(g), scale, transparent ? 0 : 255, (bmp, ...place) => {
        const show = annots && opts.erase?.notes?.length ? this.hideNotes(page, opts.erase.notes) : undefined;
        m.FPDF_RenderPageBitmap(bmp, page, ...place, 0, flags);
        show?.();
        const form = annots && this.formEnv();
        if (!form) return;
        m.FORM_OnAfterLoadPage(page, form);
        const back = opts.hide?.length ? this.hideFields(page, form, new Set(opts.hide)) : undefined;
        m.FPDF_FFLDraw(form, bmp, page, ...place, 0, flags);
        back?.();
        m.FORM_OnBeforeClosePage(page, form);
      });
    });
  }

  /** Холст под кусок страницы. draw получает его и то, где на нём стоит вся страница: слева, сверху, ширина и высота. */
  private paint(g: Geom, area: Box, scale: number, blank: number, draw: (bmp: number, x: number, y: number, w: number, h: number) => void): Raster {
    const { m, mem } = this;
    let s = scale;
    if (area.w * s * area.h * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (area.w * area.h));
    const W = Math.max(1, Math.round(area.w * s));
    const H = Math.max(1, Math.round(area.h * s));
    const buf = mem.malloc(W * H * 4);
    if (!buf) throw new UserError(t('Не хватило памяти, чтобы нарисовать страницу. Уменьшите разрешение.'), 'memory');
    this.heap.HEAPU8.fill(blank, buf, buf + W * H * 4);
    const bmp = m.FPDFBitmap_CreateEx(W, H, 4, buf, W * 4);
    const { w, h } = sheetOf(g);
    draw(bmp, -Math.round(area.x * s), -Math.round(area.y * s), Math.round(w * s), Math.round(h * s));
    m.FPDFBitmap_Destroy(bmp);
    const data = new Uint8ClampedArray(this.heap.HEAPU8.slice(buf, buf + W * H * 4).buffer);
    mem.free(buf);
    return { width: W, height: H, data };
  }

  /** Прячет пометки страницы, пока её рисуем. Возвращает, как было. */
  private hideNotes(page: number, places: number[]): () => void {
    const { m } = this;
    const count = m.FPDFPage_GetAnnotCount(page);
    const back = places.filter((i) => i < count).map((i) => {
      const a = m.FPDFPage_GetAnnot(page, i);
      const was = m.FPDFAnnot_GetFlags(a);
      m.FPDFAnnot_SetFlags(a, was | 2);
      return () => {
        m.FPDFAnnot_SetFlags(a, was);
        m.FPDFPage_CloseAnnot(a);
      };
    });
    return () => back.forEach((f) => f());
  }

  /** Прячет поля с такими именами, пока рисуем страницу. Возвращает, как было. */
  private hideFields(page: number, form: number, names: Set<string>): () => void {
    const { m, mem } = this;
    const back: (() => void)[] = [];
    for (let i = m.FPDFPage_GetAnnotCount(page) - 1; i >= 0; i--) {
      const a = m.FPDFPage_GetAnnot(page, i);
      const size = m.FPDFAnnot_GetFormFieldName(form, a, 0, 0);
      let name = '';
      if (size > 2) {
        const buf = mem.malloc(size);
        m.FPDFAnnot_GetFormFieldName(form, a, buf, size);
        name = this.heap.UTF16ToString(buf);
        mem.free(buf);
      }
      const was = m.FPDFAnnot_GetFlags(a);
      if (names.has(name)) {
        m.FPDFAnnot_SetFlags(a, was | 2);
        back.push(() => m.FPDFAnnot_SetFlags(a, was));
      }
      back.push(() => m.FPDFPage_CloseAnnot(a));
    }
    return () => back.forEach((f) => f());
  }

  private toVisual(g: Geom, x: number, y: number): [number, number] {
    switch (g.rot) {
      case 1: return [y - g.y0, x - g.x0];
      case 2: return [g.x0 + g.w - x, y - g.y0];
      case 3: return [g.y0 + g.h - y, g.x0 + g.w - x];
      default: return [x - g.x0, g.y0 + g.h - y];
    }
  }

  private toUser(g: Geom, vx: number, vy: number): [number, number] {
    switch (g.rot) {
      case 1: return [vy + g.x0, vx + g.y0];
      case 2: return [g.x0 + g.w - vx, vy + g.y0];
      case 3: return [g.x0 + g.w - vy, g.y0 + g.h - vx];
      default: return [vx + g.x0, g.y0 + g.h - vy];
    }
  }

  private boxVisual(g: Geom, l: number, b: number, r: number, t: number): Box {
    const [ax, ay] = this.toVisual(g, l, b);
    const [bx, by] = this.toVisual(g, r, t);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) };
  }

  private boxUser(g: Geom, box: Box): { l: number; b: number; r: number; t: number } {
    const [ax, ay] = this.toUser(g, box.x, box.y);
    const [bx, by] = this.toUser(g, box.x + box.w, box.y + box.h);
    return { l: Math.min(ax, bx), r: Math.max(ax, bx), b: Math.min(ay, by), t: Math.max(ay, by) };
  }

  /** Обычный текст страницы */
  text(index: number): string {
    const { m, mem } = this;
    return this.withPage(index, (page) => {
      const tp = m.FPDFText_LoadPage(page);
      const n = m.FPDFText_CountChars(tp);
      if (n <= 0) {
        m.FPDFText_ClosePage(tp);
        return '';
      }
      const buf = mem.malloc((n + 1) * 2);
      m.FPDFText_GetText(tp, 0, n, buf);
      const s = this.heap.UTF16ToString(buf);
      mem.free(buf);
      m.FPDFText_ClosePage(tp);
      return s.replace(/\r\n/g, '\n').replace(/\u0002|\ufffe/g, '-');
    });
  }

  /** Каждая буква страницы: где стоит, каким шрифтом, какого цвета */
  glyphs(index: number): Glyph[] {
    return this.withPage(index, (page, g) => single(this.letters(page, g)));
  }

  /** То же вместе со вторым слоем распознавания, если он есть. home — сюда попадает, какой надписи принадлежит буква. */
  private letters(page: number, g: Geom, home?: Map<Glyph, number>): Glyph[] {
    const { m, mem } = this;
    const tp = m.FPDFText_LoadPage(page);
    const n = m.FPDFText_CountChars(tp);
    const out: Glyph[] = [];
    const p = mem.malloc(256);
    const f64 = p; // 4 double
    const f32 = p + 40; // matrix: 6 float
    const ints = p + 72; // 4 uint
    const name = p + 96; // 128 байт
    type Style = Pick<Glyph, 'font' | 'bold' | 'italic' | 'serif' | 'mono' | 'color' | 'size' | 'angle' | 'hidden'>;
    const styles = new Map<number, Style>();
    const pageAngle = g.rot * 90;
    for (let i = 0; i < n; i++) {
      const code = m.FPDFText_GetUnicode(tp, i);
      if (!code) continue;
      const gen = m.FPDFText_IsGenerated(tp, i) === 1;
      const c = code === 2 || code === 0xfffe || code === SOFT ? '-' : String.fromCodePoint(code);
      m.FPDFText_GetCharBox(tp, i, f64, f64 + 8, f64 + 16, f64 + 24);
      const d = this.heap.HEAPF64;
      const [l, r, b, t] = [d[f64 >> 3], d[(f64 >> 3) + 1], d[(f64 >> 3) + 2], d[(f64 >> 3) + 3]];
      const box = this.boxVisual(g, l, b, r, t);
      m.FPDFText_GetCharOrigin(tp, i, f64, f64 + 8);
      const [bx, by] = this.toVisual(g, this.heap.HEAPF64[f64 >> 3], this.heap.HEAPF64[(f64 >> 3) + 1]);
      const obj = gen ? 0 : m.FPDFText_GetTextObject(tp, i);
      let st = styles.get(obj);
      if (!st) {
        m.FPDFText_GetMatrix(tp, i, f32);
        const mt = this.heap.HEAPF32.slice(f32 >> 2, (f32 >> 2) + 6);
        const scaleY = Math.hypot(mt[2], mt[3]) || 1;
        let angle = (-Math.atan2(mt[1], mt[0]) * 180) / Math.PI + pageAngle;
        angle = ((Math.round(angle * 10) / 10) % 360 + 360) % 360;
        m.FPDFText_GetFontInfo(tp, i, name, 127, ints);
        const flags = this.heap.HEAP32[ints >> 2];
        const font = this.heap.UTF8ToString(name).replace(/^[A-Z]{6}\+/, '');
        const weight = m.FPDFText_GetFontWeight(tp, i);
        m.FPDFText_GetFillColor(tp, i, ints, ints + 4, ints + 8, ints + 12);
        const u = this.heap.HEAPU32;
        const color = '#' + [0, 1, 2].map((k) => (u[(ints >> 2) + k] & 255).toString(16).padStart(2, '0')).join('');
        st = {
          font,
          // Имя надёжнее: вес движок угадывает по толщине штриха и на курсиве ошибается
          bold: /bold|black|heavy|semibold|demi/i.test(font) || (!/italic|oblique|regular|light|medium|book|[-,]roman/i.test(font) && (weight >= 600 || (flags & 0x40000) !== 0)),
          italic: /italic|oblique/i.test(font) || (flags & 0x40) !== 0,
          serif: (flags & 2) !== 0,
          mono: (flags & 1) !== 0,
          color,
          size: m.FPDFText_GetFontSize(tp, i) * scaleY,
          angle,
          ...(obj && m.FPDFTextObj_GetTextRenderMode(obj) === 3 && { hidden: true }),
        };
        if (!gen) styles.set(obj, st);
      }
      // Мягкий перенос в одних файлах — видимая чёрточка, в других — пустой знак посреди слова
      if (code === SOFT && (Math.min(box.w, box.h) < st.size * 0.02 || Math.max(box.w, box.h) > st.size * 0.6)) continue;
      const side = Math.round(st.angle / 90) & 1;
      const loose = !gen && Math.abs(st.angle - Math.round(st.angle / 90) * 90) < 1 && m.FPDFText_GetLooseCharBox(tp, i, f32);
      const lb = loose ? this.heap.HEAPF32.slice(f32 >> 2, (f32 >> 2) + 4) : null;
      const adv = lb ? (side !== (g.rot & 1) ? Math.abs(lb[1] - lb[3]) : Math.abs(lb[2] - lb[0])) : undefined;
      const glyph: Glyph = { c, ...box, bx, by, ...st, gen, ...(adv ? { adv } : {}) };
      if (obj) home?.set(glyph, obj);
      out.push(glyph);
    }
    mem.free(p);
    m.FPDFText_ClosePage(tp);
    return out;
  }

  /** Найти текст. Возвращает прямоугольники каждой находки. Какой пробел стоит в документе, обычный, неразрывный или узкий, на глаз не видно, поэтому искать это не мешает. */
  find(index: number, query: string, opts: { matchCase?: boolean; wholeWord?: boolean } = {}): { boxes: Box[]; start: number; count: number }[] {
    const { m, mem } = this;
    const what = query.replace(/\s+/g, ' ');
    return this.withPage(index, (page, g) => {
      const tp = m.FPDFText_LoadPage(page);
      const q = mem.malloc((what.length + 1) * 2);
      new Uint16Array(this.heap.HEAPU8.buffer, q, what.length + 1).set(what.split('').map((c) => c.charCodeAt(0)).concat(0));
      const search = m.FPDFText_FindStart(tp, q, opts.matchCase ? 1 : 0, 0);
      // Границы слов проверяем сами: PDFium знает только латинские
      const letter = (i: number) => i >= 0 && /[\p{L}\p{N}_]/u.test(String.fromCodePoint(m.FPDFText_GetUnicode(tp, i) || 32));
      const found: { boxes: Box[]; start: number; count: number }[] = [];
      while (m.FPDFText_FindNext(search)) {
        const start = m.FPDFText_GetSchResultIndex(search);
        const count = m.FPDFText_GetSchCount(search);
        if (opts.wholeWord && (letter(start - 1) || letter(start + count))) continue;
        found.push({ start, count, boxes: this.rangeBoxes(tp, g, start, count) });
      }
      m.FPDFText_FindClose(search);
      mem.free(q);
      // Неразрывный пробел PDFium знает, а узкий и тонкий для него буквы: фразы с ними ищем сами
      const text = what.trim().includes(' ') ? this.chars(tp) : '';
      if (NARROW.test(text)) {
        const re = new RegExp(what.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '\\s+'), `gu${opts.matchCase ? '' : 'i'}`);
        for (const { 0: { length: count }, index: start } of text.matchAll(re)) {
          if (!NARROW.test(text.slice(start, start + count)) || (opts.wholeWord && (letter(start - 1) || letter(start + count)))) continue;
          found.push({ start, count, boxes: this.rangeBoxes(tp, g, start, count) });
        }
        found.sort((a, b) => a.start - b.start);
      }
      const out = this.once(tp, found);
      m.FPDFText_ClosePage(tp);
      return out;
    });
  }

  /** Лист, распознанный дважды, отвечает на поиск два раза в одном и том же месте: второй ответ лишний */
  private once<T extends { boxes: Box[]; start: number }>(tp: number, hits: T[]): T[] {
    const { m } = this;
    const hidden = (i: number) => !m.FPDFText_IsGenerated(tp, i) && this.hidden(m.FPDFText_GetTextObject(tp, i), 1);
    const kept: T[] = [];
    for (const h of hits) {
      const [b] = h.boxes;
      const twin = b && kept.some(({ boxes: [o] }) => o && Math.abs(o.x + o.w / 2 - b.x - b.w / 2) < Math.min(o.w, b.w) / 2 && Math.abs(o.y + o.h / 2 - b.y - b.h / 2) < Math.min(o.h, b.h) * 0.35);
      if (!twin || !hidden(h.start)) kept.push(h);
    }
    return kept;
  }

  /**
   * Где написаны найденные слова. Слово с мягкой тенью браузер пишет ещё раз на месте каждой тени, невидимо, а в тексте листа остаётся
   * лишь первая из этих строк, и метка на ней само слово не закрыла бы. Поэтому рамка находки растягивается на все такие строки.
   */
  written(index: number, hits: { boxes: Box[]; start: number }[]): Box[] {
    if (!hits.length) return [];
    const { m } = this;
    return this.withPage(index, (page, g) => {
      const tp = m.FPDFText_LoadPage(page);
      const lines: { obj: number; box: Box }[] = [];
      const visit = (list: number[], outer: Mat, depth = 0) => {
        for (const obj of list) {
          const type = m.FPDFPageObj_GetType(obj);
          if (type === 1) lines.push({ obj, box: this.objBox(obj, g, outer) });
          else if (type === 5 && depth < 8) visit(this.insideOf(obj), mul(this.matrix(obj), outer), depth + 1);
        }
      };
      visit(this.objects(page), IDENTITY);
      const out = hits.flatMap(({ boxes, start }) => {
        const first = m.FPDFText_GetTextObject(tp, start);
        const at = lines.find(({ obj }) => obj === first)?.box;
        const moves = at ? lines.map(({ box: b }) => ({ x: b.x - at.x, y: b.y - at.y, w: b.w - at.w, h: b.h - at.h }))
          .filter((d) => Math.abs(d.w) + Math.abs(d.h) < 0.1 && Math.abs(d.x) < at.w / 2 && Math.abs(d.y) < at.h) : [];
        return boxes.map((b) => frame([b, ...moves.map((d) => ({ ...b, x: b.x + d.x, y: b.y + d.y }))]));
      });
      m.FPDFText_ClosePage(tp);
      return out;
    });
  }

  /** Текст страницы, где у каждого знака тот же номер, что у PDFium */
  private chars(tp: number): string {
    const { m } = this;
    const n = m.FPDFText_CountChars(tp);
    let s = '';
    for (let i = 0; i < n; i++) {
      const u = m.FPDFText_GetUnicode(tp, i);
      s += u && u < 0x10000 ? String.fromCharCode(u) : ' ';
    }
    return s;
  }

  private rangeBoxes(tp: number, g: Geom, start: number, count: number): Box[] {
    const { m, mem } = this;
    const n = m.FPDFText_CountRects(tp, start, count);
    const p = mem.malloc(32);
    const boxes: Box[] = [];
    for (let i = 0; i < n; i++) {
      if (!m.FPDFText_GetRect(tp, i, p, p + 8, p + 16, p + 24)) continue;
      const d = this.heap.HEAPF64;
      const [l, t, r, b] = [d[p >> 3], d[(p >> 3) + 1], d[(p >> 3) + 2], d[(p >> 3) + 3]];
      boxes.push(this.boxVisual(g, l, b, r, t));
    }
    mem.free(p);
    return boxes;
  }

  /** Поиск по регулярному выражению: телефоны, почта, ИНН и так далее */
  findRegex(index: number, re: RegExp): { text: string; boxes: Box[]; start: number }[] {
    const { m } = this;
    return this.withPage(index, (page, g) => {
      const tp = m.FPDFText_LoadPage(page);
      const s = this.chars(tp);
      const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
      const found: { text: string; boxes: Box[]; start: number }[] = [];
      for (const hit of s.matchAll(new RegExp(re.source, flags))) {
        if (!hit[0].length) continue;
        found.push({ text: hit[0].replace(/\s+/g, ' ').trim(), start: hit.index, boxes: this.rangeBoxes(tp, g, hit.index, hit[0].length) });
      }
      const out = this.once(tp, found);
      m.FPDFText_ClosePage(tp);
      return out;
    });
  }

  /**
   * Удалить содержимое под прямоугольниками. Текст и пиксели картинок исчезают из файла.
   * Векторную графику целиком под меткой тоже убираем. Если сложная фигура попала под метку
   * лишь частично, вырезать кусок нельзя — возвращаем true: страницу надо превратить в картинку.
   * veils — сквозь что на листе видны снимки и буквы. До таких движок не достаёт, и тогда смотрим, можно ли под меткой что-то прочесть.
   */
  redact(index: number, boxes: Box[], opts: { black?: boolean; veils?: Set<Veil> } = {}): boolean {
    const { m } = this;
    const veils = opts.veils ?? new Set<Veil>();
    const complex = this.withPage(index, (page, g) => {
      const shapes = () => this.objects(page).flatMap((obj) => {
        const type = m.FPDFPageObj_GetType(obj);
        return type === 2 || type === 4 || type === 5 || this.isVeil(obj, type, veils) ? [{ obj, type, box: this.objBox(obj, g) }] : [];
      });
      // До движка: плашку, которую он поставит на место слова, от фигуры того же размера уже не отличить
      for (const { obj, box } of shapes()) if (boxes.some((r) => contains(r, box)) && m.FPDFPage_RemoveObject(page, obj)) m.FPDFPageObj_Destroy(obj);
      this.eraseRects(page, g, boxes, !!opts.black);
      const found = shapes().some(({ obj, type, box }) => boxes.some((r) => overlaps(box, r)) && this.isComplex(obj, type));
      m.FPDFPage_GenerateContent(page);
      return found;
    });
    return complex || (!!veils.size && this.legible(index, boxes, veils));
  }

  /**
   * Видно ли под метками что-то сквозь маски и узоры. Каждую такую фигуру рисуем одну, без остального листа:
   * ровная заливка и край мягкой тени ничего не выдают, а буквы и снимки заметны сразу.
   */
  private legible(index: number, boxes: Box[], veils: Set<Veil>): boolean {
    const { m } = this;
    return this.withPage(index, (page, g) => {
      const found: { obj: number; type: number; box: Box }[] = [];
      const visit = (list: number[], outer: Mat, through: boolean, depth = 0) => {
        for (const obj of list) {
          const type = m.FPDFPageObj_GetType(obj);
          const veil = through || (veils.has('mask') && m.FPDFPageObj_HasTransparency(obj));
          if (type === 5 && depth < 8) {
            visit(this.insideOf(obj), mul(this.matrix(obj), outer), veil, depth + 1);
            continue;
          }
          m.FPDFPageObj_SetIsActive(obj, false);
          if (type === 1 || !(veil || this.isVeil(obj, type, veils))) continue;
          const box = this.objBox(obj, g, outer);
          if (boxes.some((r) => overlaps(box, r))) found.push({ obj, type, box });
        }
      };
      visit(this.objects(page), IDENTITY, false);
      // Столько их бывает на чертежах, и смотреть по одной слишком долго
      if (found.length > 200) return true;
      const draw = (area: Box) => this.paint(g, area, 2, 0, (bmp, ...place) => m.FPDF_RenderPageBitmap(bmp, page, ...place, 0, RENDER_REVERSE_BYTES));
      const [dark, lit]: (typeof found)[] = [[], []];
      for (const shape of found) {
        const { obj, box } = shape;
        m.FPDFPageObj_SetIsActive(obj, true);
        // У самого края метки видно то, что осталось рядом с ней
        const seen = boxes.map((r) => crop(box, { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 }, 0)).filter((a) => a.w > 0.5 && a.h > 0.5).map(draw);
        const told = seen.some(telling);
        (!told && seen.every(blank) && blank(draw(box)) ? dark : lit).push(shape);
        m.FPDFPageObj_SetIsActive(obj, false);
        if (told) return true;
      }
      // Фигуры не видно нигде: она может лежать в выключенном слое. Но лист с мягким краем Chrome рисует дважды, и вторую копию видно.
      const size = ({ obj, type }: (typeof found)[0]) => (type === 2 ? m.FPDFPath_CountSegments(obj) : 0);
      return dark.some((a) => !lit.some((b) => a.type === b.type && size(a) === size(b) && Math.abs(a.box.x - b.box.x) + Math.abs(a.box.y - b.box.y) + Math.abs(a.box.w - b.box.w) + Math.abs(a.box.h - b.box.h) < 0.1));
    });
  }

  /** Удалить только текст. Картинки под ним остаются целыми: это нужно для правки надписей. */
  removeText(index: number, boxes: Box[]): void {
    this.withPage(index, (page, g) => {
      this.strip(page, g, { text: boxes });
      this.m.FPDFPage_GenerateContent(page);
    });
  }

  /** Стереть подхваченные надписи и картинки насовсем */
  async erase(index: number, e: Erase): Promise<void> {
    await ready((e.scan ?? []).map((p) => p.as));
    // Сначала смотрим, чем закрыть слова снимка, потом сжимаем куски листа и только после этого кладём их на страницу
    const { own, cuts }: Cover = !e.scan?.length ? { own: [], cuts: [] } : this.withPage(index, (page, g) => {
      this.strip(page, g, e);
      return this.coverOf(page, g, e.scan!, false);
    });
    for (const c of cuts) if (c.raster) c.jpeg = await packed(c.raster);
    for (const { raw, jpeg, dots } of own) this.renewed!.push({ page: index, raw, jpeg, dots });
    this.withPage(index, (page, g) => {
      this.strip(page, g, e);
      this.lay(page, g, { own: [], cuts });
      if (e.scan?.length) this.reword(index, page, g, e.scan);
      this.m.FPDFPage_GenerateContent(page);
    });
  }

  /** Меняет страницу только в памяти. Пока содержимое не записано, файл остаётся прежним: так работает превью. */
  private eraseOn(page: number, g: Geom, e: Erase, index: number): void {
    this.strip(page, g, e);
    if (!e.scan?.length) return;
    const key = JSON.stringify([index, e.images, e.text, e.scan]);
    const cover = this.covers.get(key) ?? this.coverOf(page, g, e.scan, true);
    this.covers.delete(key);
    this.covers.set(key, cover);
    for (const old of [...this.covers.keys()].slice(0, -COVERS)) this.covers.delete(old);
    this.lay(page, g, cover);
  }

  /** Снять со страницы картинки и надписи, которых больше нет */
  private strip(page: number, g: Geom, { images, text }: Erase): void {
    if (images?.length) {
      const all = this.imageObjects(page);
      for (const i of new Set(images)) {
        const it = all[i];
        if (it && (it.parent ? this.m.FPDFFormObj_RemoveObject(it.parent, it.obj) : this.m.FPDFPage_RemoveObject(page, it.obj))) this.m.FPDFPageObj_Destroy(it.obj);
      }
    }
    // Картинку на время снимаем со страницы, чтобы стирание её не задело
    if (text?.length) this.aside(page, (obj) => this.m.FPDFPageObj_GetType(obj) === 3 && text.some((r) => overlaps(this.objBox(obj, g), r)), () => this.eraseText(page, g, text));
  }

  /**
   * Стереть надписи под рамками. Картинку внутри формы со страницы не снять, а стирание задело бы её точки. Поэтому надпись, от которой
   * ничего не остаётся, уносим с картинки за край листа и стираем там, а на месте стираем только части надписей.
   */
  private eraseText(page: number, g: Geom, boxes: Box[]): void {
    const { m } = this;
    if (!this.imageObjects(page).some((x) => x.parent)) return this.eraseRects(page, g, boxes, false);
    const home = new Map<Glyph, number>();
    this.letters(page, g, home);
    /** Попадают ли под рамки все буквы надписи */
    const whole = new Map<number, boolean>();
    for (const [c, obj] of home) {
      if (!c.c.trim()) continue;
      const cell = c.angle ? c : { x: c.x + c.w * 0.3, y: c.by - c.size * 0.75, w: c.w * 0.4, h: c.size * 0.9 };
      whole.set(obj, whole.get(obj) !== false && boxes.some((r) => overlaps(cell, r)));
    }
    const left: Box[] = [];
    /** Формы, которые движок запишет заново прямо во время стирания */
    const busy = new Set<number>();
    const visit = (list: number[], outer: Mat, inside: number[]) => {
      const gone: Box[] = [];
      for (const obj of list) {
        const type = m.FPDFPageObj_GetType(obj);
        if (type === 5 && inside.length < 8) visit(this.insideOf(obj), mul(this.matrix(obj), outer), [...inside, obj]);
        if (type !== 1) continue;
        const box = this.objBox(obj, g, outer);
        if (!boxes.some((r) => overlaps(box, r))) continue;
        // Повтор надписи на том же месте движок в тексте не показывает
        if (whole.get(obj) ?? gone.some((b) => same(b, box))) {
          gone.push(box);
          this.park(obj, outer, g);
        } else if (!this.hidden(obj, type)) {
          left.push(box);
          for (const f of inside) busy.add(f);
        }
      }
    };
    visit(this.objects(page), IDENTITY, []);
    const rest = boxes.filter((r) => left.some((b) => overlaps(b, r)));
    // На это время уезжают за край листа и картинки из остальных форм. Из тех, что сейчас запишутся, нельзя: там осталось бы временное место.
    const places = rest.length ? this.imageObjects(page).filter((x) => x.parent && !busy.has(x.parent)).map(({ obj, mat }) => ({ obj, mat, own: this.matrix(obj) })) : [];
    for (const { obj, mat, own } of places) this.move(obj, mul(own, mul(mul(mat, translate(FAR * 3, 0)), inverse(mat))));
    this.eraseRects(page, g, rest, false);
    for (const { obj, own } of places) this.move(obj, own);
    this.eraseFar(page, g);
  }

  private move(obj: number, mat: Mat): void {
    const p = this.mem.malloc(24);
    this.heap.HEAPF32.set(mat, p >> 2);
    this.m.FPDFPageObj_SetMatrix(obj, p);
    this.mem.free(p);
  }

  /** Стереть то, что унесли за край листа */
  private eraseFar(page: number, g: Geom): void {
    this.eraseRects(page, g, [this.boxVisual(g, FAR, -FAR, FAR * 2, FAR)], false);
  }

  /** Снять с листа надписи невидимого слоя, которых коснулась правка, и оставить место словам, которые встанут вместо них */
  private reword(index: number, page: number, g: Geom, patches: Patch[]): void {
    const { m } = this;
    const home = new Map<Glyph, number>();
    const fresh = relettered(this.letters(page, g, home), home, patches);
    // Невидимых слов на листе могло не остаться: их стёрли вместе с надписью поверх них. Тогда новые лягут поверх листа.
    if (!fresh.size) this.slots.push({ page: index, outer: IDENTITY, words: patches.flatMap((p) => p.layer ?? []) });
    const read = new Set(home.values());
    const visit = (list: number[], outer: Mat, depth: number) => {
      const gone: Box[] = [];
      for (const obj of list) {
        const type = m.FPDFPageObj_GetType(obj);
        if (type === 5 && depth < 8) visit(this.insideOf(obj), mul(this.matrix(obj), outer), depth + 1);
        if (!this.hidden(obj, type)) continue;
        const box = this.objBox(obj, g);
        // Повтор надписи на том же месте движок в тексте не показывает. Останься он в файле, в нём нашлось бы прежнее слово.
        const words = fresh.get(obj) ?? (!read.has(obj) && gone.some((b) => same(b, box)) ? [] : undefined);
        if (!words) continue;
        gone.push(box);
        this.park(obj, outer, g, words.length ? this.slots.push({ page: index, outer, words }) - 1 : undefined);
      }
    };
    visit(this.objects(page), IDENTITY, 0);
    this.eraseFar(page, g);
  }

  /**
   * Унести надпись далеко за край листа: сотрут её там, потому что рядом со снимком стирание задело бы и его точки. С номером от неё
   * остаётся пустое место для слов — ряд пустых букв, который попадает под стирание только наполовину. Не сотри движок в форме
   * ничего, он не записал бы её заново.
   */
  private park(obj: number, outer: Mat, g: Geom, place?: number): void {
    const { m, mem } = this;
    const p = mem.malloc(32);
    const put = (mat: Mat) => {
      this.heap.HEAPF32.set(mat, p >> 2);
      m.FPDFPageObj_SetMatrix(obj, p);
    };
    let at = translate(FAR * 1.5, 0);
    if (place !== undefined) {
      m.FPDFPageObj_SetStrokeWidth(obj, PLACE + place);
      m.FPDFTextObj_GetFontSize(obj, p);
      const k = 10 / this.heap.HEAPF32[p >> 2];
      put(scale(k));
      const write = (code: number): number => {
        this.heap.HEAPU32.fill(code, p >> 2, (p >> 2) + 8);
        m.FPDFText_SetCharcodes(obj, p, 8);
        return this.objBox(obj, { ...g, rot: 0 }).w;
      };
      // Восемь букв кегля 10. Не у всякой есть ширина, а без неё весь ряд встанет в одну точку и сотрётся целиком.
      let [letter, wide] = [0, 0];
      for (let code = 0; code < 256 && wide < 15; code++) {
        const w = write(code);
        if (w > wide) [letter, wide] = [code, w];
      }
      write(letter);
      at = mul(scale(k), translate(FAR - wide / 2, 0));
    }
    put(mul(at, inverse(outer)));
    mem.free(p);
  }

  private matrix(obj: number): Mat {
    const p = this.mem.malloc(24);
    const mat = this.m.FPDFPageObj_GetMatrix(obj, p) ? ([...this.heap.HEAPF32.subarray(p >> 2, (p >> 2) + 6)] as Mat) : IDENTITY;
    this.mem.free(p);
    return mat;
  }

  private hidden = (obj: number, type: number): boolean => type === 1 && this.m.FPDFTextObj_GetTextRenderMode(obj) === 3;

  private objects(page: number): number[] {
    return Array.from({ length: this.m.FPDFPage_CountObjects(page) }, (_, i) => this.m.FPDFPage_GetObject(page, i));
  }

  private insideOf(form: number): number[] {
    return Array.from({ length: this.m.FPDFFormObj_CountObjects(form) }, (_, i) => this.m.FPDFFormObj_GetObject(form, i));
  }

  /** Сделать дело, пока часть объектов снята со страницы, и вернуть их на прежние места */
  private aside(page: number, which: (obj: number) => boolean, work: () => void): void {
    const { m } = this;
    const all = this.objects(page);
    const parked = new Set(all.filter(which));
    for (const obj of parked) m.FPDFPage_RemoveObject(page, obj);
    work();
    const places = new Map(this.objects(page).map((obj, i) => [obj, i]));
    // Сверху вниз: каждый встаёт сразу под ближайшего соседа, который остался на листе
    let at = places.size;
    for (const obj of all.reverse()) {
      if (parked.has(obj)) m.FPDFPage_InsertObjectAtIndex(page, obj, at);
      else at = places.get(obj) ?? at;
    }
  }

  /** Есть ли в объекте такое содержимое. Форму смотрим насквозь */
  private holds(obj: number, test: (obj: number, type: number) => boolean, depth = 0): boolean {
    const { m } = this;
    const type = m.FPDFPageObj_GetType(obj);
    if (type !== 5) return test(obj, type);
    if (depth < 8) for (let i = 0, n = m.FPDFFormObj_CountObjects(obj); i < n; i++) if (this.holds(m.FPDFFormObj_GetObject(obj, i), test, depth + 1)) return true;
    return false;
  }

  /** Положить правку снимка на страницу. Надписи, которые уже стоят поверх него, остаются видны. */
  private lay(page: number, g: Geom, { own, cuts }: Cover): void {
    const { m } = this;
    for (const o of own) {
      const old = m.FPDFPage_GetObject(page, o.at - 1);
      if (!m.FPDFPage_RemoveObject(page, old)) continue;
      m.FPDFPageObj_Destroy(old);
      m.FPDFPage_InsertObjectAtIndex(page, this.imageOf(o, o.mat), o.at - 1);
    }
    // Сверху вниз: положенное сейчас не сдвинет места тех, кто ляжет ниже
    for (const c of [...cuts].sort((a, b) => b.at - a.at)) m.FPDFPage_InsertObjectAtIndex(page, c.color ? this.block(g, c, c.color) : this.picture(g, c), c.at);
  }

  /** Чем закрыть слова: они уходят с листа вместе с краской, а под ними такая же бумага, с той же тенью и тем же зерном */
  private coverOf(page: number, g: Geom, patches: Patch[], screen: boolean): Cover {
    const all = this.objects(page);
    const drawn = all.flatMap((obj, i) => (this.holds(obj, (_, type) => type !== 1) ? [{ box: this.objBox(obj, g), at: i + 1 }] : []));
    const level = (p: Box) => drawn.findLast((o) => overlaps(o.box, p))?.at ?? 0;
    const sheet = sheetOf(g);
    const layers = new Map<string, { at: number; lattice: Lattice; own?: Own; groups: { own: Patch[]; area: Box }[] }>();
    // Правка может только поправить невидимый слой: тогда рамка пустая и писать нечего, и снимок остаётся как есть.
    // Слова, которым не хватило листа, тоже остаются только в слое.
    const seen = patches.filter((p) => p.as || (p.w > 0 && p.h > 0)).map((own) => ({ own, box: spanOf(own) })).filter((x) => overlaps(x.box, sheet));
    for (const { own: list, box } of gathered(seen)) {
      const at = level(box);
      const { lattice, own } = this.lattice(page, g, list, MAX_DENSITY);
      const key = JSON.stringify([at, lattice]);
      const layer = layers.get(key) ?? { at, lattice, own, groups: [] };
      layer.groups.push({ own: list, area: crop(box, sheet, MARGIN) });
      layers.set(key, layer);
    }
    const out: Cover = { own: [], cuts: [] };
    for (const { at, lattice, own, groups } of layers.values()) {
      const above = new Set(all.slice(at).filter((obj) => this.holds(obj, (x, type) => !this.hidden(x, type))));
      const shootAt = (grid: Grid): Raster => {
        let shot!: Raster;
        const draw = () => { shot = this.shoot(page, g, grid); };
        if (above.size) this.aside(page, (obj) => above.has(obj), draw);
        else draw();
        return shot;
      };
      // Обычно весь лист снимаем один раз, а у огромного чертежа каждое место отдельно
      const base = gridOn(lattice, crop(frame(groups.map((x) => x.area)), sheet, 0));
      const shot = base.w * base.h <= MAX_PIXELS ? shootAt(base) : null;
      const mender = own && this.mender(page, g, own, all[at - 1], screen);
      for (const { own: list, area } of groups) {
        let grid = gridOn(lattice, area);
        for (let n = 2; grid.w * grid.h > MAX_PIXELS; n *= 2) grid = gridOn(coarse(lattice, n), area);
        const part = shot ? cutOut(shot, Math.round(grid.ox - base.ox), Math.round(grid.oy - base.oy), grid.w, grid.h) : shootAt(grid);
        const was = mender && { ...part, data: part.data.slice() };
        const { flat, boxes } = relaid(part, list.map((p) => jobOf(p, grid)), grid.k, !!was);
        if (flat) {
          list.forEach((p, i) => out.cuts.push({ x: p.x, y: p.y, w: p.w, h: p.h, at: level(p), color: flat[i] }));
          continue;
        }
        const [x, y] = [Math.round(grid.ox - grid.x * grid.sx), Math.round(grid.oy - grid.y * grid.sy)];
        const inside = boxes.every((b) => b.x + x >= 0 && b.y + y >= 0 && b.x + b.w + x <= grid.cols! && b.y + b.h + y <= grid.rows!);
        if (was && grid.sx === lattice.sx && inside && mender.mend(filed(was, { x, y }, own!.spin, own!.width, own!.height), filed(part, { x, y }, own!.spin, own!.width, own!.height))) continue;
        // Рамка на пару сотых точки меньше самих точек: движок округляет её наружу, и от ошибки в последнем знаке кусок растянулся бы на лишнюю точку
        for (const b of boxes) out.cuts.push({ x: (b.x + grid.ox + EDGE) / grid.sx, y: (b.y + grid.oy + EDGE) / grid.sy, w: (b.w - EDGE * 2) / grid.sx, h: (b.h - EDGE * 2) / grid.sy, at, raster: cutOut(part, b.x, b.y, b.w, b.h) });
      }
      const done = mender?.done();
      if (done) out.own.push({ ...done, at, mat: own!.mat, raw: this.dataOf(own!.obj) });
    }
    return out;
  }

  /**
   * Чем вписать правку в сам снимок. Ничего не вернёт, если это не получится: слова закрывает не он, на листе есть второй
   * такой же (в файле он один, и поменялись бы оба) или он записан так, что без потерь его не изменить.
   */
  private mender(page: number, g: Geom, own: Own, holder: number | undefined, screen: boolean): Mender | null {
    const { m } = this;
    const { obj, width, height } = own;
    if (!(screen || this.renewed) || width * height > MAX_PIXELS || !holder || !this.holds(holder, (x) => x === obj)) return null;
    if (screen && !this.plain(holder, own, g)) return null;
    const p = this.mem.malloc(8);
    const twins = this.imageObjects(page).filter((x) => {
      if (x.obj === obj || !m.FPDFImageObj_GetImagePixelSize(x.obj, p, p + 4)) return false;
      return this.heap.HEAPU32[p >> 2] === width && this.heap.HEAPU32[(p + 4) >> 2] === height;
    });
    this.mem.free(p);
    if (twins.length) {
      const raw = this.dataOf(obj);
      if (twins.some((x) => m.FPDFImageObj_GetImageDataRaw(x.obj, 0, 0) === raw.length && this.dataOf(x.obj).every((v, i) => v === raw[i]))) return null;
    }
    const filters = this.filters(obj);
    const last = filters.at(-1);
    if (last === 'JPXDecode') return null;
    if (last === 'DCTDecode') return jpegMender(this.dataOf(obj, filters.length > 1), width, height);
    return firstOf(
      // Числа записаны как есть: меняем их и не трогаем описание цветов
      () => {
        const data = this.dataOf(obj, true);
        const n = data.length / width / height;
        return n === 1 || n === 3 ? dotsMender({ width, height, gray: n === 1, data, same: true }) : null;
      },
      () => {
        const bmp = m.FPDFImageObj_GetBitmap(obj);
        const r = bmp ? this.bitmap(bmp) : null;
        if (bmp) m.FPDFBitmap_Destroy(bmp);
        return r && r.width === width && r.height === height ? dotsMender(dotsOf(r)) : null;
      },
    );
  }

  /** Можно ли на экране поставить вместо снимка другой: он не обрезан, а если лежит в форме, то ничего видимого в ней больше нет */
  private plain(holder: number, { obj, outer, box }: Own, g: Geom): boolean {
    const { m, mem } = this;
    if (this.holds(holder, (x, type) => x !== obj && !this.hidden(x, type))) return false;
    const sheet = sheetOf(g);
    const seen = crop(box, sheet, 0);
    const p = mem.malloc(8);
    const whole = [holder, obj].every((x) => {
      const clip = m.FPDFPageObj_GetClipPath(x);
      for (let i = 0, n = clip ? m.FPDFClipPath_CountPaths(clip) : 0; i < n; i++) {
        const points: [number, number][] = [];
        for (let k = 0, s = m.FPDFClipPath_CountPathSegments(clip, i); k < s; k++) if (m.FPDFPathSegment_GetPoint(m.FPDFClipPath_GetPathSegment(clip, i, k), p, p + 4)) points.push([this.heap.HEAPF32[p >> 2], this.heap.HEAPF32[(p + 4) >> 2]]);
        // Внутри формы движок записывает рамку то в её мерах, то в мерах листа
        const fits = [IDENTITY, outer].some((mat) => {
          const [xs, ys] = [0, 1].map((c) => points.map(([x, y]) => apply(mat, x, y)[c]));
          return contains(this.boxVisual(g, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), seen);
        });
        if (points.length && !fits) return false;
      }
      return true;
    });
    mem.free(p);
    return whole;
  }

  /** Байты картинки, как они лежат в файле, или после распаковки: JPEG при этом остаётся JPEG */
  private dataOf(obj: number, unpacked = false): Uint8Array {
    const { m, mem } = this;
    const get = (buf: number, size: number) => (unpacked ? m.FPDFImageObj_GetImageDataDecoded(obj, buf, size) : m.FPDFImageObj_GetImageDataRaw(obj, buf, size));
    const size = get(0, 0);
    const buf = mem.malloc(size);
    get(buf, size);
    const out = this.heap.HEAPU8.slice(buf, buf + size);
    mem.free(buf);
    return out;
  }

  private filters(obj: number): string[] {
    const { m, mem } = this;
    const p = mem.malloc(64);
    const out = Array.from({ length: m.FPDFImageObj_GetImageFilterCount(obj) }, (_, i) => {
      m.FPDFImageObj_GetImageFilter(obj, i, p, 60);
      return this.heap.UTF8ToString(p);
    });
    mem.free(p);
    return out;
  }

  /** Кусок листа вокруг слов точка в точку, как на самом снимке, и сетка, по которой видно, где на нём что стоит. most — подробнее не нужно. */
  shot(index: number, area: Box, boxes: Box[], most: number): { r: Raster; grid: Grid } {
    return this.withPage(index, (page, g) => {
      const grid = gridOn(this.lattice(page, g, boxes, most).lattice, crop(area, sheetOf(g), 0));
      return { r: this.shoot(page, g, grid), grid };
    });
  }

  /**
   * Нарисовать кусок листа по точкам его снимка. Если попасть мимо них хотя бы на половину точки, движок пересчитает
   * весь рисунок, и буквы, которых правка не касалась, станут мягче прежних.
   */
  private shoot(page: number, g: Geom, { sx, sy, x, y, cols, rows, ox, oy, w, h }: Grid): Raster {
    const { m, mem } = this;
    const buf = mem.malloc(w * h * 4);
    if (!buf) throw new UserError(t('Не хватило памяти, чтобы нарисовать страницу. Уменьшите разрешение.'), 'memory');
    this.heap.HEAPU8.fill(255, buf, buf + w * h * 4);
    const bmp = m.FPDFBitmap_CreateEx(w, h, 4, buf, w * 4);
    // Снимок делаем чуть меньше: ошибка округления не добавит ему лишний столбец
    const [slim, short] = [cols ? 1 - (EDGE * 2) / cols : 1, rows ? 1 - (EDGE * 2) / rows : 1];
    const p = mem.malloc(40);
    this.heap.HEAPF32.set([
      sx * slim, 0, 0, sy * short,
      x * sx * (1 - slim) - ox + (cols ? EDGE : 0), y * sy * (1 - short) - oy + (rows ? EDGE : 0),
      0, 0, w, h,
    ], p >> 2);
    m.FPDF_RenderPageBitmapWithMatrix(bmp, page, p, p + 24, RENDER_REVERSE_BYTES);
    mem.free(p);
    m.FPDFBitmap_Destroy(bmp);
    const data = new Uint8ClampedArray(this.heap.HEAPU8.slice(buf, buf + w * h * 4).buffer);
    mem.free(buf);
    return { width: w, height: h, data };
  }

  /** Точки самого подробного снимка под этими рамками. Если их больше, чем нужно, складываем по несколько в одну. own — сам снимок, если решётка взята точно у него. */
  private lattice(page: number, g: Geom, boxes: Box[], most: number): { lattice: Lattice; own?: Own } {
    const { m, mem } = this;
    const p = mem.malloc(32);
    let [best, found]: [number, (Lattice & { own: Own }) | null] = [0, null];
    const under: number[] = [];
    for (const { obj, mat: outer } of this.imageObjects(page)) {
      if (!m.FPDFPageObj_GetMatrix(obj, p) || !m.FPDFImageObj_GetImagePixelSize(obj, p + 24, p + 28)) continue;
      const mat = mul([...this.heap.HEAPF32.subarray(p >> 2, (p >> 2) + 6)] as Mat, outer);
      const [a, b, c, d, e, f] = mat;
      const [w, h] = this.heap.HEAPU32.subarray((p + 24) >> 2, (p + 32) >> 2);
      const box = this.boxVisual(g, Math.min(e, e + a, e + c, e + a + c), Math.min(f, f + b, f + d, f + b + d), Math.max(e, e + a, e + c, e + a + c), Math.max(f, f + b, f + d, f + b + d));
      const k = Math.max(w / Math.hypot(a, b), h / Math.hypot(c, d));
      if (!boxes.some((v) => overlaps(box, v))) continue;
      under.push(obj);
      if (k <= best) continue;
      [best, found] = [k, null];
      // Снимок стоит на листе прямо или на боку, и точки у него квадратные: берём его решётку
      const [along, across] = [Math.max(Math.abs(b), Math.abs(c)) * k, Math.max(Math.abs(a), Math.abs(d)) * k];
      if (Math.min(along, across) > 0.4) continue;
      const [cols, rows] = along > across === !(g.rot % 2) ? [h, w] : [w, h];
      const [sx, sy] = [cols / box.w, rows / box.h];
      if (Math.abs(sx / sy - 1) >= 0.03) continue;
      const [o, u, v] = [[0, 0], [1, 0], [0, 1]].map(([x, y]) => this.toVisual(g, ...apply(mat, x, y)));
      const spin = spinOf({ x: u[0] - o[0], y: u[1] - o[1] }, { x: v[0] - o[0], y: v[1] - o[1] });
      found = { sx, sy, x: box.x, y: box.y, cols, rows, own: { obj, mat, outer, spin, width: w, height: h, box } };
    }
    mem.free(p);
    // Иные сканеры пишут бумагу и цвет букв грубо, а подробной делают только маску букв. Её размера движок не говорит.
    const layers = best >= 1 && best < 2.5 && under.length > 1 && under.some((obj) => this.holed(page, obj));
    if (layers && found) return { lattice: fine(found, Math.ceil(Math.min(most, 300 / 72) / best)) };
    const n = Math.max(1, Math.ceil(best / most - 0.01));
    if (found && best >= 1) {
      const { own, ...lattice } = found;
      return n === 1 ? { lattice, own } : { lattice: coarse(lattice, n) };
    }
    // Буквы, нарисованные линиями, а не снятые, на большом увеличении остаются чёткими: им точек нужно больше
    const k = Math.min(most, best ? Math.max(1, best) : 400 / 72);
    return { lattice: { sx: k, sy: k, x: 0, y: 0 } };
  }

  /** Прозрачна ли картинка больше чем наполовину. Матрицу ради этого не меняем: движок переписал бы весь лист. */
  private holed(page: number, obj: number): boolean {
    const { m } = this;
    const bmp = m.FPDFImageObj_GetRenderedBitmap(this.doc, page, obj);
    const raster = bmp && this.bitmap(bmp);
    if (bmp) m.FPDFBitmap_Destroy(bmp);
    if (!raster) return false;
    let clear = 0;
    for (let i = 3; i < raster.data.length; i += 4) clear += +(raster.data[i] < 128);
    return clear > raster.width * raster.height * 0.5;
  }

  private block(g: Geom, box: Box, color: number[]): number {
    const { m } = this;
    const u = this.boxUser(g, box);
    const rect = m.FPDFPageObj_CreateNewRect(u.l, u.b, u.r - u.l, u.t - u.b);
    m.FPDFPath_SetDrawMode(rect, 1, false);
    m.FPDFPageObj_SetFillColor(rect, ...(color.map(Math.round) as [number, number, number]), 255);
    return rect;
  }

  private picture(g: Geom, { raster, jpeg, x, y, w, h }: Cut): number {
    // Картинка — единичный квадрат: его углы встают в углы рамки, как их видно на повёрнутом листе
    const [o, a, b] = [[x, y + h], [x + w, y + h], [x, y]].map(([u, v]) => this.toUser(g, u, v));
    return this.imageOf(jpeg ? { jpeg } : { dots: dotsOf(raster!) }, [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1], o[0], o[1]]);
  }

  private imageOf({ jpeg, dots }: Renewed, mat: Mat): number {
    const { m, mem } = this;
    const obj = m.FPDFPageObj_NewImageObj(this.doc);
    if (jpeg) {
      const p = mem.malloc(jpeg.length);
      this.heap.HEAPU8.set(jpeg, p);
      m.EPDFImageObj_SetJpeg(0, 0, obj, p, jpeg.length);
      mem.free(p);
    } else {
      // Серому снимку хватает одного числа на точку
      const { width, height, gray, data } = dots!;
      const bmp = m.FPDFBitmap_CreateEx(width, height, gray ? 1 : 2, 0, 0);
      const [p, stride] = [m.FPDFBitmap_GetBuffer(bmp), m.FPDFBitmap_GetStride(bmp)];
      const heap = this.heap.HEAPU8;
      for (let y = 0; y < height; y++) {
        if (gray) heap.set(data.subarray(y * width, (y + 1) * width), p + y * stride);
        else for (let x = 0, i = y * width * 3, o = p + y * stride; x < width; x++, i += 3, o += 3) {
          heap[o] = data[i + 2];
          heap[o + 1] = data[i + 1];
          heap[o + 2] = data[i];
        }
      }
      m.FPDFImageObj_SetBitmap(0, 0, obj, bmp);
      m.FPDFBitmap_Destroy(bmp);
    }
    m.FPDFImageObj_SetMatrix(obj, ...mat);
    return obj;
  }

  /** Старый слой распознавания: невидимый текст поверх скана. С рамками — только те его куски, что лежат в них хотя бы на 40%. */
  removeInvisibleText(index: number, boxes?: Box[]): number {
    const { m } = this;
    const inside = (b: Box) => boxes!.reduce((s, r) => s + Math.max(0, Math.min(b.x + b.w, r.x + r.w) - Math.max(b.x, r.x)) * Math.max(0, Math.min(b.y + b.h, r.y + r.h) - Math.max(b.y, r.y)), 0) >= b.w * b.h * 0.4;
    return this.withPage(index, (page, g) => {
      let n = 0;
      for (let i = m.FPDFPage_CountObjects(page) - 1; i >= 0; i--) {
        const obj = m.FPDFPage_GetObject(page, i);
        if (m.FPDFPageObj_GetType(obj) !== 1 || m.FPDFTextObj_GetTextRenderMode(obj) !== 3 || (boxes && !inside(this.objBox(obj, g)))) continue;
        if (m.FPDFPage_RemoveObject(page, obj)) {
          m.FPDFPageObj_Destroy(obj);
          n++;
        }
      }
      if (n) m.FPDFPage_GenerateContent(page);
      return n;
    });
  }

  private eraseRects(page: number, g: Geom, boxes: Box[], black: boolean): void {
    if (!boxes.length) return;
    // Все рамки одним вызовом: каждый вызов перебирает страницу целиком
    const p = this.mem.malloc(boxes.length * 32);
    boxes.forEach((box, i) => {
      const u = this.boxUser(g, box);
      this.heap.HEAPF32.set([u.l, u.t, u.r, u.t, u.l, u.b, u.r, u.b], (p >> 2) + i * 8);
    });
    this.m.EPDFText_RedactInQuads(page, p, boxes.length, true, black);
    this.mem.free(p);
  }

  /** Где стоит объект. outer — матрица формы, в которой он лежит */
  private objBox(obj: number, g: Geom, outer = IDENTITY): Box {
    const p = this.mem.malloc(16);
    this.m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12);
    const [l, b, r, t] = this.heap.HEAPF32.slice(p >> 2, (p >> 2) + 4);
    this.mem.free(p);
    const corners = [[l, b], [r, b], [l, t], [r, t]].map(([x, y]) => apply(outer, x, y));
    const [xs, ys] = [0, 1].map((i) => corners.map((c) => c[i]));
    return this.boxVisual(g, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
  }

  /** Может ли сквозь эту фигуру быть виден снимок. Цветной узор движок выдаёт за заливку, всегда одну и ту же серую. */
  private isVeil(obj: number, type: number, veils: Set<Veil>): boolean {
    const { m, mem } = this;
    if (type === 1) return false;
    if (veils.has('mask') && m.FPDFPageObj_HasTransparency(obj)) return true;
    if (type === 5) return this.insideOf(obj).some((x) => this.isVeil(x, m.FPDFPageObj_GetType(x), veils));
    if (type !== 2) return false;
    const p = mem.malloc(16);
    const read = (n: number) => Array.from(this.heap.HEAPU32.subarray(p >> 2, (p >> 2) + n));
    const filled = !!m.FPDFPath_GetDrawMode(obj, p, p + 4) && read(1)[0] !== 0;
    const gray = !!m.FPDFPageObj_GetFillColor(obj, p, p + 4, p + 8, p + 12) && read(3).every((v) => v === 191);
    mem.free(p);
    return filled && (veils.has('tint') || (gray && veils.has('pattern')));
  }

  /** Прямоугольники и прямые ничего не выдают, а вот кривые могут оказаться буквами или подписью */
  private isComplex(obj: number, type: number): boolean {
    const { m } = this;
    if (type === 4) return false;
    if (type === 2) return m.FPDFPath_CountSegments(obj) > 6;
    const n = m.FPDFFormObj_CountObjects(obj);
    for (let i = 0; i < n; i++) {
      const child = m.FPDFFormObj_GetObject(obj, i);
      const t = m.FPDFPageObj_GetType(child);
      if ((t === 2 || t === 5) && this.isComplex(child, t)) return true;
    }
    return false;
  }

  /** Убрать все объекты заданных типов: 1 — текст, 2 — линии, 3 — картинки, 4 — заливки. Вложенные формы тоже чистим. */
  removeObjects(index: number, types: number[], filter?: (box: Box) => boolean): number {
    return this.withPage(index, (page, g) => {
      const removed = this.dropObjects(page, g, types, filter);
      if (removed) this.m.FPDFPage_GenerateContent(page);
      return removed;
    });
  }

  private dropObjects(page: number, g: Geom, types: number[], filter?: (box: Box) => boolean): number {
    const { m } = this;
    let removed = 0;
    const drop = (obj: number) => types.includes(m.FPDFPageObj_GetType(obj)) && (!filter || filter(this.objBox(obj, g)));
    const inside = (form: number) => {
      for (let i = m.FPDFFormObj_CountObjects(form) - 1; i >= 0; i--) {
        const obj = m.FPDFFormObj_GetObject(form, i);
        if (m.FPDFPageObj_GetType(obj) === 5) inside(obj);
        else if (types.includes(m.FPDFPageObj_GetType(obj)) && !filter && m.FPDFFormObj_RemoveObject(form, obj)) {
          m.FPDFPageObj_Destroy(obj);
          removed++;
        }
      }
    };
    for (let i = m.FPDFPage_CountObjects(page) - 1; i >= 0; i--) {
      const obj = m.FPDFPage_GetObject(page, i);
      if (m.FPDFPageObj_GetType(obj) === 5 && !types.includes(5)) inside(obj);
      else if (drop(obj) && m.FPDFPage_RemoveObject(page, obj)) {
        m.FPDFPageObj_Destroy(obj);
        removed++;
      }
    }
    return removed;
  }

  /** Тонкие линии и рамки, начерченные прямо на листе */
  paths(index: number): Box[] {
    const { m } = this;
    return this.withPage(index, (page, g) => {
      const out: Box[] = [];
      for (let i = 0, n = m.FPDFPage_CountObjects(page); i < n; i++) {
        const obj = m.FPDFPage_GetObject(page, i);
        if (m.FPDFPageObj_GetType(obj) === 2) out.push(this.objBox(obj, g));
      }
      return out;
    });
  }

  /**
   * Начерченные линии как есть: подряд x0, y0, x1, y1 каждого отрезка в видимых координатах листа. От кривых только концы.
   * На большом чертеже их сотни тысяч, поэтому список плоский и с пределом.
   */
  strokes(index: number, limit = 200_000): Float32Array {
    const { m, mem } = this;
    return this.withPage(index, (page, g) => {
      const p = mem.malloc(24);
      let out = new Float32Array(4096);
      let n = 0;
      const put = (a: [number, number], b: [number, number]) => {
        if (n === out.length) {
          const more = new Float32Array(n * 2);
          more.set(out);
          out = more;
        }
        out.set([a[0], a[1], b[0], b[1]], n);
        n += 4;
      };
      const visit = (obj: number, outer: Mat, depth: number): void => {
        const type = m.FPDFPageObj_GetType(obj);
        if (n >= limit * 4 || (type !== 2 && type !== 5)) return;
        const mat = m.FPDFPageObj_GetMatrix(obj, p) ? mul([...this.heap.HEAPF32.subarray(p >> 2, (p >> 2) + 6)] as Mat, outer) : outer;
        if (type === 5) {
          if (depth < 8) for (let i = 0, k = m.FPDFFormObj_CountObjects(obj); i < k; i++) visit(m.FPDFFormObj_GetObject(obj, i), mat, depth + 1);
          return;
        }
        // Без обводки и заливки контур только обрезает: на листе его нет
        if (!m.FPDFPath_GetDrawMode(obj, p, p + 4) || (!this.heap.HEAP32[p >> 2] && !this.heap.HEAP32[(p + 4) >> 2])) return;
        let start: [number, number] = [0, 0];
        let last = start;
        let bend = 0;
        for (let i = 0, k = m.FPDFPath_CountSegments(obj); i < k && n < limit * 4; i++) {
          const seg = m.FPDFPath_GetPathSegment(obj, i);
          if (!m.FPDFPathSegment_GetPoint(seg, p, p + 4)) continue;
          const [x, y] = [this.heap.HEAPF32[p >> 2], this.heap.HEAPF32[(p + 4) >> 2]];
          const at = this.toVisual(g, ...apply(mat, x, y));
          const how = m.FPDFPathSegment_GetType(seg);
          if (how === 2) start = at;
          else if (how === 0) put(last, at);
          else if (++bend % 3) continue;
          else {
            put(last, last);
            put(at, at);
          }
          last = at;
          if (m.FPDFPathSegment_GetClose(seg)) {
            if (Math.hypot(at[0] - start[0], at[1] - start[1]) > 1e-3) put(at, start);
            last = start;
          }
        }
      };
      for (let i = 0, k = m.FPDFPage_CountObjects(page); i < k; i++) visit(m.FPDFPage_GetObject(page, i), IDENTITY, 0);
      mem.free(p);
      return out.slice(0, n);
    });
  }

  /** Текст на странице есть, но его не видно: так лежит слой распознавания поверх скана */
  hiddenText(index: number): boolean {
    const { m } = this;
    return this.withPage(index, (page) => {
      let seen = 0;
      let hidden = 0;
      const look = (obj: number, depth: number) => {
        const type = m.FPDFPageObj_GetType(obj);
        if (type === 1) {
          if (m.FPDFTextObj_GetTextRenderMode(obj) === 3) hidden++;
          else seen++;
        } else if (type === 5 && depth < 8) for (let i = 0, n = m.FPDFFormObj_CountObjects(obj); i < n; i++) look(m.FPDFFormObj_GetObject(obj, i), depth + 1);
      };
      for (let i = 0, n = m.FPDFPage_CountObjects(page); i < n; i++) look(m.FPDFPage_GetObject(page, i), 0);
      return hidden > seen;
    });
  }

  /** Все картинки страницы, включая спрятанные внутри форм: вместе с матрицей, которая ставит их на место */
  private imageObjects(page: number): { obj: number; mat: Mat; parent: number }[] {
    const { m } = this;
    const out: { obj: number; mat: Mat; parent: number }[] = [];
    const visit = (obj: number, mat: Mat, depth: number, parent: number) => {
      const type = m.FPDFPageObj_GetType(obj);
      if (type === 3) out.push({ obj, mat, parent });
      else if (type === 5 && depth < 8) {
        const inner = mul(this.matrix(obj), mat);
        const n = m.FPDFFormObj_CountObjects(obj);
        for (let i = 0; i < n; i++) visit(m.FPDFFormObj_GetObject(obj, i), inner, depth + 1, obj);
      }
    };
    const count = m.FPDFPage_CountObjects(page);
    for (let i = 0; i < count; i++) visit(m.FPDFPage_GetObject(page, i), IDENTITY, 0, 0);
    return out;
  }

  /** Картинки, которые лежат на странице */
  images(index: number): ImageRef[] {
    const { m, mem } = this;
    return this.withPage(index, (page, g) => {
      const p = mem.malloc(96);
      const out = this.imageObjects(page).map(({ obj, mat }, i): ImageRef => {
        m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12);
        const f = this.heap.HEAPF32.slice(p >> 2, (p >> 2) + 4);
        const corners = [[f[0], f[1]], [f[2], f[1]], [f[0], f[3]], [f[2], f[3]]].map(([x, y]) => apply(mat, x, y));
        const xs = corners.map((c) => c[0]);
        const ys = corners.map((c) => c[1]);
        m.FPDFImageObj_GetImagePixelSize(obj, p + 16, p + 20);
        const width = this.heap.HEAPU32[(p + 16) >> 2];
        const height = this.heap.HEAPU32[(p + 20) >> 2];
        let filter = '';
        if (m.FPDFImageObj_GetImageFilterCount(obj) > 0) {
          m.FPDFImageObj_GetImageFilter(obj, 0, p + 32, 60);
          filter = this.heap.UTF8ToString(p + 32);
        }
        // Картинка — это единичный квадрат под матрицей: отсюда её размер, угол и зеркальность на листе
        const [a, b, c, d, e, f0] = m.FPDFPageObj_GetMatrix(obj, p + 64) ? mul([...this.heap.HEAPF32.subarray((p + 64) >> 2, ((p + 64) >> 2) + 6)] as Mat, mat) : [1, 0, 0, 1, 0, 0];
        const pt = (x: number, y: number) => this.toVisual(g, a * x + c * y + e, b * x + d * y + f0);
        const [ox, oy] = pt(0, 0);
        const [ux, uy] = pt(1, 0);
        const [vx, vy] = pt(0, 1);
        const [cx, cy] = pt(0.5, 0.5);
        const w = Math.hypot(ux - ox, uy - oy);
        const h = Math.hypot(vx - ox, vy - oy);
        const flip = (ux - ox) * (vy - oy) - (uy - oy) * (vx - ox) > 0;
        const place = { x: cx - w / 2, y: cy - h / 2, w, h, angle: Math.round((Math.atan2(uy - oy, ux - ox) * 180) / Math.PI * 100) / 100, flipY: flip };
        return { index: i, box: this.boxVisual(g, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), width, height, filter, place };
      });
      mem.free(p);
      return out;
    });
  }

  /** Достать картинку: JPEG отдаём байт в байт, остальное — пикселями. masked — вместе с маской прозрачности. */
  extractImage(index: number, imageIndex: number, masked = false): { jpeg?: Uint8Array; raster?: Raster } | null {
    const { m, mem } = this;
    return this.withPage(index, (page) => {
      const obj = this.imageObjects(page)[imageIndex]?.obj;
      if (!obj) return null;
      if (!masked && this.filters(obj).join() === 'DCTDecode') return { jpeg: this.dataOf(obj) };
      // Растягиваем картинку до её настоящего размера: тогда движок отдаст все точки вместе с прозрачностью
      const size = mem.malloc(8);
      m.FPDFImageObj_GetImagePixelSize(obj, size, size + 4);
      const [w, h] = [this.heap.HEAPU32[size >> 2], this.heap.HEAPU32[(size >> 2) + 1]];
      mem.free(size);
      m.FPDFImageObj_SetMatrix(obj, w, 0, 0, h, 0, 0);
      const bmp = m.FPDFImageObj_GetRenderedBitmap(this.doc, page, obj) || m.FPDFImageObj_GetBitmap(obj);
      if (!bmp) return null;
      const raster = this.bitmap(bmp);
      m.FPDFBitmap_Destroy(bmp);
      return raster ? { raster } : null;
    });
  }

  private bitmap(bmp: number): Raster | null {
    const { m } = this;
    const width = m.FPDFBitmap_GetWidth(bmp);
    const height = m.FPDFBitmap_GetHeight(bmp);
    const stride = m.FPDFBitmap_GetStride(bmp);
    const format = m.FPDFBitmap_GetFormat(bmp); // 1 Gray, 2 BGR, 3 BGRx, 4 BGRA
    const ptr = m.FPDFBitmap_GetBuffer(bmp);
    if (!ptr || !width || !height) return null;
    const src = this.heap.HEAPU8;
    const data = new Uint8ClampedArray(width * height * 4);
    const bpp = format === 1 ? 1 : format === 2 ? 3 : 4;
    for (let y = 0; y < height; y++) {
      let s = ptr + y * stride;
      let d = y * width * 4;
      for (let x = 0; x < width; x++, s += bpp, d += 4) {
        if (bpp === 1) {
          data[d] = data[d + 1] = data[d + 2] = src[s];
          data[d + 3] = 255;
        } else {
          data[d] = src[s + 2];
          data[d + 1] = src[s + 1];
          data[d + 2] = src[s];
          data[d + 3] = format >= 4 ? src[s + 3] : 255;
        }
      }
    }
    return { width, height, data };
  }

  /** Впечатать комментарии и поля форм в страницу. true — если было что сводить. */
  flatten(index: number): boolean {
    const { m } = this;
    return this.withPage(index, (page) => {
      const form = this.formEnv();
      if (form) m.FORM_OnAfterLoadPage(page, form);
      const r = m.FPDFPage_Flatten(page, 0);
      if (form) m.FORM_OnBeforeClosePage(page, form);
      return r === 1;
    });
  }

  /** Файл шрифта, которым движок на деле рисует первую надпись листа: свой у документа или замена */
  fontFile(index: number): Uint8Array {
    const { m, mem } = this;
    return this.withPage(index, (page) => {
      for (let i = 0; i < m.FPDFPage_CountObjects(page); i++) {
        const font = m.FPDFTextObj_GetFont(m.FPDFPage_GetObject(page, i));
        if (!font) continue;
        const size = mem.malloc(8);
        m.FPDFFont_GetFontData(font, 0, 0, size);
        const n = this.heap.HEAPU32[size >> 2];
        const buf = mem.malloc(n || 1);
        const ok = n > 0 && m.FPDFFont_GetFontData(font, buf, n, size);
        const out = ok ? this.heap.HEAPU8.slice(buf, buf + n) : new Uint8Array();
        mem.free(buf);
        mem.free(size);
        return out;
      }
      return new Uint8Array();
    });
  }

  annotCount(index: number): number {
    return this.withPage(index, (page) => this.m.FPDFPage_GetAnnotCount(page));
  }

  save(): Uint8Array {
    const { m, mem } = this;
    const w = m.PDFiumExt_OpenFileWriter();
    m.PDFiumExt_SaveAsCopy(this.doc, w);
    const size = m.PDFiumExt_GetFileWriterSize(w);
    const buf = mem.malloc(size);
    m.PDFiumExt_GetFileWriterData(w, buf, size);
    const out = this.heap.HEAPU8.slice(buf, buf + size);
    mem.free(buf);
    m.PDFiumExt_CloseFileWriter(w);
    return out;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.forms) {
      this.m.PDFiumExt_ExitFormFillEnvironment(this.forms);
      this.m.PDFiumExt_CloseFormFillInfo(this.formInfo);
    }
    this.m.FPDF_CloseDocument(this.doc);
    this.mem.free(this.ptr);
  }
}

/** Поля вокруг слов, по которым видно, какая вокруг бумага, в пунктах */
const MARGIN = 24;
/** На сколько точек край рисунка не доходит до границы между точками. Этого не видно, а округление движка становится верным. */
const EDGE = 0.02;
/** Плотнее 600 точек на дюйм бумагу не собираем: разницы не видно, а места картинка займёт вчетверо больше */
const MAX_DENSITY = 600 / 72;
/** Настолько далеко от листа ничего своего у страницы нет */
const FAR = 1e6;
/** Сколько страниц с правками снимков помним для экрана */
const COVERS = 4;

/** Лист, как его видно */
const sheetOf = (g: Geom): Box => ({ x: 0, y: 0, w: g.rot % 2 ? g.h : g.w, h: g.rot % 2 ? g.w : g.h });
const frame = (list: Box[]): Box => {
  const [x, y] = [Math.min(...list.map((b) => b.x)), Math.min(...list.map((b) => b.y))];
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
};
/** Та же решётка, но точек вдвое, втрое, вчетверо меньше */
const coarse = (l: Lattice, n: number): Lattice => ({ ...l, sx: l.sx / n, sy: l.sy / n, ...(l.cols && { cols: l.cols / n, rows: l.rows! / n }) });
/** А здесь их больше */
const fine = ({ sx, sy, x, y, cols, rows }: Lattice, n: number): Lattice => ({ x, y, sx: sx * n, sy: sy * n, ...(cols && { cols: cols * n, rows: rows! * n }) });
/** Рамка с полями, но не дальше края листа */
const crop = (b: Box, edge: Box, by: number): Box => {
  const [x, y] = [Math.max(edge.x, b.x - by), Math.max(edge.y, b.y - by)];
  return { x, y, w: Math.max(0, Math.min(edge.x + edge.w, b.x + b.w + by) - x), h: Math.max(0, Math.min(edge.y + edge.h, b.y + b.h + by) - y) };
};
const cutOut = (r: Raster, x: number, y: number, w: number, h: number): Raster => {
  const [width, height] = [Math.min(w, r.width - x), Math.min(h, r.height - y)];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let v = 0; v < height; v++) data.set(r.data.subarray(((y + v) * r.width + x) * 4, ((y + v) * r.width + x + width) * 4), v * width * 4);
  return { width, height, data };
};

/** Соседние слова закрывает один общий кусок листа, далёкие — каждое свой: пустое место между ними в файл не попадёт */
function gathered(list: { own: Patch; box: Box }[]): { own: Patch[]; box: Box }[] {
  const area = (b: Box) => b.w * b.h;
  let out: { own: Patch[]; box: Box; sum: number }[] = [];
  for (const p of [...list].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
    let now = { own: [p.own], box: p.box, sum: area(p.box) };
    // Слово, которое переезжает, ложится на место соседа: такие правки делаем одним куском
    for (;;) {
      const near = out.find((o) => overlaps(o.box, now.box) || area(frame([o.box, now.box])) < (o.sum + now.sum) * 1.5);
      if (!near) break;
      out = out.filter((o) => o !== near);
      now = { own: [...near.own, ...now.own], box: frame([near.box, now.box]), sum: near.sum + now.sum };
    }
    out.push(now);
  }
  return out;
}

/** Зерно без потерь почти не сжимается, поэтому большой кусок листа храним в JPEG */
async function packed(r: Raster): Promise<Uint8Array | undefined> {
  if (r.width * r.height < 12_000) return;
  const jpeg = await env().encodeImage(r, 'image/jpeg', 0.92);
  return jpeg.length < zlibSync(Uint8Array.from(r.data).filter((_, i) => i % 4 < 3), { level: 6 }).length * 0.6 ? jpeg : undefined;
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const contains = (out: Box, inn: Box) => inn.x >= out.x - 1 && inn.y >= out.y - 1 && inn.x + inn.w <= out.x + out.w + 1 && inn.y + inn.h <= out.y + out.h + 1;
const same = (a: Box, b: Box) => Math.abs(a.x - b.x) < 1.5 && Math.abs(a.y - b.y) < 1.5 && Math.abs(a.w - b.w) < 3 && Math.abs(a.h - b.h) < 3;

const blank = ({ data }: Raster) => data.every((v, i) => i % 4 < 3 || !v);

/**
 * Можно ли что-то прочесть в рисунке с прозрачным фоном. Края фигур и тени меняют яркость плавно или один раз за строку,
 * а буквы и снимки — туда и обратно. Белое видно только на чёрном, а чёрное на белом.
 */
function telling({ width, height, data }: Raster): boolean {
  const shade = (i: number, c: number, back: number) => back + ((data[i * 4 + c] - back) * data[i * 4 + 3]) / 255;
  return [0, 255].some((back) => [0, 1, 2].some((c) => {
    /** Сколько раз на этом пути яркость повернула обратно. Разницу в три ступени глаз не видит. */
    const turns = (from: number, step: number, n: number) => {
      let [count, way] = [0, 0];
      let [low, high] = [Infinity, -Infinity];
      for (let k = 0; k < n; k++) {
        const v = shade(from + k * step, c, back);
        low = Math.min(low, v);
        high = Math.max(high, v);
        const now = way <= 0 && v > low + 3 ? 1 : way >= 0 && v < high - 3 ? -1 : 0;
        if (!now) continue;
        if (way) count++;
        way = now;
        low = high = v;
      }
      return count;
    };
    let [rows, columns] = [0, 0];
    for (let y = 0; y < height && rows < 2; y++) rows = Math.max(rows, turns(y * width, 1, width));
    for (let x = 0; x < width && columns < 2; x++) columns = Math.max(columns, turns(x, width, height));
    return rows > 1 || columns > 1 || (rows > 0 && columns > 0);
  }));
}

/** Открыть, поработать, закрыть */
export async function withPdfium<T>(file: PdfFile, fn: (doc: PdfiumDoc) => T | Promise<T>): Promise<T> {
  const doc = await openPdfium(file);
  try {
    return await fn(doc);
  } finally {
    doc.close();
  }
}
