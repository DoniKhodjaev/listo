import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { withPdfium } from './pdfium';

/**
 * Цветовые профили для архивного PDF. Типографские цвета (CMYK) без профиля каждая программа показывает по-своему, и PDF/A
 * это запрещает. Готовые профили CMYK большие или несвободные, поэтому делаем свой: спрашиваем у PDFium, каким он видит
 * каждый цвет, и записываем ответы в таблицу. На экране документ после этого выглядит как прежде.
 */

const GRID = 9;

class Bytes {
  private parts: number[] = [];
  get size() { return this.parts.length; }
  u8(...v: number[]) { this.parts.push(...v.map((x) => x & 255)); return this; }
  u16(v: number) { return this.u8(v >> 8, v); }
  u32(v: number) { return this.u8(v >>> 24, v >>> 16, v >>> 8, v); }
  fixed(v: number) { return this.u32(Math.round(v * 65536)); }
  text(s: string) { return this.u8(...[...s].map((c) => c.charCodeAt(0))); }
  zeros(n: number) { for (let i = 0; i < n; i++) this.parts.push(0); return this; }
  join(b: Bytes) { for (const x of b.parts) this.parts.push(x); return this; }
  done() { return Uint8Array.from(this.parts); }
}

const D50 = [0.9642, 1, 0.8249];

/** Из цвета экрана в Lab с белым D50, как его хранит профиль */
function lab(r: number, g: number, b: number): [number, number, number] {
  const [x, y, z] = [r, g, b].map((v) => (v /= 255) && (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const f = [
    (0.4360747 * x + 0.3850649 * y + 0.1430804 * z) / D50[0],
    0.2225045 * x + 0.7168786 * y + 0.0606169 * z,
    (0.0139322 * x + 0.0971045 * y + 0.7141733 * z) / D50[2],
  ].map((t) => (t > 216 / 24389 ? Math.cbrt(t) : (t * 24389 / 27 + 16) / 116));
  return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
}

function build(tags: [string, Bytes][]): Uint8Array {
  const head = new Bytes().zeros(4).zeros(4).u32(0x02400000).text('scnr').text('CMYK').text('Lab ');
  for (const v of [2026, 1, 1, 0, 0, 0]) head.u16(v);
  head.text('acsp').zeros(28).fixed(D50[0]).fixed(D50[1]).fixed(D50[2]).zeros(48);
  let at = 128 + 4 + tags.length * 12;
  const table = new Bytes().u32(tags.length);
  const body = new Bytes();
  for (const [name, b] of tags) {
    table.text(name).u32(at).u32(b.size);
    body.join(b).zeros(-b.size & 3);
    at += b.size + (-b.size & 3);
  }
  const all = head.join(table).join(body).done();
  new DataView(all.buffer).setUint32(0, all.length);
  return all;
}

let made: Promise<Uint8Array> | null = null;

export function cmykProfile(): Promise<Uint8Array> {
  return (made ??= (async () => {
    // Лист, где по клетке на каждое сочетание четырёх красок
    const step = Array.from({ length: GRID }, (_, i) => i / (GRID - 1));
    const side = GRID * GRID;
    const doc = await PDFDocument.create({ updateMetadata: false });
    const page = doc.addPage([side * 2, side * 2]);
    const ops: string[] = [];
    let n = 0;
    for (const c of step) for (const m of step) for (const y of step) for (const k of step) ops.push(`${c} ${m} ${y} ${k} k ${(n % side) * 2} ${Math.floor(n++ / side) * 2} 2 2 re f`);
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(ops.join('\n'))));
    const r = await withPdfium({ name: 'cmyk', bytes: await doc.save({ addDefaultPage: false }) }, (d) => d.render(0, 1));

    const lut = new Bytes().text('mft2').zeros(4).u8(4, 3, GRID, 0);
    for (const v of [1, 0, 0, 0, 1, 0, 0, 0, 1]) lut.fixed(v);
    lut.u16(2).u16(2);
    for (let i = 0; i < 4; i++) lut.u16(0).u16(65535);
    for (let i = 0; i < n; i++) {
      const p = ((r.height - 1 - (Math.floor(i / side) * 2 + 1)) * r.width + (i % side) * 2 + 1) * 4;
      const [l, a, b] = lab(r.data[p], r.data[p + 1], r.data[p + 2]);
      for (const v of [l * 652.8, (a + 128) * 256, (b + 128) * 256]) lut.u16(Math.max(0, Math.min(65535, Math.round(v))));
    }
    for (let i = 0; i < 3; i++) lut.u16(0).u16(65535);

    const title = 'Ottisk CMYK as on screen';
    const white = new Bytes().text('XYZ ').zeros(4);
    for (const v of D50) white.fixed(v);
    return build([
      ['desc', new Bytes().text('desc').zeros(4).u32(title.length + 1).text(title).zeros(1 + 4 + 4 + 2 + 1 + 67)],
      ['cprt', new Bytes().text('text').zeros(4).text('No copyright, use freely').zeros(1)],
      ['wtpt', white],
      ['A2B0', lut],
    ]);
  })());
}
