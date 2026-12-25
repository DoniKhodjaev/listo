import { PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFStream, PDFString, decodePDFRawStream, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { LEVELS, levelName, type ArchiveReport, type Check, type Rule } from './archive-rules';
import { operators } from './content';
import { flawed, isStream } from './doc';
import { codesOf, eachDict, isLoose, plainName } from './embed';
import { pairs } from './graph';

/**
 * Главные требования ISO 19005 частей 1, 2 и 3. Это не замена veraPDF: ширины букв, содержимое самих шрифтов
 * и предельные размеры здесь не проверяются. Найденное нарушение настоящее, а «нарушений нет» ещё не заключение.
 */

export type Part = 1 | 2 | 3;
export type Found = [rule: Rule, detail: string];

const N = PDFName.of;
export const nameOf = (o: unknown) => (o instanceof PDFName ? o.decodeText() : '');
export const get = (d: PDFDict | undefined, key: string) => d?.lookup(N(key));
export const dict = (o: unknown): PDFDict | undefined => (o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined);
export const items = (o: unknown): PDFObject[] => (o instanceof PDFArray ? Array.from({ length: o.size() }, (_, i) => o.lookup(i)!).filter(Boolean) : []);
export const textOf = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : '');
export const numberOf = (o: unknown) => (o instanceof PDFNumber ? o.asNumber() : undefined);
export function bytesOf(s: PDFStream): Uint8Array {
  try {
    return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : (s as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents();
  } catch {
    return new Uint8Array();
  }
}
const latin = new TextDecoder('latin1');
const filters = (d: PDFDict) => { const f = d.lookup(N('Filter')); return (f instanceof PDFArray ? items(f) : [f]).map(nameOf).filter(Boolean); };

const BLENDS = new Set('Normal Compatible Multiply Screen Overlay Darken Lighten ColorDodge ColorBurn HardLight SoftLight Difference Exclusion Hue Saturation Color Luminosity'.split(' '));
const STEPS = new Set(['NextPage', 'PrevPage', 'FirstPage', 'LastPage']);
const MARKS_1 = 'Text Link FreeText Line Square Circle Highlight Underline Squiggly StrikeOut Stamp Ink Popup Widget PrinterMark TrapNet'.split(' ');
export const MARKS = [...MARKS_1, 'Polygon', 'PolyLine', 'Caret', 'FileAttachment', 'Watermark', 'Redact'];
export const marksOf = (part: Part) => (part === 1 ? MARKS_1 : MARKS);

/** Действие, которое стандарт разрешает: переход, ссылка, отправка формы, шаг по страницам. Возвращает имя запрещённого. */
export function badAction(o: unknown, part: Part, deep = 0): string {
  const d = dict(o);
  if (!d || deep > 20) return '';
  const type = nameOf(get(d, 'S'));
  if (type === 'Named' ? !STEPS.has(nameOf(get(d, 'N'))) : !['GoTo', 'GoToR', 'Thread', 'URI', 'SubmitForm', ...(part > 1 ? ['GoToE'] : [])].includes(type)) return type === 'Named' ? nameOf(get(d, 'N')) : type || '?';
  const next = get(d, 'Next');
  for (const n of next instanceof PDFArray ? items(next) : [next]) {
    const bad = badAction(n, part, deep + 1);
    if (bad) return bad;
  }
  return '';
}

/** Все закладки документа */
export function* outline(doc: PDFDocument): Generator<PDFDict> {
  const todo = [get(dict(get(doc.catalog, 'Outlines')), 'First')];
  const been = new Set<PDFObject>();
  while (todo.length) {
    const d = dict(todo.pop());
    if (!d || been.has(d)) continue;
    been.add(d);
    yield d;
    todo.push(get(d, 'First'), get(d, 'Next'));
  }
}

/** Все поля анкеты, вместе с группами */
export function* formFields(doc: PDFDocument): Generator<PDFDict> {
  const todo = items(get(dict(get(doc.catalog, 'AcroForm')), 'Fields'));
  const been = new Set<PDFObject>();
  while (todo.length) {
    const d = dict(todo.pop());
    if (!d || been.has(d)) continue;
    been.add(d);
    yield d;
    todo.push(...items(get(d, 'Kids')));
  }
}

/** Свойство поля может стоять у него самого или у группы, в которую оно входит */
export function inherited(d: PDFDict | undefined, key: string): PDFObject | undefined {
  for (let i = 0; d && i < 30; i++, d = dict(get(d, 'Parent'))) if (d.has(N(key))) return get(d, key);
  return undefined;
}

/** Пометка скрыта: её не видно на экране */
export const hiddenMark = (a: PDFDict) => ((numberOf(get(a, 'F')) ?? 0) & (2 | 32)) !== 0;

export const pageBytes = (page: PDFPage): Uint8Array => {
  const body = page.node.Contents();
  const parts = (body instanceof PDFArray ? items(body) : [body]).filter((s): s is PDFStream => s instanceof PDFStream).map(bytesOf);
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0)).fill(10);
  let n = 0;
  for (const p of parts) { all.set(p, n); n += p.length + 1; }
  return all;
};

/* ---------- Содержимое страниц ---------- */

interface State { font?: PDFObject; mode: number; over: boolean; four: boolean }

/** Обходит команды страницы и всё, что она рисует. Одну и ту же вставку разбирает один раз, сколько бы страниц её ни показывало. */
export class Reader {
  private seen = new Map<PDFObject, Found[]>();
  /** Невложенные шрифты и коды букв, которые ими набраны */
  readonly loose = new Map<PDFDict, Set<number>>();
  constructor(private part: Part, private unicode: boolean) {}

  page(page: PDFPage): Found[] {
    const { node, doc } = page;
    const out = this.content(pageBytes(page), node.Resources());
    for (const x of items(node.Annots())) {
      const a = dict(x);
      const n = a && nameOf(get(a, 'Subtype')) !== 'Popup' ? get(dict(get(a, 'AP')), 'N') : undefined;
      for (const s of n instanceof PDFStream ? [n] : [...(dict(n)?.entries() ?? [])].map(([, r]) => doc.context.lookup(r))) if (s instanceof PDFStream) out.push(...this.form(s, node.Resources()));
    }
    return out;
  }

  /** Форма, узор или внешний вид пометки */
  form(s: PDFStream, above?: PDFDict): Found[] {
    const old = this.seen.get(s);
    if (old) return old;
    const out: Found[] = [];
    // Пустой список сразу: форма, которая рисует саму себя, не зациклит обход
    this.seen.set(s, out);
    if (nameOf(get(s.dict, 'Subtype2')) === 'PS' || s.dict.has(N('PS'))) out.push(['external', 'PostScript']);
    if (s.dict.has(N('Ref'))) out.push(['external', '']);
    if (s.dict.has(N('OPI'))) out.push(['images', 'OPI']);
    if (this.part === 1 && nameOf(get(dict(get(s.dict, 'Group')), 'S')) === 'Transparency') out.push(['transparency', 'group']);
    out.push(...this.content(bytesOf(s), dict(get(s.dict, 'Resources')) ?? above));
    return out;
  }

  content(bytes: Uint8Array, res?: PDFDict): Found[] {
    const out = new Map<string, Found>();
    const add = (...f: Found[]) => f.forEach((x) => out.set(x.join('|'), x));
    const from = (kind: string, name: string) => dict(get(res, kind))?.lookup(N(name.slice(1).replace(/#([\da-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))));
    let now: State = { mode: 0, over: false, four: false };
    const stack: State[] = [];
    // Надпечатка поверх CMYK с профилем меняет цвета от принтера к принтеру
    const color = (space: PDFObject | undefined) => {
      add(...this.space(space, res));
      now.four = this.fourInks(space, res);
      if (now.four && now.over) add(['color', 'OPM']);
    };
    for (const op of operators(bytes)) {
      const arg = (i: number) => { const a = op.args.at(i); return a ? latin.decode(bytes.subarray(a[0], a[1])) : ''; };
      switch (op.name) {
        case 'q': stack.push({ ...now }); break;
        case 'Q': now = stack.pop() ?? now; break;
        case 'Tf': now.font = from('Font', arg(0)); break;
        case 'Tr': now.mode = +arg(0); break;
        case 'Tj': case 'TJ': case "'": case '"': {
          const font = dict(now.font);
          const said = op.args.at(-1);
          // Пустая строка ничего не рисует: такие остаются в незаполненных полях
          if (!font || !said || codesOf(bytes, said[0], said[1]).next().done) break;
          // Невидимому тексту под сканом шрифт не обязателен
          add(...this.font(font, now.mode === 3, res));
          if (now.mode !== 3 && isLoose(font)) {
            let codes = this.loose.get(font);
            if (!codes) this.loose.set(font, (codes = new Set()));
            for (const c of codesOf(bytes, said[0], said[1])) codes.add(c);
          }
          break;
        }
        case 'g': case 'G': color(N('DeviceGray')); break;
        case 'rg': case 'RG': color(N('DeviceRGB')); break;
        case 'k': case 'K': color(N('DeviceCMYK')); break;
        case 'cs': case 'CS': color(from('ColorSpace', arg(0)) ?? N(arg(0).slice(1))); break;
        case 'scn': case 'SCN': if (arg(-1).startsWith('/')) add(...this.pattern(from('Pattern', arg(-1)), res)); break;
        case 'sh': add(...this.space(get(dict(from('Shading', arg(0))), 'ColorSpace'), res)); break;
        case 'gs': {
          const g = dict(from('ExtGState', arg(0)));
          if (!g) break;
          add(...this.state(g));
          if (g.has(N('OPM')) || g.has(N('op')) || g.has(N('OP'))) now.over = numberOf(get(g, 'OPM')) === 1 && [get(g, 'op'), get(g, 'OP')].includes(PDFBool.True);
          if (now.four && now.over) add(['color', 'OPM']);
          const font = items(get(g, 'Font'))[0];
          if (font) now.font = font;
          const mask = get(g, 'SMask');
          const mark = mask instanceof PDFDict && get(mask, 'G');
          if (mark instanceof PDFStream) add(...this.form(mark, res));
          break;
        }
        case 'Do': {
          const x = from('XObject', arg(0));
          if (!(x instanceof PDFStream)) break;
          const type = nameOf(get(x.dict, 'Subtype'));
          if (type === 'Image') add(...this.image(x, res));
          else if (type === 'PS') add(['external', 'PostScript']);
          else add(...this.form(x, res));
          break;
        }
        case 'BI': {
          const head = latin.decode(bytes.subarray(op.start, Math.min(op.end, op.start + 600))).split(/\sID\s/)[0];
          if (/\/(I|Interpolate)\s+true/.test(head)) add(['images', 'inline']);
          if (/\/(LZW|LZWDecode)\b/.test(head)) add(['streams', 'LZW']);
          const cs = /\/(?:CS|ColorSpace)\s*\/(\w+)/.exec(head)?.[1];
          if (cs) add(...this.space(from('ColorSpace', `/${cs}`) ?? N({ G: 'DeviceGray', RGB: 'DeviceRGB', CMYK: 'DeviceCMYK' }[cs] ?? cs), res));
          break;
        }
      }
    }
    return [...out.values()];
  }

  private once(o: PDFObject, fn: () => Found[]): Found[] {
    let r = this.seen.get(o);
    if (!r) {
      this.seen.set(o, []);
      this.seen.set(o, (r = fn()));
    }
    return r;
  }

  private state(g: PDFDict): Found[] {
    return this.once(g, () => {
      const out: Found[] = [];
      const extra = ['TR', 'HTP'].filter((k) => g.has(N(k)));
      if (g.has(N('TR2')) && nameOf(get(g, 'TR2')) !== 'Default') extra.push('TR2');
      if (extra.length) out.push(['print', extra.join(', ')]);
      const blend = get(g, 'BM');
      const modes = (blend instanceof PDFArray ? items(blend) : [blend]).map(nameOf).filter(Boolean);
      if (this.part === 1) {
        const mask = get(g, 'SMask');
        if ((mask && nameOf(mask) !== 'None') || ['CA', 'ca'].some((k) => (numberOf(get(g, k)) ?? 1) !== 1) || modes.some((m) => m !== 'Normal' && m !== 'Compatible')) out.push(['transparency', '']);
      } else if (modes.some((m) => !BLENDS.has(m))) out.push(['transparency', modes.join(', ')]);
      return out;
    });
  }

  private image(x: PDFStream, res?: PDFDict): Found[] {
    return this.once(x, () => {
      const out: Found[] = [];
      if (get(x.dict, 'Interpolate') === PDFBool.True) out.push(['images', '']);
      for (const k of ['Alternates', 'OPI']) if (x.dict.has(N(k))) out.push(['images', k]);
      if (this.part === 1 && filters(x.dict).includes('JPXDecode')) out.push(['streams', 'JPX']);
      const mask = get(x.dict, 'SMask');
      if (mask instanceof PDFStream) {
        if (this.part === 1) out.push(['transparency', '']);
        out.push(...this.image(mask, res));
      }
      if (get(x.dict, 'ImageMask') !== PDFBool.True) out.push(...this.space(get(x.dict, 'ColorSpace'), res));
      return out;
    });
  }

  private pattern(p: PDFObject | undefined, res?: PDFDict): Found[] {
    if (p instanceof PDFStream) return this.form(p, res);
    const d = dict(p);
    return d ? this.once(d, () => [...this.space(get(dict(get(d, 'Shading')), 'ColorSpace'), res), ...(dict(get(d, 'ExtGState')) ? this.state(dict(get(d, 'ExtGState'))!) : [])]) : [];
  }

  /** CMYK с профилем: своим или общим для всей страницы */
  private fourInks(o: PDFObject | undefined, res?: PDFDict): boolean {
    if (nameOf(o) === 'DeviceCMYK') return !!dict(get(res, 'ColorSpace'))?.has(N('DefaultCMYK'));
    const [head, a] = o instanceof PDFArray ? items(o) : [];
    return nameOf(head) === 'ICCBased' && a instanceof PDFStream && numberOf(get(a.dict, 'N')) === 4;
  }

  /** Цвет, который зависит от устройства. Хватает ли ему профиля, решает весь документ: профиль один. */
  private space(o: PDFObject | undefined, res?: PDFDict, deep = 0): Found[] {
    if (!o || deep > 5) return [];
    if (o instanceof PDFName) {
      const kind = /^Device(Gray|RGB|CMYK)$/.exec(o.decodeText())?.[1];
      return kind && !dict(get(res, 'ColorSpace'))?.has(N(`Default${kind}`)) ? [['color', kind]] : [];
    }
    const [head, a, b] = o instanceof PDFArray ? items(o) : [];
    const kind = nameOf(head);
    if (kind === 'Indexed' || kind === 'I' || kind === 'Pattern') return this.space(a, res, deep + 1);
    if (kind === 'Separation' || kind === 'DeviceN') return this.space(b, res, deep + 1);
    if (/^Device/.test(kind)) return this.space(head, res, deep + 1);
    if (kind === 'ICCBased' && a instanceof PDFStream) {
      const { version } = profile(a);
      return version > (this.part === 1 ? 2 : 4) ? [['profile', version === 99 ? '' : `ICC ${version}`]] : [];
    }
    return [];
  }

  private font(d: PDFDict, hidden: boolean, res?: PDFDict): Found[] {
    // Один шрифт может быть и видимым, и невидимым: невидимый проверяем мягче и не запоминаем
    if (hidden) return this.unicode ? this.toUnicode(d) : [];
    return this.once(d, () => {
      const type = nameOf(get(d, 'Subtype'));
      const name = plainName(d) || nameOf(get(d, 'Name')) || type;
      const out = this.unicode ? this.toUnicode(d) : [];
      if (type === 'Type3') {
        for (const [, ref] of dict(get(d, 'CharProcs'))?.entries() ?? []) {
          const glyph = d.context.lookup(ref);
          if (glyph instanceof PDFStream) out.push(...this.content(bytesOf(glyph), dict(get(d, 'Resources')) ?? res));
        }
        return out;
      }
      const own = type === 'Type0' ? dict(items(get(d, 'DescendantFonts'))[0]) : d;
      const about = dict(get(own, 'FontDescriptor'));
      if (!about || !['FontFile', 'FontFile2', 'FontFile3'].some((k) => get(about, k) instanceof PDFStream)) return [...out, ['fonts', name]];
      const poor = type === 'Type0' ? nameOf(get(own, 'Subtype')) === 'CIDFontType2' && !own?.has(N('CIDToGIDMap')) : ['FirstChar', 'LastChar', 'Widths'].some((k) => !d.has(N(k)));
      // Первая часть стандарта просит перечислить, какие буквы остались в урезанном шрифте
      const cut = this.part === 1 && /^[A-Z]{6}\+/.test(nameOf(get(own, 'BaseFont'))) && ((type === 'Type0' && !(get(about, 'CIDSet') instanceof PDFStream)) || (type === 'Type1' && !about.has(N('CharSet'))));
      if (poor || cut) out.push(['fontinfo', name]);
      return out;
    });
  }

  /** Можно ли узнать, какие это буквы */
  private toUnicode(d: PDFDict): Found[] {
    if (get(d, 'ToUnicode') instanceof PDFStream) return [];
    const type = nameOf(get(d, 'Subtype'));
    const enc = get(d, 'Encoding');
    const base = nameOf(enc) || nameOf(get(dict(enc), 'BaseEncoding'));
    const known = type === 'Type0' ? !!base && !/^Identity/.test(base) : /^(WinAnsi|MacRoman|MacExpert)Encoding$/.test(base);
    return known ? [] : [['unicode', plainName(d) || type]];
  }
}

/** Заголовок цветового профиля: версия и цвета, которые он описывает */
function profile(s: PDFStream): { version: number; colors: string } {
  const b = bytesOf(s);
  return b.length < 128 || latin.decode(b.subarray(36, 40)) !== 'acsp' ? { version: 99, colors: '' } : { version: b[8], colors: latin.decode(b.subarray(16, 20)).trim() };
}

/* ---------- Описание XMP ---------- */

const NS = /^(http:\/\/purl\.org\/dc\/elements\/1\.1\/|http:\/\/ns\.adobe\.com\/(xap\/1\.0\/.*|pdf\/1\.3\/|photoshop\/1\.0\/|camera-raw-settings\/1\.0\/|tiff\/1\.0\/|exif\/1\.0\/.*|xmp\/1\.0\/DynamicMedia\/)|http:\/\/www\.aiim\.org\/pdfa\/ns\/.*|http:\/\/www\.w3\.org\/.*|adobe:ns:meta\/)$/;
const unescape = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e] ?? all)));

/** Значение свойства: записано атрибутом, прямо в теге или списком внутри него */
function property(xmp: string, name: string): string | undefined {
  const inside = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xmp)?.[1];
  const v = inside !== undefined ? (/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/.exec(inside)?.[1] ?? inside.replace(/<[^>]*>/g, '')) : new RegExp(`\\s${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`).exec(xmp)?.[2];
  return v === undefined ? undefined : unescape(v).trim();
}

export function readXmp(doc: PDFDocument): string {
  const s = get(doc.catalog, 'Metadata');
  if (!(s instanceof PDFStream)) return '';
  const b = bytesOf(s);
  return new TextDecoder(b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(b);
}

/** Приставки полей, которых стандарт не знает и которые файл сам не описал */
export function strangeFields(xmp: string): string[] {
  const known = new Set([...xmp.matchAll(/<pdfaSchema:namespaceURI[^>]*>([^<]*)</g)].map((m) => m[1].trim()));
  const body = xmp.replace(/xmlns:[\w.-]+/g, '');
  return [...new Set([...xmp.matchAll(/xmlns:([\w.-]+)\s*=\s*(["'])(.*?)\2/g)].filter(([, prefix, , uri]) => !NS.test(uri) && !known.has(uri) && new RegExp(`[<\\s]${prefix}:[\\w.-]+[\\s=>/]`).test(body)).map((m) => m[1]))];
}

export const claimOf = (xmp: string) => {
  const part = property(xmp, 'pdfaid:part') ?? '';
  return part && part + (property(xmp, 'pdfaid:conformance') ?? '').toUpperCase();
};

/** Момент из PDF или XMP: записаны они по-разному, а говорить обязаны об одном */
function when(s: string): number {
  const m = /^(?:D:)?(\d{4})-?(\d\d)?-?(\d\d)?T?(\d\d)?:?(\d\d)?:?(\d\d)?(?:\.\d+)?(?:Z|([+-])(\d\d)'?:?(\d\d)?)?/.exec(s);
  if (!m) return NaN;
  const shift = m[7] ? (m[7] === '-' ? 1 : -1) * (+m[8] * 60 + +(m[9] ?? 0)) : 0;
  return Date.UTC(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0) + shift, +(m[6] ?? 0));
}

/* ---------- Вложения и слои ---------- */

/** Записи о вложенных файлах */
export function attached(doc: PDFDocument): PDFDict[] {
  const out = new Set<PDFDict>();
  eachDict(doc, (d) => { if (dict(get(d, 'EF'))) out.add(d); });
  return [...out];
}
/** Вложения, о которых сказано, к чему они относятся */
export function linkedFiles(doc: PDFDocument): Set<PDFObject> {
  const out = new Set<PDFObject>();
  eachDict(doc, (d) => items(get(d, 'AF')).forEach((x) => out.add(x)));
  return out;
}
export const attachedName = (d: PDFDict) => textOf(get(d, 'UF')) || textOf(get(d, 'F')) || '?';
export const attachedBody = (d: PDFDict) => { const ef = dict(get(d, 'EF')); const s = get(ef, 'F') ?? get(ef, 'UF'); return s instanceof PDFStream ? s : undefined; };
/** Вторая часть стандарта разрешает вкладывать только такие же архивные PDF */
export function archivedInside(d: PDFDict): boolean {
  const s = attachedBody(d);
  const text = s ? latin.decode(bytesOf(s)) : '';
  return text.startsWith('%PDF-') && /pdfaid:part/.test(text);
}

/** Наборы настроек слоёв, которым чего-то не хватает по стандарту */
export function looseLayers(doc: PDFDocument): PDFDict[] {
  const oc = dict(get(doc.catalog, 'OCProperties'));
  const all = items(get(oc, 'OCGs'));
  const names = new Set<string>();
  return [get(oc, 'D'), ...items(get(oc, 'Configs'))].map(dict).filter((d): d is PDFDict => {
    if (!d) return false;
    const name = textOf(get(d, 'Name'));
    const twice = names.has(name);
    names.add(name);
    const order = new Set<PDFObject>();
    const visit = (o: unknown): void => items(o).forEach((x) => (x instanceof PDFArray ? visit(x) : order.add(x)));
    visit(get(d, 'Order'));
    return !name || twice || d.has(N('AS')) || (d.has(N('Order')) && all.some((g) => !order.has(g)));
  });
}

/* ---------- Проверка ---------- */

export function examine(doc: PDFDocument, raw: Uint8Array, locked: boolean, wanted?: string, progress?: (done: number) => void): ArchiveReport {
  const { catalog, context } = doc;
  const xmp = readXmp(doc);
  const claim = claimOf(xmp);
  const level = LEVELS.includes(wanted ?? '') ? wanted! : LEVELS.includes(claim) ? claim : '2B';
  const part = +level[0] as Part;
  const conf = level[1];

  const rules: Rule[] = [
    'file', 'locked', 'whole', ...(part === 1 ? ['xref' as const] : []), 'streams', 'mark', 'fields', ...(part === 1 ? ['info' as const] : []), 'fonts', 'fontinfo', ...(conf === 'B' ? [] : ['unicode' as const]),
    'color', 'profile', 'transparency', 'images', 'print', 'external', 'annots', 'forms', 'actions', 'files', 'layers', ...(conf === 'A' ? ['tags' as const] : []),
  ];
  const checks = new Map(rules.map((id): [Rule, Check] => [id, { id, ok: true, pages: [], detail: [] }]));
  const fail = (id: Rule, detail = '', page = -1) => {
    const c = checks.get(id);
    if (!c) return;
    c.ok = false;
    if (detail && !c.detail.includes(detail)) c.detail.push(detail);
    if (page >= 0 && c.pages.at(-1) !== page) c.pages.push(page);
  };

  // Сам файл
  const tail = latin.decode(raw.subarray(Math.max(0, raw.length - 2048)));
  if (!/^%PDF-1\.[0-7][\r\n]+%[\x80-\xff]{4}/.test(String.fromCharCode(...raw.subarray(0, 40)))) fail('file', 'header');
  if (!/%%EOF(\r\n|\r|\n)?$/.test(tail)) fail('file', 'eof');
  const id = context.lookup(context.trailerInfo.ID);
  if (!(id instanceof PDFArray) || id.size() !== 2) fail('file', 'id');
  if (locked) fail('locked');
  if (flawed(doc)) fail('whole');
  const at = +(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)?.[1] ?? NaN);
  if (part === 1 && latin.decode(raw.subarray(at, at + 4)) !== 'xref') fail('xref');

  // Описание
  if (!claim) fail('mark');
  else if (+claim[0] !== part || (conf !== 'B' && claim[1] === 'B')) fail('mark', levelName(claim));
  strangeFields(xmp).forEach((p) => fail('fields', p));
  const info = context.lookup(context.trailerInfo.Info);
  if (part === 1 && info instanceof PDFDict) {
    for (const [key, name] of [['Title', 'dc:title'], ['Author', 'dc:creator'], ['Subject', 'dc:description'], ['Keywords', 'pdf:Keywords'], ['Creator', 'xmp:CreatorTool'], ['Producer', 'pdf:Producer']]) {
      const said = textOf(get(info, key));
      if (said && said.trim() !== property(xmp, name)) fail('info', key);
    }
    for (const [key, name] of [['CreationDate', 'xmp:CreateDate'], ['ModDate', 'xmp:ModifyDate']]) {
      const said = textOf(get(info, key));
      if (said && when(said) !== when(property(xmp, name) ?? '')) fail('info', key);
    }
  }
  if (conf === 'A' && (get(dict(get(catalog, 'MarkInfo')), 'Marked') !== PDFBool.True || !catalog.has(N('StructTreeRoot')))) fail('tags');

  // Профиль цвета, общий на весь документ
  const intents = items(get(catalog, 'OutputIntents')).map(dict).filter((d) => nameOf(get(d, 'S')) === 'GTS_PDFA1');
  const target = intents.map((d) => get(d, 'DestOutputProfile')).find(isStream);
  const colors = target ? profile(target) : null;
  if (colors && colors.version > (part === 1 ? 2 : 4)) fail('profile', colors.version === 99 ? '' : `ICC ${colors.version}`);

  // Всё, что лежит в файле, даже если его не видно
  eachDict(doc, (d, s) => {
    if (!s) return;
    const bad = filters(d).filter((f) => /^(LZWDecode|LZW|Crypt)$/.test(f) || (part === 1 && f === 'JPXDecode')).map((f) => f.replace('Decode', ''));
    if (['F', 'FFilter', 'FDecodeParms'].some((k) => d.has(N(k)))) fail('external');
    bad.forEach((b) => fail('streams', b));
  });
  const linked = part === 3 ? linkedFiles(doc) : null;
  for (const d of attached(doc)) {
    if (part === 1 || (part === 2 && !archivedInside(d))) fail('files', attachedName(d));
    else if (part === 3 && (['F', 'UF', 'AFRelationship'].some((k) => !d.has(N(k))) || !nameOf(get(attachedBody(d)?.dict, 'Subtype')) || !linked!.has(d))) fail('files', attachedName(d));
  }
  const names = dict(get(catalog, 'Names'));
  if (part === 1 && names?.has(N('EmbeddedFiles'))) fail('files');

  // Действия и сценарии
  const action = (o: unknown, page = -1) => { const bad = badAction(o, part); if (bad) fail('actions', bad, page); };
  action(get(catalog, 'OpenAction'));
  if (catalog.has(N('AA'))) fail('actions', 'AA');
  if (pairs(context, names?.get(N('JavaScript'))).length) fail('actions', 'JavaScript');
  for (const mark of outline(doc)) action(get(mark, 'A'));
  if (part > 1) for (const [d, key] of [[catalog, 'Requirements'], [names, 'AlternatePresentations']] as const) if (d?.has(N(key))) fail('actions', key);

  // Слои и поля
  if (part === 1 ? catalog.has(N('OCProperties')) : looseLayers(doc).length) fail('layers');
  const form = dict(get(catalog, 'AcroForm'));
  if (get(form, 'NeedAppearances') === PDFBool.True) fail('forms', 'NeedAppearances');
  if (form?.has(N('XFA')) || get(catalog, 'NeedsRendering') === PDFBool.True) fail('forms', 'XFA');
  for (const f of formFields(doc)) if (f.has(N('AA')) || (part > 1 && f.has(N('A')))) fail('actions', 'AA');

  // Страницы
  const reader = new Reader(part, conf !== 'B');
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const { node } = page;
    if (node.has(N('AA'))) fail('actions', 'AA', i);
    if (part > 1 && node.has(N('PresSteps'))) fail('actions', 'PresSteps', i);
    const group = dict(get(node, 'Group'));
    const blended = nameOf(get(group, 'S')) === 'Transparency';
    if (part === 1 && blended) fail('transparency', '', i);
    const found = reader.page(page);

    for (const x of items(node.Annots())) {
      const a = dict(x);
      if (!a) continue;
      const type = nameOf(get(a, 'Subtype'));
      action(get(a, 'A'), i);
      if (a.has(N('AA')) || (part > 1 && type === 'Widget' && a.has(N('A')))) fail('actions', 'AA', i);
      if (!marksOf(part).includes(type)) fail('annots', type, i);
      if (part === 1) {
        if ((numberOf(get(a, 'CA')) ?? 1) !== 1) fail('transparency', '', i);
        if (a.has(N('C')) || a.has(N('IC'))) found.push(['color', 'RGB']);
      }
      const flags = numberOf(get(a, 'F'));
      if ((type !== 'Popup' || flags !== undefined) && (!((flags ?? 0) & 4) || (flags ?? 0) & (part === 1 ? 35 : 291))) fail('annots', '', i);
      if (type === 'Popup') continue;
      const look = dict(get(a, 'AP'));
      if (!look) {
        const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = items(get(a, 'Rect')).map((v) => numberOf(v) ?? 0);
        if (type !== 'Link' && (part > 1 ? x1 !== x2 || y1 !== y2 : type === 'Widget')) fail('annots', '', i);
        continue;
      }
      const button = type === 'Widget' && nameOf(inherited(a, 'FT')) === 'Btn';
      if (look.keys().some((k) => k !== N('N')) || (button ? !(get(look, 'N') instanceof PDFDict) : !(get(look, 'N') instanceof PDFStream))) fail('annots', '', i);
    }

    for (const [rule, detail] of found) {
      if (rule === 'color' && colors && (detail === 'Gray' || detail === colors.colors)) continue;
      fail(rule, detail === 'group' || detail === 'inline' ? '' : detail, i);
    }
    // Прозрачности нужен цвет, в котором её смешивают
    if (part > 1 && !colors && blended && !group!.has(N('CS'))) fail('transparency', '', i);
    progress?.((i + 1) / pages.length);
  });
  return { claim, level, pages: pages.length, checks: [...checks.values()] };
}
