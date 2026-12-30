import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, type PDFDocument, type PDFFont, type PDFForm, type PDFImage, type PDFPage, type PDFRef, type PDFStream } from '@cantoo/pdf-lib';
import { lang, t } from '@/i18n';
import { dateStyle, type DateStyle } from '../lexicon';
import { env, UserError, type OpCtx, type PdfFile, type Raster } from '../env';
import { embedImage, FontBook, geometry, loadPdf, newPdf, num, pagesToForms, placeForm, savePdf, seen, textWidth, unknown, visualRect, visualToUser, widgetLook, type Blend, type PageForm } from '../doc';
import { baseline, fontBytes, layLines, startsPara, stretchGap } from '../fonts';
import { Painter } from '../painter';
import { sniffImage } from '../light';
import type { Word } from '../layout';
import { art, PAPER, said, TINT, type Measure } from '../measure';
import { measureDict } from '../measure-pdf';
import { dropNotes, type Reply } from '../notes';
import { withPdfium, type Box, type Erase } from '../pdfium';
import { cropRaster, removeBackground, trimAlpha } from '../pixels';
import { rework } from '../rework';
import { absolute, DASHES, inkPath, isMeasure, shapePaths } from '../shapes';
import { linkTo, redact } from './decorate';
import { flattened, openFlat, plain } from './organize';

/* ------------------------------------------------------------------ */
/* Объекты, которые человек кладёт поверх страниц                       */
/* Координаты видимые: пункты, ноль слева сверху, y вниз                */
/* ------------------------------------------------------------------ */

interface Base {
  id: string;
  /** Страница с нуля */
  page: number;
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
  locked?: boolean;
  hidden?: boolean;
  /** Кто и когда оставил пометку. Не сказано — человек за этой программой и сейчас. */
  author?: string;
  date?: number;
  /** Ответы на пометку: в файле они остаются разговором под ней */
  replies?: Reply[];
}

export interface TextObj extends Base {
  kind: 'text';
  text: string;
  /** Готовые строки с экрана. Нет — разобьём сами. */
  lines?: string[];
  /** Семейство из списка или custom:<ключ файла шрифта> */
  font: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  size: number;
  color: string;
  align: 'left' | 'center' | 'right' | 'justify';
  leading: number;
  fill?: string;
  pad?: number;
  /** Красная строка */
  indent?: number;
  /** Рамка сама растёт за текстом, пока её не потянули */
  auto?: boolean;
  scan?: Taken;
}

/** Откуда на скане взяли надпись: слова снимка и какой она тогда была. Пока в ней поменяли только буквы, новые вписываются в сам снимок. */
export interface Taken {
  page: number;
  words: Word[];
  was: Omit<TextObj, 'id' | 'page' | 'kind' | 'lines' | 'scan'>;
}

export interface ImageObj extends Base {
  kind: 'image';
  asset: string;
  /** Какая часть картинки видна, доли */
  crop?: Box;
}

/** Страница или вырезка из PDF: остаётся вектором и не теряет резкости */
export interface PdfObj extends Base {
  kind: 'pdf';
  asset: string;
  source: number;
}

export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow' | 'double-arrow' | 'triangle' | 'star' | 'check' | 'cross' | 'poly';

export interface ShapeObj extends Base {
  kind: 'shape';
  shape: ShapeKind;
  stroke?: string;
  fill?: string;
  width: number;
  dash?: 'solid' | 'dash' | 'dot';
  radius?: number;
  /** Для линий и ломаных: точки в долях рамки */
  points?: [number, number][];
  /** Измерение на чертеже: в файле это пометка с масштабом, а не часть страницы */
  measure?: Measure;
  /** Кегль подписи у измерения */
  size?: number;
  text?: string;
}
export type MeasureObj = ShapeObj & { measure: Measure };

export interface InkObj extends Base {
  kind: 'ink';
  color: string;
  width: number;
  /** Штрихи: точки в долях рамки подряд x, y, нажим */
  strokes: number[][];
  marker?: boolean;
  /** Пометка, а не часть страницы: другие программы увидят её как рисунок рецензента и смогут убрать */
  note?: boolean;
  text?: string;
}

export interface MarkObj extends Base {
  kind: 'mark';
  style: 'highlight' | 'underline' | 'strike' | 'squiggly';
  color: string;
  boxes: Box[];
  text?: string;
}

export interface NoteObj extends Base {
  kind: 'note';
  text: string;
  color: string;
}

export interface LinkObj extends Base {
  kind: 'link';
  url?: string;
  /** Страница с нуля */
  target?: number;
}

export interface RedactObj extends Base {
  kind: 'redact';
  black: boolean;
}

export interface FieldObj extends Base {
  kind: 'field';
  type: 'text' | 'multiline' | 'check' | 'radio' | 'select' | 'list' | 'date' | 'number' | 'signature' | 'button';
  name: string;
  /** Варианты списка или значение кружка */
  options?: string[];
  value?: string;
  size?: number;
  color?: string;
  border?: string;
  fill?: string;
  required?: boolean;
  /** Подпись на кнопке */
  label?: string;
  action?: 'print' | 'reset' | 'url';
  url?: string;
  /** По букве в клетке: сколько клеток */
  comb?: number;
  /** Как записывать дату */
  format?: DateStyle;
}

export type Obj = TextObj | ImageObj | PdfObj | ShapeObj | InkObj | MarkObj | NoteObj | LinkObj | RedactObj | FieldObj;

export interface BakeInput {
  objects: Obj[];
  /** Что убрать со страниц: подхваченные надписи и картинки */
  erase: Record<number, Erase>;
  assets: Record<string, Uint8Array>;
  /** Впечатать пометки и поля в страницу, чтобы их нельзя было сдвинуть */
  flatten?: boolean;
  author?: string;
}

const N = (k: string) => PDFName.of(k);

export async function bake(file: PdfFile, o: BakeInput, ctx: OpCtx): Promise<Uint8Array> {
  const src = await plain(file);
  const erase = Object.entries(o.erase).filter(([, e]) => e.text?.length || e.scan?.length || e.images?.length);
  const notes = Object.entries(o.erase).filter(([, e]) => e.notes?.length);
  const objects = o.objects.filter((x) => !x.hidden);
  const areas = objects.filter((x): x is RedactObj => x.kind === 'redact');
  const rest = objects.filter((x) => x.kind !== 'redact');
  let out = src;
  if (erase.length || notes.length || rest.length) {
    const doc = await loadPdf({ name: file.name, bytes: src });
    const pages = doc.getPages();
    for (const [i, e] of notes) if (pages[+i]) dropNotes(pages[+i], e.notes!);
    await rework(doc, erase.map(([i]) => +i).filter((i) => i < pages.length), async (d, at, i) => {
      await d.erase(at, o.erase[i]);
      return true;
    });
    const baker = new Baker(doc, o);
    for (const [n, x] of rest.entries()) {
      if (n % 5 === 0) ctx.progress((n / rest.length) * 0.8, t('Переношу правки на страницы'));
      const page = pages[x.page];
      if (page) await baker.draw(page, x, pages);
    }
    await baker.finish();
    out = await savePdf(doc);
  }
  if (areas.length) {
    const sizes = await withPdfium({ name: file.name, bytes: out }, (d) => d.pages());
    for (const black of [true, false]) {
      const list = areas.filter((a) => a.black === black && sizes[a.page]);
      if (!list.length) continue;
      const [r] = await redact({ name: file.name, bytes: out }, { black, areas: list.map((a) => ({ page: a.page, x: a.x / sizes[a.page].width, y: a.y / sizes[a.page].height, w: a.w / sizes[a.page].width, h: a.h / sizes[a.page].height })) }, ctx);
      out = r.bytes;
    }
  }
  return o.flatten ? (await flattened({ name: file.name, bytes: out })).bytes : out;
}

/** Каких букв надписи в файле не будет: на экране их подставил браузер */
export const lostLetters = (o: Pick<TextObj, 'text' | 'font' | 'bold' | 'italic'>, own?: Uint8Array): Promise<string> => unknown(o.text, o.font, o, own);

class Baker {
  private book: FontBook;
  private images = new Map<string, Promise<PDFImage>>();
  private forms = new Map<string, Promise<PageForm>>();
  private sources = new Map<string, Promise<PDFDocument>>();
  private font: PDFFont | null = null;
  private fields = false;

  constructor(readonly doc: PDFDocument, readonly input: BakeInput) {
    this.book = new FontBook(doc);
  }

  private asset(id: string): Uint8Array {
    const b = this.input.assets[id];
    if (!b) throw new UserError(t('Потерялась картинка или вырезка, которую вы вставили. Удалите её и добавьте снова.'));
    return b;
  }

  async draw(page: PDFPage, o: Obj, pages: PDFPage[]): Promise<void> {
    const put = (form: PageForm, grow = 0) =>
      placeForm(page, form, { x: o.x - grow, y: o.y - grow, w: o.w + grow * 2, h: o.h + grow * 2, angle: o.angle, opacity: o.opacity, blend: o.blend, under: o.under, flipX: o.flipX, flipY: o.flipY });
    switch (o.kind) {
      case 'text': return put(await this.text(o));
      case 'image': return put(await this.image(o));
      case 'pdf': return put(await this.pdf(o));
      case 'shape': return isMeasure(o) ? this.measure(page, o) : this.shape(o, put);
      case 'ink': return this.ink(page, o, put);
      case 'mark': return this.mark(page, o);
      case 'note': return this.note(page, o);
      case 'link': {
        const target = o.url ? o.url : o.target !== undefined ? pages[o.target] : undefined;
        if (target) linkTo(this.doc, page, o, target);
        return;
      }
      case 'field': return this.field(page, o);
      case 'redact': return;
    }
  }

  private async text(o: TextObj): Promise<PageForm> {
    const custom = o.font.startsWith('custom:') ? { name: o.font, bytes: this.asset(o.font) } : undefined;
    const face = await this.book.cover(await this.book.face(o.font, { bold: o.bold, italic: o.italic }, custom), o.text);
    const pad = o.pad ?? 0;
    const lines = o.lines ?? layLines(o.text, o.w - pad * 2, (s) => textWidth(face, s, o.size), o.indent);
    const p = new Painter(this.doc, o.w, o.h);
    if (o.fill) p.rect(0, 0, o.w, o.h, { fill: o.fill });
    lines.forEach((raw, i) => {
      const line = raw.replace(/\n$/, '');
      const left = o.align === 'left' || o.align === 'justify';
      const from = pad + (left && startsPara(lines, i) ? o.indent ?? 0 : 0);
      const inner = o.w - pad - from;
      const natural = textWidth(face, line, o.size);
      const gap = o.align === 'justify' ? stretchGap(raw, inner, natural) : 0;
      const w = gap ? inner : natural;
      const x = o.align === 'right' ? o.w - pad - w : o.align === 'center' ? (o.w - w) / 2 : from;
      const y = pad + baseline(i, o.size, o.leading);
      p.text(face, line, x, y, o.size, { color: o.color, wordSpace: gap });
      const rule = Math.max(0.5, o.size * 0.06);
      if (o.underline && w) p.line(x, y + o.size * 0.12, x + w, y + o.size * 0.12, { stroke: o.color, lineWidth: rule, cap: 'butt' });
      if (o.strike && w) p.line(x, y - o.size * 0.28, x + w, y - o.size * 0.28, { stroke: o.color, lineWidth: rule, cap: 'butt' });
    });
    return p.toForm(o.size); // хвосты букв и длинные слова могут выйти за рамку
  }

  private async image(o: ImageObj): Promise<PageForm> {
    if (!this.images.has(o.asset)) this.images.set(o.asset, embedImage(this.doc, this.asset(o.asset)));
    const img = await this.images.get(o.asset)!;
    const p = new Painter(this.doc, o.w, o.h);
    const c = o.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const [w, h] = [o.w / c.w, o.h / c.h];
    p.image(img, -c.x * w, -c.y * h, w, h);
    return p.toForm();
  }

  private pdf(o: PdfObj): Promise<PageForm> {
    const key = `${o.asset}#${o.source}`;
    if (!this.forms.has(key)) {
      if (!this.sources.has(o.asset)) this.sources.set(o.asset, loadPdf({ name: t('вырезка'), bytes: this.asset(o.asset) }));
      this.forms.set(key, this.sources.get(o.asset)!.then(async (d) => (await pagesToForms(this.doc, [d.getPage(Math.min(o.source, d.getPageCount() - 1))]))[0]));
    }
    return this.forms.get(key)!;
  }

  private shape(o: ShapeObj, put: (f: PageForm, grow?: number) => void): void {
    // Толщина линии выходит за рамку, поэтому рисуем на листе с запасом
    const grow = o.width * 4 + 2;
    const p = new Painter(this.doc, o.w + grow * 2, o.h + grow * 2);
    drawShape(p, o, grow);
    put(p.toForm(), grow);
  }

  /** Измерение: линия или контур, засечки и подпись на плашке. Масштаб записан рядом, и другие программы могут мерить дальше. */
  private async measure(page: PDFPage, o: MeasureObj): Promise<void> {
    const a = art(o);
    const stroke = o.stroke ?? '#bf3420';
    const { opacity } = o;
    const { label } = a;
    const face = await this.book.cover(await this.book.face('arial'), label.text);
    const p = new Painter(this.doc, a.box.w, a.box.h);
    p.save().raw(`1 0 0 1 ${num(-a.box.x)} ${num(-a.box.y)} cm`);
    if (a.closed) p.path(a.line, { fill: stroke, opacity: TINT * (opacity ?? 1) });
    p.path(a.line, { stroke, lineWidth: o.width, opacity });
    if (a.ticks) p.path(a.ticks, { stroke, lineWidth: o.width, opacity });
    p.rotated(label.angle, label.x, label.y, () => {
      p.rect(label.x - label.w / 2, label.y - label.h / 2, label.w, label.h, { fill: '#ffffff', opacity: PAPER * (opacity ?? 1), radius: label.size * 0.28 });
      p.text(face, label.text, label.x - textWidth(face, label.text, label.size) / 2, label.y + label.size * 0.35, label.size, { color: stroke });
    });
    p.restore();
    const g = geometry(page);
    const spots = absolute(o).flatMap(([x, y]) => visualRect(g, x, y, 0, 0).slice(0, 2));
    const { what } = o.measure;
    const words = [said(o.measure, absolute(o)), o.text].filter(Boolean).join('\n');
    this.annotation(page, { x: o.x + a.box.x, y: o.y + a.box.y, w: a.box.w, h: a.box.h }, p.toForm(0, true), o, {
      Subtype: { length: 'Line', path: 'PolyLine', area: 'Polygon' }[what], IT: { length: 'LineDimension', path: 'PolyLineDimension', area: 'PolygonDimension' }[what],
      ...(what === 'length' ? { L: spots, Cap: true, CP: 'Top' } : { Vertices: spots }), ...(what !== 'area' && { LE: ['Butt', 'Butt'] }),
      C: rgb(stroke), BS: { W: o.width }, CA: opacity ?? 1, DA: PDFString.of(`/Helv ${num(label.size)} Tf`), Measure: measureDict(o.measure), Contents: PDFHexString.fromText(words),
    });
  }

  private ink(page: PDFPage, o: InkObj, put: (f: PageForm, grow?: number) => void): void {
    const grow = o.width * 2 + 2;
    const p = new Painter(this.doc, o.w + grow * 2, o.h + grow * 2);
    const blend = o.note ? o.blend : undefined;
    for (const s of o.strokes) p.path(inkPath(s, o.w, o.h, o.width, !!o.marker, grow), { fill: o.color, blend, opacity: o.note ? o.opacity : undefined });
    if (!o.note) return put(p.toForm(), grow);
    const g = geometry(page);
    const list = o.strokes.map((s) => Array.from({ length: Math.floor(s.length / 3) }, (_, i) => visualRect(g, o.x + s[i * 3] * o.w, o.y + s[i * 3 + 1] * o.h, 0, 0).slice(0, 2)).flat());
    this.annotation(page, { x: o.x - grow, y: o.y - grow, w: o.w + grow * 2, h: o.h + grow * 2 }, p.toForm(0, true), o, {
      Subtype: 'Ink', C: rgb(o.color), InkList: list, BS: { W: o.width }, CA: o.opacity ?? 1, ...(o.text ? { Contents: PDFHexString.fromText(o.text) } : {}),
    });
  }

  /** Пометка по стандарту: её видят и могут убрать другие программы */
  private annotation(page: PDFPage, box: Box, form: PageForm, { author = this.input.author, date, replies = [] }: Pick<Base, 'author' | 'date' | 'replies'>, dict: Record<string, unknown>): PDFRef {
    const g = geometry(page);
    if (g.rot) {
      const [a, b, c, d] = visualToUser(g);
      (this.doc.context.lookup(form.ref) as PDFStream).dict.set(N('Matrix'), this.doc.context.obj([a, b, c, d, 0, 0]));
    }
    const { context } = this.doc;
    const Rect = visualRect(g, box.x, box.y, box.w, box.h);
    const said = (by: string | undefined, at: number | undefined) => ({ Type: 'Annot', Rect, P: page.ref, M: PDFString.fromDate(at ? new Date(at) : new Date()), ...(by ? { T: PDFHexString.fromText(by) } : {}) });
    const ref = context.register(context.obj({ ...said(author, date), F: 4, AP: { N: form.ref }, ...dict } as never));
    const list = [ref, ...replies.map((r) => context.register(context.obj({ ...said(r.author, r.date), Subtype: 'Text', F: 30, IRT: ref, Contents: PDFHexString.fromText(r.text) } as never)))];
    const annots = page.node.Annots();
    if (annots) list.forEach((x) => annots.push(x));
    else page.node.set(N('Annots'), context.obj(list));
    return ref;
  }

  private mark(page: PDFPage, o: MarkObj): void {
    const pad = 1.5;
    const box = { x: Math.min(...o.boxes.map((b) => b.x)) - pad, y: Math.min(...o.boxes.map((b) => b.y)) - pad, w: 0, h: 0 };
    box.w = Math.max(...o.boxes.map((b) => b.x + b.w)) + pad - box.x;
    box.h = Math.max(...o.boxes.map((b) => b.y + b.h)) + pad - box.y;
    const p = new Painter(this.doc, box.w, box.h);
    for (const b of o.boxes) {
      const [x, y] = [b.x - box.x, b.y - box.y];
      const w = Math.max(0.7, b.h * 0.07);
      const { opacity } = o;
      if (o.style === 'highlight') p.rect(x, y, b.w, b.h, { fill: o.color, blend: 'multiply', opacity });
      else if (o.style === 'strike') p.line(x, y + b.h * 0.55, x + b.w, y + b.h * 0.55, { stroke: o.color, lineWidth: w, opacity });
      else if (o.style === 'underline') p.line(x, y + b.h * 0.97, x + b.w, y + b.h * 0.97, { stroke: o.color, lineWidth: w, opacity });
      else {
        const step = Math.max(1.5, b.h * 0.14);
        const n = Math.max(2, Math.round(b.w / step));
        p.path(Array.from({ length: n + 1 }, (_, i) => `${i ? 'L' : 'M'}${x + (b.w * i) / n} ${y + b.h - (i % 2 ? step * 0.7 : 0)}`).join(''), { stroke: o.color, lineWidth: w * 0.8, opacity });
      }
    }
    const g = geometry(page);
    const quads = o.boxes.flatMap((b) => {
      const [x0, y0, x1, y1] = visualRect(g, b.x, b.y, b.w, b.h);
      return [x0, y1, x1, y1, x0, y0, x1, y0];
    });
    this.annotation(page, box, p.toForm(0, true), o, {
      Subtype: { highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut', squiggly: 'Squiggly' }[o.style],
      C: rgb(o.color), QuadPoints: quads, CA: o.opacity ?? 1, ...(o.text ? { Contents: PDFHexString.fromText(o.text) } : {}),
    });
  }

  private note(page: PDFPage, o: NoteObj): void {
    const s = 20;
    const p = new Painter(this.doc, s, s);
    p.path('M3 2.5 L17 2.5 Q18.5 2.5 18.5 4 L18.5 13 Q18.5 14.5 17 14.5 L9 14.5 L5 18.5 L5 14.5 L3 14.5 Q1.5 14.5 1.5 13 L1.5 4 Q1.5 2.5 3 2.5 Z', { fill: o.color, stroke: '#1d2321', lineWidth: 0.8 });
    for (const y of [6, 8.7, 11.4]) p.line(4.6, y, y > 11 ? 11 : 15.4, y, { stroke: '#1d2321', lineWidth: 0.9 });
    this.annotation(page, { x: o.x, y: o.y, w: s, h: s }, p.toForm(), o, { Subtype: 'Text', Name: 'Comment', C: rgb(o.color), Contents: PDFHexString.fromText(o.text), Open: false });
  }

  /* ---------------- Поля формы ---------------- */

  private async field(page: PDFPage, o: FieldObj): Promise<void> {
    this.font ??= await this.doc.embedFont(await fontBytes('LiberationSans-Regular.ttf'), { subset: false });
    const form = this.doc.getForm();
    this.fields = true;
    if (o.type === 'signature') return this.signatureField(page, form, o);
    const g = geometry(page);
    const [x0, y0, x1, y1] = visualRect(g, o.x, o.y, o.w, o.h);
    const color = (c?: string) => (c ? { type: 'RGB' as const, red: rgb(c)[0], green: rgb(c)[1], blue: rgb(c)[2] } : undefined);
    const look = {
      // Размеры видимые: поворот pdf-lib учтёт сам, а от них зависит кегль
      x: x0, y: y0, width: o.w, height: o.h, font: this.font,
      textColor: color(o.color ?? '#1d2321'), borderColor: color(o.border ?? '#8a94a0'), backgroundColor: color(o.fill), borderWidth: 0.75,
      rotate: { type: 'degrees' as const, angle: g.rot * 90 },
    } as never;
    const name = o.name.trim() || t('Поле');
    const old = form.getFieldMaybe(name);
    const f = await this.make(form, name, old, o, page, look);
    // Повёрнутый лист: рамка уже посчитана, ставим её ровно туда, куда поставил человек
    f.acroField.getWidgets().at(-1)?.setRectangle({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    form.markFieldAsDirty(f.ref);
    if (o.required) f.enableRequired();
  }

  private async make(form: PDFForm, name: string, old: ReturnType<PDFForm['getFieldMaybe']>, o: FieldObj, page: PDFPage, look: never) {
    // Имя занято полем другого типа — добавим номер
    const fresh = () => {
      let n = 2;
      while (form.getFieldMaybe(`${name} ${n}`)) n++;
      return `${name} ${n}`;
    };
    const pick = <T>(kind: string, get: () => T, create: (n: string) => T): { f: T; isNew: boolean } => {
      if (old && old.constructor.name === kind) return { f: get(), isNew: false };
      return { f: create(old ? fresh() : name), isNew: true };
    };
    const options = (o.options ?? []).map((x) => x.trim()).filter(Boolean);
    switch (o.type) {
      case 'check': {
        const { f } = pick('PDFCheckBox', () => form.getCheckBox(name), (n) => form.createCheckBox(n));
        f.addToPage(page, look);
        if (o.value) f.check();
        return f;
      }
      case 'radio': {
        const { f } = pick('PDFRadioGroup', () => form.getRadioGroup(name), (n) => form.createRadioGroup(n));
        const taken = f.getOptions();
        const own = options[0] || t`Вариант ${taken.length + 1}`;
        f.addOptionToPage(taken.includes(own) ? `${own} ${taken.length + 1}` : own, page, look);
        if (o.value) f.select(f.getOptions().at(-1)!);
        return f;
      }
      case 'select': {
        const { f, isNew } = pick('PDFDropdown', () => form.getDropdown(name), (n) => form.createDropdown(n));
        if (isNew) f.setOptions(options);
        if (o.value && options.includes(o.value)) f.select(o.value);
        f.addToPage(page, look);
        return f;
      }
      case 'list': {
        const { f, isNew } = pick('PDFOptionList', () => form.getOptionList(name), (n) => form.createOptionList(n));
        if (isNew) f.setOptions(options);
        f.addToPage(page, look);
        return f;
      }
      case 'button': {
        const { f } = pick('PDFButton', () => form.getButton(name), (n) => form.createButton(n));
        f.addToPage(o.label || name, page, look);
        const w = f.acroField.getWidgets().at(-1)!.dict;
        const act = o.action === 'reset' ? { S: 'ResetForm' } : o.action === 'url' ? { S: 'URI', URI: PDFString.of(o.url ?? '') } : { S: 'Named', N: 'Print' };
        w.set(N('A'), this.doc.context.obj({ Type: 'Action', ...act } as never));
        return f;
      }
      default: {
        const { f, isNew } = pick('PDFTextField', () => form.getTextField(name), (n) => form.createTextField(n));
        if (o.type === 'multiline') f.enableMultiline();
        if (o.comb && isNew) {
          f.setMaxLength(o.comb);
          f.enableCombing();
        }
        f.addToPage(page, look);
        if (o.size || o.type === 'multiline') f.setFontSize(o.size ?? 11);
        if (o.value) f.setText(seen(o.value));
        const day = o.format ?? dateStyle('', lang());
        const js = o.type === 'date' ? [`AFDate_FormatEx("${day}");`, `AFDate_KeystrokeEx("${day}");`] : o.type === 'number' ? ['AFNumber_Format(2, 3, 0, 0, "", true);', 'AFNumber_Keystroke(2, 3, 0, 0, "", true);'] : null;
        if (js && isNew) f.acroField.dict.set(N('AA'), this.doc.context.obj({ F: { S: 'JavaScript', JS: PDFString.of(js[0]) }, K: { S: 'JavaScript', JS: PDFString.of(js[1]) } } as never));
        return f;
      }
    }
  }

  private async signatureField(page: PDFPage, form: PDFForm, o: FieldObj): Promise<void> {
    const { context } = this.doc;
    let name = o.name.trim() || t('Подпись');
    for (let i = 2; form.getFieldMaybe(name); i++) name = `${o.name.trim() || t('Подпись')} ${i}`;
    const ref = context.register(context.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Sig', F: 4, P: page.ref, T: PDFHexString.fromText(name),
      Rect: visualRect(geometry(page), o.x, o.y, o.w, o.h), ...(o.label ? { AP: widgetLook(page, await this.signHere(o)) } : {}),
    } as never));
    const annots = page.node.Annots();
    if (annots) annots.push(ref);
    else page.node.set(N('Annots'), context.obj([ref]));
    const acro = (form.acroForm as unknown as { dict: PDFDict }).dict;
    const fields = acro.lookup(N('Fields'));
    if (fields instanceof PDFArray) fields.push(ref);
    else acro.set(N('Fields'), context.obj([ref]));
    acro.set(N('SigFlags'), PDFNumber.of(1));
  }

  /** Подсказка в пустом месте для подписи: кому и что здесь поставить */
  private async signHere(o: FieldObj): Promise<PageForm> {
    const face = await this.book.cover(await this.book.face('arial'), o.label!);
    const p = new Painter(this.doc, o.w, o.h).rect(0.5, 0.5, o.w - 1, o.h - 1, { fill: o.fill, stroke: o.border, lineWidth: 0.75, radius: 3 });
    const size = Math.min(9, o.h * 0.5, 9 * ((o.w - 8) / textWidth(face, o.label!, 9)));
    if (size >= 3) p.text(face, o.label!, 4, o.h / 2 + size * 0.35, size, { color: o.color });
    return p.toForm();
  }

  async finish(): Promise<void> {
    if (this.fields && this.font) this.doc.getForm().updateFieldAppearances(this.font);
  }
}

const rgb = (c: string): [number, number, number] => {
  const n = parseInt(c.replace('#', '').slice(0, 6), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

function drawShape(p: Painter, o: ShapeObj, grow: number): void {
  p.save().raw(`1 0 0 1 ${grow} ${grow} cm`);
  const dash = DASHES[o.dash ?? 'solid']?.map((v) => v * Math.max(1, o.width));
  for (const s of shapePaths(o)) {
    if (s.solid) p.path(s.d, { fill: o.stroke ?? '#1d2321' });
    else p.path(s.d, { fill: s.filled ? o.fill : undefined, stroke: o.width > 0 ? o.stroke : undefined, lineWidth: o.width, dash: dash ? [...dash] : undefined, join: o.shape === 'rect' && !o.radius ? 'miter' : 'round' });
  }
  p.restore();
}

/* ------------------------------------------------------------------ */
/* Ножницы: вырезать кусок страницы                                     */
/* ------------------------------------------------------------------ */

export interface CutOptions {
  page: number;
  box: Box;
  /** Контур лассо в видимых координатах страницы */
  path?: [number, number][];
}

/** Вырезка вектором: отдельный PDF в одну страницу. Текст и линии остаются резкими при любом размере. */
export async function cutVector(file: PdfFile, o: CutOptions): Promise<Uint8Array> {
  const src = await openFlat(file, [o.page]);
  const doc = await newPdf();
  const { x, y, w, h } = o.box;
  const [form] = await pagesToForms(doc, [src.getPage(o.page)], [o.box]);
  const page = doc.addPage([w, h]);
  const p = new Painter(doc, w, h);
  if (o.path && o.path.length > 2) {
    const d = o.path.map(([a, b], i) => `${i ? 'L' : 'M'}${a - x} ${b - y}`).join('') + 'Z';
    p.clipped(d, () => p.form(form, 0, 0, w, h));
  } else p.form(form, 0, 0, w, h);
  placeForm(page, p.toForm(0, true), { x: 0, y: 0, w, h });
  return savePdf(doc);
}

/** Вырезка картинкой, при желании без бумаги вокруг: для подписей и печатей */
export async function cutImage(file: PdfFile, o: CutOptions & { dpi: number; clear: boolean; threshold?: number; softness?: number; ink?: string; trim?: boolean }): Promise<{ png: Uint8Array; width: number; height: number }> {
  let r = await withPdfium(file, (d) => d.render(o.page, o.dpi / 72, { region: o.box }));
  if (o.path && o.path.length > 2) maskPolygon(r, o.path.map(([a, b]) => [((a - o.box.x) / o.box.w) * r.width, ((b - o.box.y) / o.box.h) * r.height]));
  if (o.clear) r = clearPaper(r, o);
  if (o.trim && o.clear) r = trimAlpha(r, 6);
  return { png: await env().encodeImage(r, 'image/png'), width: r.width, height: r.height };
}

/** Картинку, которую браузер показать не умеет (TIFF, HEIC), переводим в PNG. Остальные не трогаем. */
export async function showable(bytes: Uint8Array): Promise<{ bytes: Uint8Array; mime: string; width: number; height: number }> {
  const kind = sniffImage(bytes);
  const r = await env().decodeImage(bytes);
  const known = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml' } as Record<string, string>;
  const mime = kind ? known[kind] : undefined;
  return mime ? { bytes, mime, width: r.width, height: r.height } : { bytes: await env().encodeImage(r, 'image/png'), mime: 'image/png', width: r.width, height: r.height };
}

/** Убрать бумагу с фото или скана подписи */
export async function clearImage(bytes: Uint8Array, o: { threshold?: number; softness?: number; ink?: string; trim?: boolean; crop?: Box; max?: number }): Promise<{ png: Uint8Array; width: number; height: number }> {
  let r = await env().decodeImage(bytes);
  if (o.crop) r = cropRaster(r, Math.round(o.crop.x * r.width), Math.round(o.crop.y * r.height), Math.round(o.crop.w * r.width), Math.round(o.crop.h * r.height));
  const max = o.max ?? 2400;
  const k = max / Math.max(r.width, r.height);
  if (k < 1) r = await env().resizeImage(r, Math.round(r.width * k), Math.round(r.height * k));
  r = clearPaper(r, o);
  if (o.trim !== false) r = trimAlpha(r, 6);
  return { png: await env().encodeImage(r, 'image/png'), width: r.width, height: r.height };
}

function clearPaper(r: Raster, o: { threshold?: number; softness?: number; ink?: string }): Raster {
  // Уже прозрачное не портим
  const alpha = new Uint8Array(r.width * r.height);
  let holes = false;
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = r.data[i * 4 + 3];
    if (alpha[i] < 250) holes = true;
  }
  const out = removeBackground(r, o);
  if (holes) for (let i = 0; i < alpha.length; i++) out.data[i * 4 + 3] = Math.min(out.data[i * 4 + 3], alpha[i]);
  return out;
}

function maskPolygon(r: Raster, pts: [number, number][]): void {
  for (let y = 0; y < r.height; y++) {
    const xs: number[] = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[j];
      if (y1 > y + 0.5 !== y2 > y + 0.5) xs.push(x1 + ((y + 0.5 - y1) * (x2 - x1)) / (y2 - y1));
    }
    xs.sort((a, b) => a - b);
    let k = 0;
    for (let x = 0; x < r.width; x++) {
      while (k < xs.length && xs[k] <= x + 0.5) k++;
      if (k % 2 === 0) r.data[(y * r.width + x) * 4 + 3] = 0;
    }
  }
}

/** Подхватить картинку со страницы, чтобы двигать её как свой объект */
export async function pickImage(file: PdfFile, page: number, index: number): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  return withPdfium(file, async (d) => {
    const r = d.extractImage(page, index, true)?.raster;
    if (!r) return null;
    let clear = false;
    for (let i = 3; i < r.data.length && !clear; i += 4) clear = r.data[i] < 250;
    const raw = clear ? null : d.extractImage(page, index)?.jpeg;
    // Исходный JPEG берём байт в байт, если у него нет ни маски, ни четырёх красок
    if (raw && jpegComponents(raw) !== 4) return { bytes: raw, width: r.width, height: r.height };
    return { bytes: await env().encodeImage(r, 'image/png'), width: r.width, height: r.height };
  });
}

function jpegComponents(b: Uint8Array): number {
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b[i + 9];
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return 3;
}
