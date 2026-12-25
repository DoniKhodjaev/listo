import { PDFContext, PDFDict, PDFName, PDFNumber, PDFObjectParser, PDFParser, PDFRawStream, PDFRef, decodePDFRawStream } from '@cantoo/pdf-lib';

/** Поправки к тому, как pdf-lib читает файл. Достаточно подключить этот файл один раз. */

/**
 * LaTeX, FOP и другие программы записывают длину потока отдельным объектом. pdf-lib тогда ищет конец потока
 * по слову endstream: это долго, а вместе с переводом строки он может срезать последний байт картинки или шрифта.
 * Поэтому длины находим сами, и поток читается ровно таким, каким записан.
 */

interface Parser {
  bytes: { bytes: Uint8Array; offset(): number };
  parseDict(ref?: PDFRef): PDFDict;
  findEndOfStreamFallback(at: unknown): number;
}

const CR = 13;
const LF = 10;
const LENGTH = PDFName.of('Length');
const blank = (c: number) => c === 32 || c === CR || c === LF || c === 9 || c === 0 || c === 12;
const digit = (c: number) => c >= 48 && c <= 57;
const known = new WeakMap<Uint8Array, Map<number, number>>();

/** Все объекты файла, где записано одно целое число: «12 0 obj 345 endobj» */
function numbers(b: Uint8Array): Map<number, number> {
  let out = known.get(b);
  if (out) return out;
  known.set(b, (out = new Map()));
  for (let i = b.indexOf(0x6a); i >= 0; i = b.indexOf(0x6a, i + 1)) {
    if (b[i - 1] !== 0x62 || b[i - 2] !== 0x6f || !blank(b[i - 3])) continue;
    let p = i + 1;
    while (blank(b[p])) p++;
    let value = 0;
    const from = p;
    for (; digit(b[p]); p++) value = value * 10 + b[p] - 48;
    if (p === from) continue;
    while (blank(b[p])) p++;
    if (b[p] !== 0x65 || b[p + 1] !== 0x6e || b[p + 2] !== 0x64 || b[p + 3] !== 0x6f) continue;
    // Назад от obj: номер версии, потом номер объекта
    let q = i - 3;
    while (blank(b[q])) q--;
    while (digit(b[q])) q--;
    while (blank(b[q])) q--;
    let id = 0;
    for (let k = 1; digit(b[q]); k *= 10, q--) id += (b[q] - 48) * k;
    if (id) out.set(id, value);
  }
  return out;
}

const HEAD = new TextEncoder().encode('%PDF-1.7\n');
/** По первой строке PDF узнают все программы. Если начало файла пропало, читаем с первого целого объекта. */
export function headed(b: Uint8Array): Uint8Array {
  if (String.fromCharCode(...b.subarray(0, 1024)).includes('%PDF-')) return b;
  let from = 0;
  for (let i = b.indexOf(0x6a); i >= 0; i = b.indexOf(0x6a, i + 1)) {
    if (b[i - 1] !== 0x62 || b[i - 2] !== 0x6f || !blank(b[i - 3])) continue;
    let q = i - 3;
    while (blank(b[q])) q--;
    const version = q;
    while (digit(b[q])) q--;
    if (q === version || !blank(b[q])) continue;
    while (blank(b[q])) q--;
    const number = q;
    while (digit(b[q])) q--;
    if (q === number) continue;
    from = q + 1;
    break;
  }
  const out = new Uint8Array(HEAD.length + b.length - from);
  out.set(HEAD);
  out.set(b.subarray(from), HEAD.length);
  return out;
}

const parser = PDFObjectParser.prototype as unknown as Parser;
const { parseDict, findEndOfStreamFallback } = parser;

parser.parseDict = function (ref) {
  const dict = parseDict.call(this, ref);
  const length = dict.get(LENGTH);
  const n = length instanceof PDFRef ? numbers(this.bytes.bytes).get(length.objectNumber) : undefined;
  if (n !== undefined) dict.set(LENGTH, PDFNumber.of(n));
  return dict;
};

parser.findEndOfStreamFallback = function (at) {
  const { bytes } = this.bytes;
  const start = this.bytes.offset();
  const end = findEndOfStreamFallback.call(this, at);
  // Поток начат строкой без \r. Значит, и \r перед последним \n принадлежит данным.
  return bytes[end] === CR && bytes[end + 1] === LF && bytes[start - 2] !== CR ? end + 1 : end;
};

/** Обрывок таблицы ссылок или последней записи не повод бросать весь файл: ищем дальше следующий объект */
const file = PDFParser.prototype as unknown as Record<string, (this: { bytes: { offset(): number; moveTo(at: number): void } }) => unknown>;
for (const step of ['tryToParseInvalidIndirectObject', 'maybeParseCrossRefSection', 'maybeParseTrailerDict', 'maybeParseTrailer']) {
  const read = file[step];
  file[step] = function () {
    const at = this.bytes.offset();
    try {
      return read.call(this);
    } catch {
      this.bytes.moveTo(at + 1);
    }
  };
}

interface Inflate {
  buffer: Uint8Array;
  bufferLength: number;
  eof: boolean;
  readBlock(): void;
}

/** Повреждённый поток читаем до места поломки, как это делают просмотрщики, а не отказываемся от него целиком */
const empty = PDFRawStream.of(PDFContext.create().obj({ Filter: 'FlateDecode' }), new Uint8Array([0x78, 0x9c, 3, 0]));
const inflate = Object.getPrototypeOf(decodePDFRawStream(empty)) as Inflate;
const { readBlock } = inflate;

inflate.readBlock = function () {
  try {
    readBlock.call(this);
  } catch {
    this.eof = true;
    // Сколько успело распаковаться, движок не говорит, но дальше в буфере одни нули
    let end = this.buffer.length;
    while (end > this.bufferLength && !this.buffer[end - 1]) end--;
    this.bufferLength = end;
  }
};
