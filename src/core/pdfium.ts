import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { t } from '@/i18n';
import { env, PasswordError, UserError, type PdfFile, type Raster } from './env';
import { fontBytes } from './fonts';
import { apply, IDENTITY, mul, type Mat } from './matrix';
import { once } from './once';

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

/** Слово, нарисованное на снимке. Буквы закрывает полоска цвета бумаги, а из слоя распознавания слово уходит. Сам снимок не меняется. */
export interface Patch extends Box {
  /** Где слово лежит в невидимом слое */
  word: Box;
  color: string;
}

/** Что убрать со страницы: надписи под рамками, слова снимка, картинки по номерам и пометки по их местам в списке страницы */
export interface Erase {
  text?: Box[];
  scan?: Patch[];
  images?: number[];
  notes?: number[];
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

  /** Нарисовать страницу. scale 1 = 72 точки на дюйм. */
  render(index: number, scale: number, opts: { annots?: boolean; transparent?: boolean; print?: boolean; region?: Box; erase?: Erase; without?: number[]; hide?: string[] } = {}): Raster {
    const { annots = true, transparent = false, print = false, region } = opts;
    const { m, mem } = this;
    return this.withPage(index, (page, g) => {
      if (opts.erase) this.eraseOn(page, g, opts.erase);
      if (opts.without) this.dropObjects(page, g, opts.without);
      const vw = g.rot % 2 ? g.h : g.w;
      const vh = g.rot % 2 ? g.w : g.h;
      const area = region ?? { x: 0, y: 0, w: vw, h: vh };
      let s = scale;
      if (area.w * s * area.h * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (area.w * area.h));
      const W = Math.max(1, Math.round(area.w * s));
      const H = Math.max(1, Math.round(area.h * s));
      const buf = mem.malloc(W * H * 4);
      if (!buf) throw new UserError(t('Не хватило памяти, чтобы нарисовать страницу. Уменьшите разрешение.'), 'memory');
      this.heap.HEAPU8.fill(transparent ? 0 : 255, buf, buf + W * H * 4);
      const bmp = m.FPDFBitmap_CreateEx(W, H, 4, buf, W * 4);
      const x = -Math.round(area.x * s);
      const y = -Math.round(area.y * s);
      const fw = Math.round(vw * s);
      const fh = Math.round(vh * s);
      const flags = (annots ? RENDER_ANNOTS : 0) | RENDER_REVERSE_BYTES | (print ? RENDER_PRINTING : 0);
      const show = annots && opts.erase?.notes?.length ? this.hideNotes(page, opts.erase.notes) : undefined;
      m.FPDF_RenderPageBitmap(bmp, page, x, y, fw, fh, 0, flags);
      show?.();
      if (annots) {
        const form = this.formEnv();
        if (form) {
          m.FORM_OnAfterLoadPage(page, form);
          const back = opts.hide?.length ? this.hideFields(page, form, new Set(opts.hide)) : undefined;
          m.FPDF_FFLDraw(form, bmp, page, x, y, fw, fh, 0, flags);
          back?.();
          m.FORM_OnBeforeClosePage(page, form);
        }
      }
      m.FPDFBitmap_Destroy(bmp);
      const data = new Uint8ClampedArray(this.heap.HEAPU8.slice(buf, buf + W * H * 4).buffer);
      mem.free(buf);
      return { width: W, height: H, data };
    });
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
    const { m, mem } = this;
    return this.withPage(index, (page, g) => {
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
        out.push({ c, ...box, bx, by, ...st, gen, ...(adv ? { adv } : {}) });
      }
      mem.free(p);
      m.FPDFText_ClosePage(tp);
      return out;
    });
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
      m.FPDFText_ClosePage(tp);
      return found;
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
  findRegex(index: number, re: RegExp): { text: string; boxes: Box[] }[] {
    const { m, mem } = this;
    return this.withPage(index, (page, g) => {
      const tp = m.FPDFText_LoadPage(page);
      const s = this.chars(tp);
      const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
      const out: { text: string; boxes: Box[] }[] = [];
      for (const hit of s.matchAll(new RegExp(re.source, flags))) {
        if (!hit[0].length) continue;
        out.push({ text: hit[0].replace(/\s+/g, ' ').trim(), boxes: this.rangeBoxes(tp, g, hit.index, hit[0].length) });
      }
      void mem;
      m.FPDFText_ClosePage(tp);
      return out;
    });
  }

  /**
   * Удалить содержимое под прямоугольниками. Текст и пиксели картинок исчезают из файла.
   * Векторную графику целиком под меткой тоже убираем. Если сложная фигура попала под метку
   * лишь частично, вырезать кусок нельзя — возвращаем true: страницу надо превратить в картинку.
   */
  redact(index: number, boxes: Box[], opts: { black?: boolean } = {}): boolean {
    const { m } = this;
    return this.withPage(index, (page, g) => {
      this.eraseRects(page, g, boxes, !!opts.black);
      let leftovers = false;
      for (let i = m.FPDFPage_CountObjects(page) - 1; i >= 0; i--) {
        const obj = m.FPDFPage_GetObject(page, i);
        const type = m.FPDFPageObj_GetType(obj);
        if (type !== 2 && type !== 4 && type !== 5) continue;
        const b = this.objBox(obj, g);
        const hit = boxes.filter((r) => overlaps(b, r));
        if (!hit.length) continue;
        if (hit.some((r) => contains(r, b))) {
          // Чёрную плашку, которую только что поставили, не трогаем
          if (opts.black && type === 2 && hit.some((r) => same(r, b))) continue;
          if (m.FPDFPage_RemoveObject(page, obj)) m.FPDFPageObj_Destroy(obj);
        } else if (this.isComplex(obj, type)) leftovers = true;
      }
      m.FPDFPage_GenerateContent(page);
      return leftovers;
    });
  }

  /** Удалить только текст. Картинки под ним остаются целыми: это нужно для правки надписей. */
  removeText(index: number, boxes: Box[]): void {
    this.erase(index, { text: boxes });
  }

  /** Стереть подхваченные надписи и картинки насовсем */
  erase(index: number, e: Erase): void {
    this.withPage(index, (page, g) => {
      this.eraseOn(page, g, e);
      this.m.FPDFPage_GenerateContent(page);
    });
  }

  /** Меняет страницу только в памяти. Пока содержимое не записано, файл остаётся прежним: так работает превью. */
  private eraseOn(page: number, g: Geom, e: Erase): void {
    if (e.images?.length) {
      const all = this.imageObjects(page);
      for (const i of new Set(e.images)) {
        const it = all[i];
        if (it && (it.parent ? this.m.FPDFFormObj_RemoveObject(it.parent, it.obj) : this.m.FPDFPage_RemoveObject(page, it.obj))) this.m.FPDFPageObj_Destroy(it.obj);
      }
    }
    // Картинку на время снимаем со страницы, чтобы стирание её не задело
    if (e.text?.length) this.aside(page, (obj) => this.m.FPDFPageObj_GetType(obj) === 3 && e.text!.some((r) => overlaps(this.objBox(obj, g), r)), () => this.eraseRects(page, g, e.text!, false));
    if (e.scan?.length) this.cover(page, g, e.scan);
  }

  private objects(page: number): number[] {
    return Array.from({ length: this.m.FPDFPage_CountObjects(page) }, (_, i) => this.m.FPDFPage_GetObject(page, i));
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

  /** Закрыть слова снимка бумагой. Она ложится сразу на рисунок, поэтому надписи, которые уже стоят поверх него, остаются видны. */
  private cover(page: number, g: Geom, patches: Patch[]): void {
    const { m } = this;
    // Слово уходит и из невидимого слоя. На листе в это время лежит только он: стирание не тронет ни снимка, ни видимых надписей
    this.aside(page, (obj) => !this.holds(obj, (x, type) => type === 1 && m.FPDFTextObj_GetTextRenderMode(x) === 3), () => this.eraseRects(page, g, patches.map((p) => p.word), false));
    const drawn = this.objects(page).flatMap((obj, i) => (this.holds(obj, (_, type) => type !== 1) ? [{ box: this.objBox(obj, g), at: i + 1 }] : []));
    const put = patches.map((p) => ({ p, at: drawn.findLast((o) => overlaps(o.box, p))?.at ?? 0 })).sort((a, b) => b.at - a.at);
    for (const { p, at } of put) {
      const u = this.boxUser(g, p);
      const rect = m.FPDFPageObj_CreateNewRect(u.l, u.b, u.r - u.l, u.t - u.b);
      m.FPDFPath_SetDrawMode(rect, 1, false);
      m.FPDFPageObj_SetFillColor(rect, ...([1, 3, 5].map((k) => parseInt(p.color.slice(k, k + 2), 16)) as [number, number, number]), 255);
      m.FPDFPage_InsertObjectAtIndex(page, rect, at);
    }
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

  private objBox(obj: number, g: Geom): Box {
    const p = this.mem.malloc(16);
    this.m.FPDFPageObj_GetBounds(obj, p, p + 4, p + 8, p + 12);
    const f = this.heap.HEAPF32.slice(p >> 2, (p >> 2) + 4);
    this.mem.free(p);
    return this.boxVisual(g, f[0], f[1], f[2], f[3]);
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
    const { m, mem } = this;
    const out: { obj: number; mat: Mat; parent: number }[] = [];
    const p = mem.malloc(24);
    const matrix = (obj: number): Mat => (m.FPDFPageObj_GetMatrix(obj, p) ? ([...this.heap.HEAPF32.subarray(p >> 2, (p >> 2) + 6)] as Mat) : IDENTITY);
    const visit = (obj: number, mat: Mat, depth: number, parent: number) => {
      const type = m.FPDFPageObj_GetType(obj);
      if (type === 3) out.push({ obj, mat, parent });
      else if (type === 5 && depth < 8) {
        const inner = mul(matrix(obj), mat);
        const n = m.FPDFFormObj_CountObjects(obj);
        for (let i = 0; i < n; i++) visit(m.FPDFFormObj_GetObject(obj, i), inner, depth + 1, obj);
      }
    };
    const count = m.FPDFPage_CountObjects(page);
    for (let i = 0; i < count; i++) visit(m.FPDFPage_GetObject(page, i), IDENTITY, 0, 0);
    mem.free(p);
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
      const p = mem.malloc(64);
      const filters = m.FPDFImageObj_GetImageFilterCount(obj);
      let first = '';
      if (filters === 1) {
        m.FPDFImageObj_GetImageFilter(obj, 0, p, 60);
        first = this.heap.UTF8ToString(p);
      }
      mem.free(p);
      if (first === 'DCTDecode' && !masked) {
        const size = m.FPDFImageObj_GetImageDataRaw(obj, 0, 0);
        const buf = mem.malloc(size);
        m.FPDFImageObj_GetImageDataRaw(obj, buf, size);
        const jpeg = this.heap.HEAPU8.slice(buf, buf + size);
        mem.free(buf);
        return { jpeg };
      }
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

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const contains = (out: Box, inn: Box) => inn.x >= out.x - 1 && inn.y >= out.y - 1 && inn.x + inn.w <= out.x + out.w + 1 && inn.y + inn.h <= out.y + out.h + 1;
const same = (a: Box, b: Box) => Math.abs(a.x - b.x) < 1.5 && Math.abs(a.y - b.y) < 1.5 && Math.abs(a.w - b.w) < 3 && Math.abs(a.h - b.h) < 3;

/** Открыть, поработать, закрыть */
export async function withPdfium<T>(file: PdfFile, fn: (doc: PdfiumDoc) => T | Promise<T>): Promise<T> {
  const doc = await openPdfium(file);
  try {
    return await fn(doc);
  } finally {
    doc.close();
  }
}
