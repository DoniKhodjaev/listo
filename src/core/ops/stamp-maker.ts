import { t } from '@/i18n';
import { env, UserError } from '../env';
import { FontBook, newPdf, placeForm, savePdf, textWidth, type Face } from '../doc';
import { worn } from '../ink';
import { Painter } from '../painter';
import { mm } from '../pages';
import { withPdfium } from '../pdfium';
import { strokeOutline } from '../shapes';

/** Конструктор печатей и подписей. Результат — вектор: резкий при любом размере и любой печати. */

export interface StampSpec {
  shape: 'round' | 'oval' | 'rect' | 'triangle';
  color: string;
  /** Диаметр или ширина, мм */
  size: number;
  /** Высота для овала и прямоугольника, мм */
  height?: number;
  /** Текст по кругу: внешний и внутренний */
  ring: string;
  ring2?: string;
  /** Строки в середине. Первая строка крупнее, если стоит big */
  center: string;
  big?: boolean;
  /** Сколько колец в рамке */
  border: 1 | 2 | 3;
  /** Знак в середине круга, если нет текста, и разделитель в круговом тексте */
  star: boolean;
  bold: boolean;
  font: string;
  /** Скругление углов прямоугольника, мм */
  radius?: number;
  /** Заливка: белые буквы на цветном поле */
  solid?: boolean;
}

export async function makeStamp(s: StampSpec): Promise<Uint8Array> {
  const doc = await newPdf();
  const book = new FontBook(doc);
  const all = [s.ring, s.ring2 ?? '', s.center].join('');
  const face = await book.cover(await book.face(s.font, { bold: s.bold }), all);
  const W = mm(s.size);
  const H = s.shape === 'round' ? W : s.shape === 'triangle' ? W * 0.9 : mm(s.height ?? s.size * (s.shape === 'oval' ? 0.65 : 0.42));
  const p = new Painter(doc, W, H);
  const lines = s.center.split('\n').map((l) => l.trim());
  while (lines.length && !lines.at(-1)) lines.pop();

  if (s.shape === 'rect') rect(p, s, face, lines, W, H);
  else if (s.shape === 'triangle') triangle(p, s, face, lines, W, H);
  else round(p, s, face, lines, W, H);

  const page = doc.addPage([W, H]);
  placeForm(page, p.toForm(0, true), { x: 0, y: 0, w: W, h: H });
  return savePdf(doc);
}

function round(p: Painter, s: StampSpec, face: Face, lines: string[], W: number, H: number): void {
  const [cx, cy] = [W / 2, H / 2];
  const unit = Math.min(W, H);
  const ratio = { x: W / unit, y: H / unit };
  const oval = (r: number, width: number) => p.ellipse(cx, cy, r * ratio.x, r * ratio.y, { stroke: s.color, lineWidth: width });
  let r = unit / 2;
  const thick = unit * 0.02;
  const thin = unit * 0.006;
  oval(r - thick / 2, thick);
  r -= thick + unit * 0.012;
  if (s.border > 1) {
    oval(r - thin / 2, thin);
    r -= thin + unit * 0.012;
  }
  const ring = (text: string, size: number) => {
    const t = text.trim();
    if (!t) return;
    const height = size * 0.72;
    ringText(p, face, t, cx, cy, (r - unit * 0.008 - height) * 1, size, s.color, ratio, s.star);
    r -= height + unit * 0.03;
  };
  const outer = s.ring.trim();
  if (outer) ring(outer, fitRing(face, outer, r, unit * 0.105, ratio));
  if (s.ring2?.trim()) ring(s.ring2, fitRing(face, s.ring2.trim(), r, unit * 0.078, ratio));
  if (outer || s.ring2?.trim()) {
    oval(r, thin * 1.4);
    r -= thin * 2;
    if (s.border > 2) {
      oval(r - unit * 0.01, thin);
      r -= unit * 0.02;
    }
  }
  if (lines.length) centerText(p, face, lines, cx, cy, r * 1.72 * ratio.x, r * 1.3 * ratio.y, s, (dy) => 2 * r * ratio.x * Math.sqrt(Math.max(0.05, 1 - (dy / (r * ratio.y)) ** 2)) * 0.92);
  else if (s.star) star(p, cx, cy, r * 0.42, s.color);
}

/** Кегль, при котором строка обходит круг не больше одного раза */
function fitRing(face: Face, text: string, r: number, want: number, ratio: { x: number; y: number }): number {
  const length = 2 * Math.PI * (r - want * 0.8) * ((ratio.x + ratio.y) / 2);
  const w = textWidth(face, text + '  ', want);
  return w > length * 0.98 ? (want * length * 0.98) / w : want;
}

/** Буквы по кругу. Короткий текст ложится дугой сверху, длинный обходит всю печать. */
function ringText(p: Painter, face: Face, text: string, cx: number, cy: number, r: number, size: number, color: string, ratio: { x: number; y: number }, withStar: boolean): void {
  const chars = [...text];
  const mean = r * ((ratio.x + ratio.y) / 2);
  const full = 2 * Math.PI * mean;
  const natural = textWidth(face, text, size);
  const wrap = natural > full * 0.62;
  const mark = withStar ? size * 1.5 : size * 0.6;
  // Полный круг: растягиваем промежутки так, чтобы текст сомкнулся у разделителя внизу
  const gap = wrap ? Math.min(size * 0.45, (full - mark - natural) / chars.length) : size * 0.08;
  const total = natural + gap * (chars.length - 1);
  let a = -Math.PI / 2 - total / 2 / mean;
  for (const ch of chars) {
    const w = textWidth(face, ch, size);
    const mid = a + w / 2 / mean;
    const x = cx + r * ratio.x * Math.cos(mid);
    const y = cy + r * ratio.y * Math.sin(mid);
    // У овала буква стоит по нормали к кривой, а не по радиусу
    const turn = Math.atan2(Math.sin(mid) * ratio.x, Math.cos(mid) * ratio.y) + Math.PI / 2;
    if (ch.trim()) p.rotated((turn * 180) / Math.PI, x, y, () => p.text(face, ch, x - w / 2, y, size, { color }));
    a += (w + gap) / mean;
  }
  if (withStar) star(p, cx, cy + (r + size * 0.36) * ratio.y, size * 0.34, color);
}

function star(p: Painter, x: number, y: number, r: number, color: string): void {
  const d = Array.from({ length: 10 }, (_, i) => {
    const a = (-90 + i * 36) * (Math.PI / 180);
    const k = i % 2 ? r * 0.4 : r;
    return `${i ? 'L' : 'M'}${x + k * Math.cos(a)} ${y + k * Math.sin(a)}`;
  }).join('');
  p.path(d + 'Z', { fill: color });
}

function centerText(p: Painter, face: Face, lines: string[], cx: number, cy: number, maxW: number, maxH: number, s: StampSpec, room?: (dy: number) => number, color = s.color): void {
  const weight = (i: number) => (s.big && i === 0 ? 1.7 : 1);
  const units = lines.reduce((t, _, i) => t + weight(i) * 1.18, 0);
  let size = maxH / units;
  // Длинная строка задаёт кегль всем: разнобой в печати смотрится чужеродно
  for (let pass = 0; pass < 3; pass++) {
    let y = -(units * size) / 2;
    lines.forEach((l, i) => {
      const h = size * weight(i) * 1.18;
      const edge = Math.max(Math.abs(y), Math.abs(y + h));
      const w = Math.min(maxW, room ? room(edge * 0.9) : maxW);
      const real = textWidth(face, l, size * weight(i));
      if (real > w) size *= w / real;
      y += h;
    });
  }
  size = Math.min(size, maxH * 0.42);
  let y = cy - (units * size) / 2;
  lines.forEach((l, i) => {
    const k = size * weight(i);
    // «____» превращаем в настоящую линию для записи от руки
    y += k * 1.18;
    p.text(face, l, cx - textWidth(face, l, k) / 2, y - k * 0.32, k, { color });
  });
}

function rect(p: Painter, s: StampSpec, face: Face, lines: string[], W: number, H: number): void {
  const thick = Math.min(W, H) * 0.045;
  const radius = mm(s.radius ?? 0);
  if (s.solid) p.rect(0, 0, W, H, { fill: s.color, radius });
  else {
    p.rect(thick / 2, thick / 2, W - thick, H - thick, { stroke: s.color, lineWidth: thick, radius, join: radius ? 'round' : 'miter' });
    if (s.border > 1) {
      const g = thick * 2;
      p.rect(g, g, W - g * 2, H - g * 2, { stroke: s.color, lineWidth: thick * 0.35, radius: Math.max(0, radius - g * 0.6), join: radius ? 'round' : 'miter' });
    }
  }
  const pad = thick * (s.border > 1 && !s.solid ? 4 : 3);
  centerText(p, face, lines.length ? lines : [' '], W / 2, H / 2, W - pad * 2, H - pad * 2, s, undefined, s.solid ? '#ffffff' : s.color);
}

function triangle(p: Painter, s: StampSpec, face: Face, lines: string[], W: number, H: number): void {
  const t = W * 0.025;
  const tri = (k: number) => `M${W / 2} ${k * 1.9}L${W - k * 1.75} ${H - k}L${k * 1.75} ${H - k}Z`;
  p.path(tri(t), { stroke: s.color, lineWidth: t });
  if (s.border > 1) p.path(tri(t * 2.6), { stroke: s.color, lineWidth: t * 0.35 });
  centerText(p, face, lines.length ? lines : [' '], W / 2, H * 0.71, W * 0.44, H * 0.3, s);
}

/* ------------------------------ Подписи ------------------------------ */

/** Подпись, набранная рукописным шрифтом */
export async function typedSignature(o: { text: string; font: string; color: string; flourish: boolean }): Promise<Uint8Array> {
  const text = o.text.trim();
  if (!text) throw new UserError(t('Напишите фамилию'));
  const doc = await newPdf();
  const book = new FontBook(doc);
  const face = await book.cover(await book.face(o.font), text);
  const size = 48;
  const w = textWidth(face, text, size);
  const [W, H] = [w + size * 1.1, size * 1.9];
  const p = new Painter(doc, W, H);
  p.rotated(-4, W / 2, H / 2, () => {
    p.text(face, text, size * 0.55, size * 1.15, size, { color: o.color, skew: 0.08 });
    if (o.flourish) {
      const pts = Array.from({ length: 26 }, (_, i): [number, number, number] => {
        const t = i / 25;
        return [size * 0.7 + (w - size * 0.2) * t, size * 1.42 + Math.sin(t * Math.PI * 1.15) * size * -0.16 + t * size * 0.06, 0.35 + 0.4 * Math.sin(t * Math.PI)];
      });
      p.path(strokeOutline(pts, 2.4, false), { fill: o.color });
    }
  });
  placeForm(doc.addPage([W, H]), p.toForm(size, true), { x: 0, y: 0, w: W, h: H });
  return savePdf(doc);
}

/** Подпись, нарисованная мышью, пером или пальцем. Точки в пикселях поля: x, y, нажим. */
export async function drawnSignature(o: { strokes: number[][]; width: number; color: string }): Promise<Uint8Array> {
  const pts = o.strokes.map((s) => {
    const out: [number, number, number][] = [];
    for (let i = 0; i + 2 < s.length; i += 3) out.push([s[i], s[i + 1], s[i + 2]]);
    return out;
  }).filter((s) => s.length);
  if (!pts.length) throw new UserError(t('Поле подписи пустое'));
  const xs = pts.flat().map((p) => p[0]);
  const ys = pts.flat().map((p) => p[1]);
  const pad = o.width * 2 + 2;
  const [x0, y0] = [Math.min(...xs) - pad, Math.min(...ys) - pad];
  const k = 0.5; // поле на экране крупнее, чем подпись на бумаге
  const [W, H] = [(Math.max(...xs) + pad - x0) * k, (Math.max(...ys) + pad - y0) * k];
  const doc = await newPdf();
  const p = new Painter(doc, W, H);
  for (const s of pts) p.path(strokeOutline(s.map(([x, y, z]) => [(x - x0) * k, (y - y0) * k, z]), o.width * k, false), { fill: o.color });
  placeForm(doc.addPage([W, H]), p.toForm(0, true), { x: 0, y: 0, w: W, h: H });
  return savePdf(doc);
}

/* ------------------------------ Живой оттиск ------------------------------ */

/** Настоящая печать ложится неровно: где-то краска гуще, где-то пропала */
export async function wornStamp(pdf: Uint8Array, o: { strength: number; seed: number; dpi?: number }): Promise<{ png: Uint8Array; width: number; height: number }> {
  const r = await withPdfium({ name: t('печать'), bytes: pdf }, (d) => {
    const { width } = d.page(0);
    return d.render(0, Math.min((o.dpi ?? 450) / 72, 2200 / width), { transparent: true });
  });
  const out = worn(r, o.strength, o.seed);
  return { png: await env().encodeImage(out, 'image/png'), width: out.width, height: out.height };
}
