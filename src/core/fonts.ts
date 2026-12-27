import { env } from './env';

/** Начертания одного семейства. Файлы лежат в public/fonts/pdf. */
export interface FontFamily {
  id: string;
  title: string;
  /** Имя для CSS: превью на экране рисуется тем же файлом, что попадёт в PDF */
  css: string;
  kind: 'sans' | 'serif' | 'mono' | 'hand';
  files: { regular: string; bold?: string; italic?: string; boldItalic?: string };
}

const four = (prefix: string, sep = '-') => ({
  regular: `${prefix}${sep}Regular.ttf`,
  bold: `${prefix}${sep}Bold.ttf`,
  italic: `${prefix}${sep}Italic.ttf`,
  boldItalic: `${prefix}${sep}BoldItalic.ttf`,
});

export const FONT_FAMILIES: FontFamily[] = [
  { id: 'arial', title: 'Arial (Liberation Sans)', css: 'PDF Sans', kind: 'sans', files: four('LiberationSans') },
  { id: 'times', title: 'Times New Roman (Liberation Serif)', css: 'PDF Serif', kind: 'serif', files: four('LiberationSerif') },
  { id: 'courier', title: 'Courier New (Liberation Mono)', css: 'PDF Mono', kind: 'mono', files: four('LiberationMono') },
  { id: 'ptsans', title: 'PT Sans', css: 'PDF PT Sans', kind: 'sans', files: four('PT_Sans-Web') },
  { id: 'ptserif', title: 'PT Serif', css: 'PDF PT Serif', kind: 'serif', files: four('PT_Serif-Web') },
  { id: 'marck', title: 'Marck Script', css: 'PDF Marck', kind: 'hand', files: { regular: 'MarckScript-Regular.ttf' } },
  { id: 'bad', title: 'Bad Script', css: 'PDF Bad', kind: 'hand', files: { regular: 'BadScript-Regular.ttf' } },
  { id: 'neucha', title: 'Neucha', css: 'PDF Neucha', kind: 'hand', files: { regular: 'Neucha.ttf' } },
  { id: 'vibes', title: 'Great Vibes', css: 'PDF Vibes', kind: 'hand', files: { regular: 'GreatVibes-Regular.ttf' } },
  { id: 'pacifico', title: 'Pacifico', css: 'PDF Pacifico', kind: 'hand', files: { regular: 'Pacifico-Regular.ttf' } },
];

export interface FontStyle {
  bold?: boolean;
  italic?: boolean;
}

export function family(id: string | undefined): FontFamily {
  return FONT_FAMILIES.find((f) => f.id === id) ?? FONT_FAMILIES[0];
}

export function fontFile(id: string | undefined, style: FontStyle = {}): string {
  const { files } = family(id);
  if (style.bold && style.italic) return files.boldItalic ?? files.bold ?? files.italic ?? files.regular;
  if (style.bold) return files.bold ?? files.regular;
  if (style.italic) return files.italic ?? files.regular;
  return files.regular;
}

/**
 * Высота строки над и под базовой линией в долях кегля. Те же числа стоят в @font-face
 * редактора (ascent-override), поэтому строка на экране и в файле лежит на одном месте.
 */
export const ASCENT = 0.92;
export const DESCENT = 0.24;

/** Базовая линия строки i от верха блока */
export const baseline = (i: number, size: number, leading: number) => i * size * leading + (size * leading - (ASCENT + DESCENT) * size) / 2 + ASCENT * size;

/** Разбить текст на строки по ширине. Одна функция для экрана и для файла: переносы совпадают. */
export function wrapText(text: string, full: number, measure: (s: string) => number, indent = 0): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r/g, '').split('\n')) {
    let line = '';
    // Красная строка отнимает место только у первой строки абзаца
    let width = full - indent;
    // Слова вместе с пробелами после них; дефис тоже разрешает перенос
    for (const word of para.match(/[^\s-]*-+|[^\s-]+\s*|\s+/g) ?? []) {
      if (!line || measure((line + word).trimEnd()) <= width + 0.01) line += word;
      else {
        out.push(line.trimEnd());
        line = word.trimStart();
        width = full;
      }
      // Слово длиннее строки режем по буквам
      while (measure(line.trimEnd()) > width + 0.01 && [...line.trimEnd()].length > 1) {
        const chars = [...line];
        let n = chars.length - 1;
        while (n > 1 && measure(chars.slice(0, n).join('')) > width + 0.01) n--;
        out.push(chars.slice(0, n).join(''));
        line = chars.slice(n).join('');
        width = full;
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** То же, но последняя строка абзаца хранит перенос: её не растягивают по ширине */
export function layLines(text: string, width: number, measure: (s: string) => number, indent = 0): string[] {
  return text.replace(/\r/g, '').split('\n').flatMap((p) => {
    const lines = wrapText(p, width, measure, indent);
    lines[lines.length - 1] += '\n';
    return lines;
  });
}

/** Начинается ли со строки i новый абзац */
export const startsPara = (lines: string[], i: number) => i === 0 || lines[i - 1].endsWith('\n');

/** Пробелы, которые раздвигает выравнивание. Неразрывный среди них: браузер раздвигает и его. */
export const spacesIn = (text: string): number => text.match(/[ \u00a0]/g)?.length ?? 0;

/** Сколько добавить к каждому пробелу, чтобы строка заняла всю ширину */
export function stretchGap(line: string, width: number, natural: number): number {
  return line.endsWith('\n') || !spacesIn(line.trim()) || natural >= width ? 0 : (width - natural) / spacesIn(line);
}

const cache = new Map<string, Promise<Uint8Array>>();

export function fontBytes(file: string): Promise<Uint8Array> {
  let p = cache.get(file);
  if (!p) {
    p = env().asset(`fonts/pdf/${file}`);
    p.catch(() => cache.delete(file));
    cache.set(file, p);
  }
  return p;
}

/** Подобрать наше семейство по имени шрифта из PDF */
export function matchFamily(name: string, flags: { serif?: boolean; mono?: boolean } = {}): string {
  const n = name.toLowerCase();
  if (/courier|mono|consol|menlo|typewriter/.test(n) || flags.mono) return 'courier';
  if (/ptsans|pt sans|pt_sans/.test(n)) return 'ptsans';
  if (/ptserif|pt serif|pt_serif/.test(n)) return 'ptserif';
  if (/arial|helvet|sans|calibri|verdana|tahoma|segoe|roboto|open|inter|carlito|trebuc|gothic|grotesk/.test(n)) return 'arial';
  if (/times|serif|roman|georgia|garamond|cambria|book|palatino|minion|caladea|century|didot|antiqua/.test(n)) return 'times';
  return flags.serif ? 'times' : 'arial';
}
