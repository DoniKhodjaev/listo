import fontkit from '@cantoo/fontkit';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFStream, type PDFObject, type PDFRef } from '@cantoo/pdf-lib';
import { fontBytes, fontFile } from './fonts';
import { withPdfium } from './pdfium';

/**
 * Старые программы не кладут в файл шрифты: «Arial и так есть у всех». Архивному документу это запрещено.
 * Здесь такой шрифт получает замену внутри файла: Liberation с теми же ширинами, поэтому строки остаются на своих местах,
 * а текст остаётся текстом. Чем заменять, решено раньше: этими же шрифтами PDFium рисует такие документы на экране.
 */

const N = PDFName.of;
const nameOf = (o: unknown) => (o instanceof PDFName ? o.decodeText() : '');
const FILES = ['FontFile', 'FontFile2', 'FontFile3'];

export const plainName = (font: PDFDict) => nameOf(font.lookup(N('BaseFont'))).replace(/^[A-Z]{6}\+/, '');

/** Обычный шрифт с однобайтовыми кодами, которого в файле нет */
export function isLoose(font: PDFDict): boolean {
  if (!['Type1', 'TrueType', 'MMType1'].includes(nameOf(font.lookup(N('Subtype'))))) return false;
  const about = font.lookup(N('FontDescriptor'));
  return !(about instanceof PDFDict) || !FILES.some((k) => about.lookup(N(k)) instanceof PDFStream);
}

/** Буквы строки в содержимом страницы: «(текст)», «<48656c>» или целый список для TJ */
export function* codesOf(s: Uint8Array, from: number, to: number): Generator<number> {
  for (let i = from; i < to; i++) {
    if (s[i] === 0x28) {
      let depth = 1;
      for (i++; i < to; i++) {
        let c = s[i];
        if (c === 0x5c) {
          c = s[++i];
          const plain = 'nrtbf'.indexOf(String.fromCharCode(c));
          if (plain >= 0) yield [10, 13, 9, 8, 12][plain];
          else if (c >= 0x30 && c <= 0x37) {
            let v = 0;
            for (let k = 0; k < 3 && s[i] >= 0x30 && s[i] <= 0x37; k++, i++) v = v * 8 + s[i] - 0x30;
            i--;
            yield v & 255;
          } else if (c === 13) i += s[i + 1] === 10 ? 1 : 0;
          else if (c !== 10) yield c;
          continue;
        }
        if (c === 0x28) depth++;
        else if (c === 0x29 && !--depth) break;
        yield c;
      }
    } else if (s[i] === 0x3c) {
      let half = -1;
      for (i++; i < to && s[i] !== 0x3e; i++) {
        const d = parseInt(String.fromCharCode(s[i]), 16);
        if (Number.isNaN(d)) continue;
        if (half < 0) half = d;
        else {
          yield half * 16 + d;
          half = -1;
        }
      }
      if (half >= 0) yield half * 16;
    }
  }
}

interface Kit {
  unitsPerEm: number; ascent: number; descent: number; capHeight: number; italicAngle: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  hasGlyphForCodePoint(c: number): boolean;
  glyphForCodePoint(c: number): { id: number; advanceWidth: number };
  createSubset(): { includeGlyph(id: number): number; encode(): Uint8Array };
}

const LIGATURES: Record<string, number> = { ff: 0xfb00, fi: 0xfb01, fl: 0xfb02, ffi: 0xfb03, ffl: 0xfb04 };

/** Что значат коды шрифта, лучше всех знает PDFium: показываем ему каждый код в своей клетке и читаем, что он увидел */
async function meanings(font: PDFDict, codes: number[]): Promise<{ said: Map<number, string>; steps: Map<number, number>; file: Uint8Array }> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([680, 680]);
  const copy = PDFObjectCopier.for(font.context, doc.context).copy(font);
  page.node.set(N('Resources'), doc.context.obj({ Font: { F: doc.context.register(copy) } }));
  const at = (code: number) => [20 + (code % 16) * 40, 20 + (code >> 4) * 40];
  const ops = codes.map((c) => `BT /F 10 Tf 1 0 0 1 ${at(c).join(' ')} Tm <${c.toString(16).padStart(2, '0')}> Tj ET`);
  page.node.set(N('Contents'), doc.context.register(doc.context.stream(ops.join('\n'))));
  const said = new Map<number, string>();
  const steps = new Map<number, number>();
  const { glyphs, file } = await withPdfium({ name: 'font', bytes: await doc.save({ addDefaultPage: false }) }, (d) => ({ glyphs: d.glyphs(0), file: d.fontFile(0) }));
  for (const g of glyphs) {
    if (g.gen) continue;
    const code = Math.round((g.bx - 20) / 40) + Math.round((680 - g.by - 20) / 40) * 16;
    if (!codes.includes(code)) continue;
    said.set(code, (said.get(code) ?? '') + g.c);
    if (g.adv) steps.set(code, Math.round(g.adv * 100));
  }
  return { said, steps, file };
}

const hex = (s: string) => [...Array(s.length).keys()].map((i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('');

/** Таблица «код — буква», чтобы текст можно было искать и копировать */
function letters(context: PDFDict['context'], codes: number[], said: Map<number, string>): PDFRef {
  const rows = codes.filter((c) => said.get(c)).map((c) => `<${c.toString(16).padStart(2, '0')}> <${hex(said.get(c)!)}>`);
  const blocks = Array.from({ length: Math.ceil(rows.length / 100) }, (_, i) => rows.slice(i * 100, i * 100 + 100)).map((b) => `${b.length} beginbfchar\n${b.join('\n')}\nendbfchar`);
  const head = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange';
  return context.register(context.flateStream(`${head}\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`));
}

/** Галочки и греческие буквы: у PDFium для них есть свои шрифты со стандартными ширинами, их и вкладываем */
async function signs(font: PDFDict, codes: number[], { said, steps, file }: Awaited<ReturnType<typeof meanings>>, given: (code: number) => number | undefined): Promise<PDFRef | null> {
  if (file[0] !== 1 || file[1] !== 0) return null;
  const { context } = font;
  const symbol = /symbol/i.test(plainName(font));
  // Какой код какой рисунок называет: сначала своя таблица шрифта, потом общепринятая
  const { Encodings } = await import('@cantoo/pdf-lib/standard-fonts');
  const table = Encodings[symbol ? 'Symbol' : 'ZapfDingbats'];
  const names = new Map(table.supportedCodePoints.map((c) => { const { code, name } = table.encodeUnicodeCodePoint(c); return [code, name]; }));
  const enc = font.lookup(N('Encoding'));
  const own = enc instanceof PDFDict ? enc.lookup(N('Differences')) : undefined;
  if (own instanceof PDFArray) for (let i = 0, code = 0; i < own.size(); i++) {
    const x = own.lookup(i);
    if (x instanceof PDFNumber) code = x.asNumber();
    else names.set(code++, nameOf(x));
  }
  if (codes.some((c) => !names.has(c) && said.get(c)?.trim())) return null;
  const name = symbol ? 'ChromSymbolOTF' : 'ChromDingbatsOTF';
  const [low, high] = [codes[0], codes.at(-1)!];
  return context.register(context.obj({
    Type: 'Font', Subtype: 'Type1', BaseFont: name, FirstChar: low, LastChar: high, Widths: Array.from({ length: high - low + 1 }, (_, i) => given(low + i) ?? steps.get(low + i) ?? 0),
    Encoding: { Type: 'Encoding', Differences: codes.filter((c) => names.has(c)).flatMap((c) => [c, names.get(c)!]) },
    FontDescriptor: context.register(context.obj({
      Type: 'FontDescriptor', FontName: name, Flags: 4, FontBBox: symbol ? [-180, -293, 1090, 1010] : [-1, -143, 981, 820], ItalicAngle: 0, Ascent: symbol ? 1010 : 820, Descent: symbol ? -293 : -143, CapHeight: 700, StemV: 85,
      FontFile3: context.register(context.flateStream(file, { Subtype: 'Type1C' })),
    })),
    ToUnicode: letters(context, codes, said),
  }));
}

/** Собрать файл шрифта из таблиц */
function pack(tables: Map<string, Uint8Array>): Uint8Array {
  const list = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const size = list.reduce((n, [, b]) => n + ((b.length + 3) & ~3), 12 + list.length * 16);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  const sum = (from: number, to: number) => { let s = 0; for (let i = from; i < to; i += 4) s = (s + dv.getUint32(i)) >>> 0; return s; };
  const power = Math.floor(Math.log2(list.length));
  [0x0001, 0, list.length, 16 << power, power, list.length * 16 - (16 << power)].forEach((v, i) => dv.setUint16(i * 2, v));
  let at = 12 + list.length * 16;
  list.forEach(([tag, b], i) => {
    const row = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[row + k] = tag.charCodeAt(k);
    out.set(b, at);
    if (tag === 'head') dv.setUint32(at + 8, 0);
    const end = at + ((b.length + 3) & ~3);
    dv.setUint32(row + 4, sum(at, end));
    dv.setUint32(row + 8, at);
    dv.setUint32(row + 12, b.length);
    at = end;
  });
  const head = 12 + list.findIndex(([t]) => t === 'head') * 16;
  dv.setUint32(dv.getUint32(head + 8) + 8, (0xb1b0afba - sum(0, size)) >>> 0);
  return out;
}

function unpack(b: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return new Map(Array.from({ length: dv.getUint16(4) }, (_, i) => {
    const row = 12 + i * 16;
    return [String.fromCharCode(...b.subarray(row, row + 4)), b.slice(dv.getUint32(row + 8), dv.getUint32(row + 8) + dv.getUint32(row + 12))];
  }));
}

const styleOf = (font: PDFDict) => {
  const name = plainName(font);
  const about = font.lookup(N('FontDescriptor'));
  const n = (k: string) => { const v = about instanceof PDFDict ? about.lookup(N(k)) : undefined; return v instanceof PDFNumber ? v.asNumber() : 0; };
  const flags = n('Flags');
  const family = /courier|mono|consol|fixed/i.test(name) || flags & 1 ? 'courier' : /times|serif|roman|georgia|garamond|cambria|book|antiqua/i.test(name) && !/sans/i.test(name) ? 'times' : /arial|helvet|sans|verdana|tahoma|calibri/i.test(name) || !(flags & 2) ? 'arial' : 'times';
  return { family, bold: /bold|black|heavy|demi/i.test(name) || n('FontWeight') >= 600 || !!(flags & 0x40000), italic: /italic|oblique/i.test(name) || !!(flags & 64) || n('ItalicAngle') !== 0 };
};

const kits = new Map<string, Promise<Kit>>();
const kit = (file: string) => {
  let k = kits.get(file);
  if (!k) {
    kits.set(file, (k = fontBytes(file).then((b) => fontkit.create(b as never) as unknown as Kit)));
    k.catch(() => kits.delete(file));
  }
  return k;
};

/**
 * Замена для одного шрифта. codes — какие коды встречаются в тексте. null — заменить нечем: таких букв у нас нет
 * или ширины совсем другие и строки разъехались бы.
 */
export async function replacement(font: PDFDict, codes: number[]): Promise<PDFRef | null> {
  const { context } = font;
  if (!codes.length) return null;
  const known = await meanings(font, codes);
  const { said } = known;
  const about = styleOf(font);

  const first = font.lookup(N('FirstChar'));
  const widths = font.lookup(N('Widths'));
  const given = (code: number) => {
    const w = widths instanceof PDFArray && first instanceof PDFNumber ? widths.lookup(code - first.asNumber()) : undefined;
    return w instanceof PDFNumber && w.asNumber() > 0 ? w.asNumber() : undefined;
  };
  if (/dingbat|symbol/i.test(plainName(font))) return signs(font, codes, known, given);
  const face = await kit(fontFile(about.family, about));
  const find = (k: Kit) => {
    const map = new Map<number, { id: number; advance: number }>();
    for (const code of codes) {
      const text = said.get(code);
      const cp = text && (LIGATURES[text] && k.hasGlyphForCodePoint(LIGATURES[text]) ? LIGATURES[text] : text.codePointAt(0)!);
      if (!cp || !k.hasGlyphForCodePoint(cp)) {
        // Код, который ничего не рисует, замене не мешает
        if (!text || !text.trim()) continue;
        return null;
      }
      const g = k.glyphForCodePoint(cp);
      map.set(code, { id: g.id, advance: g.advanceWidth });
    }
    return map;
  };
  // Редкие знаки есть в DejaVu, но текст ею не заменить: она шире, и проверка ширин это заметит
  const own = find(face);
  const from = own ? face : await kit('DejaVuSans.ttf');
  const glyphs = own ?? find(from);
  if (!glyphs?.size) return null;
  const em = (v: number) => Math.round((v * 1000) / from.unitsPerEm);
  if ([...glyphs].some(([code, g]) => Math.abs((given(code) ?? em(g.advance)) - em(g.advance)) > Math.max(30, em(g.advance) * 0.12))) return null;

  const subset = from.createSubset();
  const place = new Map([...glyphs].map(([code, g]) => [code, subset.includeGlyph(g.id)]));
  const tables = unpack(subset.encode());
  // Таблица «код — рисунок». У символьного шрифта она ровно одна, этого требует PDF/A
  const cmap = new Uint8Array(12 + 262);
  const dv = new DataView(cmap.buffer);
  [0, 1, 1, 0, 0, 12, 0, 262, 0].forEach((v, i) => dv.setUint16(i * 2, v));
  for (const [code, id] of place) cmap[12 + 6 + code] = id;
  tables.set('cmap', cmap);
  // Ширины внутри шрифта обязаны совпадать с теми, по которым разложены строки
  const hmtx = tables.get('hmtx')!;
  const hv = new DataView(hmtx.buffer, hmtx.byteOffset, hmtx.byteLength);
  for (const [code, id] of place) {
    const w = given(code);
    if (w && id * 4 + 2 <= hmtx.length) hv.setUint16(id * 4, Math.round((w * from.unitsPerEm) / 1000));
  }

  const used = [...place.keys()].sort((a, b) => a - b);
  const [low, high] = [used[0], used.at(-1)!];
  // Шесть букв перед именем говорят, что шрифт урезан. Одинаковым наборам букв — одинаковые
  const tag = Array.from({ length: 6 }, (_, i) => String.fromCharCode(65 + (used.reduce((s, c) => (s * 31 + c + i) % 9973, 7 + i) % 26))).join('');
  const style = `${about.bold ? 'Bold' : ''}${about.italic ? 'Italic' : ''}`;
  const base = `${tag}+${own ? `Liberation${{ courier: 'Mono', times: 'Serif', arial: 'Sans' }[about.family]}${style && `-${style}`}` : 'DejaVuSans'}`;
  const file = pack(tables);
  const { bbox } = from;
  const descriptor = context.register(context.obj({
    Type: 'FontDescriptor', FontName: base, Flags: 4 | (about.family === 'courier' ? 1 : 0) | (about.family === 'times' ? 2 : 0) | (about.italic ? 64 : 0),
    FontBBox: [em(bbox.minX), em(bbox.minY), em(bbox.maxX), em(bbox.maxY)], ItalicAngle: from.italicAngle || 0, Ascent: em(from.ascent), Descent: em(from.descent), CapHeight: em(from.capHeight || from.ascent * 0.7), StemV: about.bold ? 140 : 80,
    FontFile2: context.register(context.flateStream(file, { Length1: file.length })),
  }));
  const width = (c: number) => given(c) ?? (glyphs.has(c) ? em(glyphs.get(c)!.advance) : 0);
  return context.register(context.obj({
    Type: 'Font', Subtype: 'TrueType', BaseFont: base, FirstChar: low, LastChar: high, Widths: Array.from({ length: high - low + 1 }, (_, i) => width(low + i)),
    FontDescriptor: descriptor, ToUnicode: letters(context, used, said),
  }));
}

/** Вложить шрифты, на которые указывают страницы. uses — шрифт и коды, которые им набраны. Возвращает имена заменённых. */
export async function embedLoose(doc: PDFDocument, uses: Map<PDFDict, Set<number>>): Promise<string[]> {
  const next = new Map<PDFObject, PDFRef>();
  const names = new Set<string>();
  for (const [font, codes] of uses) {
    const ref = await replacement(font, [...codes].sort((a, b) => a - b)).catch(() => null);
    if (!ref) continue;
    next.set(font, ref);
    names.add(plainName(font));
  }
  if (!next.size) return [];
  // Заменяем только там, где шрифтом рисуют. Списку шрифтов для заполнения полей (DR) нужны все буквы, а не только использованные
  eachDict(doc, (d) => {
    const res = d.lookup(N('Resources'));
    const fonts = res instanceof PDFDict ? res.lookup(N('Font')) : undefined;
    if (fonts instanceof PDFDict) for (const k of fonts.keys()) {
      const ref = next.get(fonts.lookup(k)!);
      if (ref) fonts.set(k, ref);
    }
  });
  return [...names];
}

/** Каждый словарь документа, включая вложенные. Второй аргумент есть, если словарь описывает поток. */
export function eachDict(doc: PDFDocument, fn: (d: PDFDict, stream?: PDFStream) => void): void {
  const visit = (o: PDFObject, s?: PDFStream): void => {
    if (o instanceof PDFStream) visit(o.dict, o);
    else if (o instanceof PDFArray) o.asArray().forEach((x) => visit(x));
    else if (o instanceof PDFDict) {
      fn(o, s);
      for (const [, v] of o.entries()) visit(v);
    }
  };
  for (const [, o] of doc.context.enumerateIndirectObjects()) visit(o);
}

