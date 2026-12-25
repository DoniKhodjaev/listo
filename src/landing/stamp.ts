import { worn } from '@/core/ink';

/** Круглая печать для сайта: те же пропорции, что в конструкторе печатей, но рисует её сам браузер */
export interface Spec {
  ring: string;
  ring2: string;
  center: string;
  color: string;
}

const FONT = "Arial, 'Liberation Sans', Helvetica, sans-serif";
const U = 1000;

const pen = document.createElement('canvas').getContext('2d')!;
pen.font = `700 100px ${FONT}`;
const width = (t: string, size: number) => (pen.measureText(t).width * size) / 100;
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export function stampSvg(s: Spec, px: number): string {
  const c = U / 2;
  let out = '';
  const letter = (t: string, x: number, y: number, size: number, turn = 0) => {
    out += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size.toFixed(1)}" text-anchor="middle"${turn ? ` transform="rotate(${turn.toFixed(2)} ${x.toFixed(1)} ${y.toFixed(1)})"` : ''}>${esc(t)}</text>`;
  };
  const circle = (r: number, w: number) => { out += `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${w}"/>`; };
  const star = (y: number, r: number) => {
    const d = Array.from({ length: 10 }, (_, i) => {
      const a = (-90 + i * 36) * (Math.PI / 180);
      const k = i % 2 ? r * 0.4 : r;
      return `${i ? 'L' : 'M'}${(c + k * Math.cos(a)).toFixed(1)} ${(y + k * Math.sin(a)).toFixed(1)}`;
    }).join('');
    out += `<path d="${d}Z"/>`;
  };

  let r = c;
  const thick = U * 0.02;
  const thin = U * 0.006;
  circle(r - thick / 2, thick);
  r -= thick + U * 0.012;
  circle(r - thin / 2, thin);
  r -= thin + U * 0.012;
  const ring = (text: string, want: number) => {
    const t = text.trim().toUpperCase();
    if (!t) return;
    // Кегль, при котором строка обходит круг не больше одного раза
    const length = 2 * Math.PI * (r - want * 0.8);
    const w = width(t + '  ', want);
    const size = w > length * 0.98 ? (want * length * 0.98) / w : want;
    const at = r - U * 0.008 - size * 0.72;
    const full = 2 * Math.PI * at;
    const natural = width(t, size);
    const wrap = natural > full * 0.62;
    const chars = [...t];
    const gap = wrap ? Math.min(size * 0.45, (full - size * 1.5 - natural) / chars.length) : size * 0.08;
    let a = -Math.PI / 2 - (natural + gap * (chars.length - 1)) / 2 / at;
    for (const ch of chars) {
      const cw = width(ch, size);
      const mid = a + cw / 2 / at;
      if (ch.trim()) letter(ch, c + at * Math.cos(mid), c + at * Math.sin(mid), size, (mid * 180) / Math.PI + 90);
      a += (cw + gap) / at;
    }
    star(c + at + size * 0.36, size * 0.34);
    r -= size * 0.72 + U * 0.03;
  };
  ring(s.ring, U * 0.105);
  ring(s.ring2, U * 0.078);
  if (s.ring.trim() || s.ring2.trim()) {
    circle(r, thin * 1.4);
    r -= thin * 2;
  }
  const lines = s.center.trim().split(/\s*\n\s*/).filter(Boolean);
  if (lines.length) {
    let size = Math.min((r * 1.3) / lines.length / 1.18, r * 0.55);
    for (const l of lines) size = Math.min(size, (size * r * 1.62) / width(l, size));
    lines.forEach((l, i) => letter(l, c, c + size * (0.36 + 1.18 * (i - (lines.length - 1) / 2)), size));
  } else star(c, r * 0.42);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${U} ${U}"><g fill="${s.color}" font-family="${FONT}" font-weight="700">${out}</g></svg>`;
}

/** Оттиск с живой неровной краской. Возвращает адрес картинки. */
export async function imprint(s: Spec, px: number, wear = 0.32, seed = 11): Promise<string> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stampSvg(s, px))}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, px, px);
  const r = worn(g.getImageData(0, 0, px, px), wear, seed);
  g.putImageData(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, px, px), 0, 0);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  return URL.createObjectURL(blob!);
}
