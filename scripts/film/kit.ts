// Из чего собран ролик: время, движение, надписи и окно программы, снятое по кадрам.
// Кадр зависит только от времени, поэтому ролик можно рисовать кусками в любом порядке.
import type { Desk } from './synth';

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/** Какая доля отрезка от a до b уже прошла */
export const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export type Curve = (k: number) => number;
export const line: Curve = (k) => k;
export const out: Curve = (k) => 1 - (1 - k) ** 4;
export const into: Curve = (k) => k ** 4;
export const both: Curve = (k) => (k < 0.5 ? 8 * k ** 4 : 1 - (-2 * k + 2) ** 4 / 2);
/** Появление с отскоком: t — секунды с начала */
export const pop = (t: number, hz = 2.4, damp = 9) => (t <= 0 ? 0 : 1 - Math.exp(-damp * t) * Math.cos(2 * Math.PI * hz * t));

/** Время для цифр: число держится hold кадров и не двоится, когда кадр складывается из нескольких мгновений */
export const tick = (t: number, hold = 2) => (Math.floor((t * 60 + 0.5) / hold) * hold) / 60;

export type Key<T> = [time: number, value: T, curve?: Curve];
/** Значение на дорожке из опорных точек. Кривая относится к отрезку, который в эту точку приходит */
export function track<T extends number | number[]>(t: number, keys: Key<T>[]): T {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, b, curve = both] = keys[i];
    if (t > t1) continue;
    const [t0, a] = keys[i - 1];
    const k = curve(seg(t, t0, t1));
    return (Array.isArray(a) ? a.map((v, n) => mix(v, (b as number[])[n], k)) : mix(a as number, b as number, k)) as T;
  }
  return keys.at(-1)![1];
}

/** Случайность, одинаковая от съёмки к съёмке */
export function dice(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** el(куда, 'div.имя.ещё', 'текст') */
export function el<T extends HTMLElement = HTMLElement>(to: Element, what: string, text = ''): T {
  const [tag, ...names] = what.split('.');
  const e = document.createElement(tag || 'div') as unknown as T;
  e.className = names.join(' ');
  if (text) e.textContent = text;
  to.append(e);
  return e;
}
export function svg(to: Element, markup: string): SVGSVGElement {
  to.insertAdjacentHTML('beforeend', markup);
  return to.lastElementChild as SVGSVGElement;
}

interface Pose { x?: number; y?: number; s?: number; r?: number; o?: number; sx?: number; sy?: number }
/** Поставить элемент: сдвиг, поворот, размер, прозрачность */
export function pose(e: HTMLElement | SVGElement, { x = 0, y = 0, s = 1, r = 0, o = 1, sx = 1, sy = 1 }: Pose): void {
  e.style.transform = `translate(${x}px, ${y}px) rotate(${r}deg) scale(${s * sx}, ${s * sy})`;
  e.style.opacity = String(clamp(o));
}

/** Крупная надпись: каждое слово само по себе, чтобы ими можно было двигать */
export class Words {
  readonly box: HTMLElement;
  readonly lines: HTMLElement[];
  readonly words: HTMLElement[];
  constructor(to: HTMLElement, lines: string[], name = '') {
    this.box = el(to, `div.say${name && `.${name}`}`);
    this.lines = lines.map((text) => {
      const l = el(this.box, 'div.say-line');
      text.split(' ').forEach((w, i) => { if (i) l.append(' '); el(el(l, 'span.say-mask'), 'span.say-word', w); });
      return l;
    });
    this.words = [...this.box.querySelectorAll<HTMLElement>('.say-word')];
  }
  /** Слова поднимаются из-под строки одно за другим */
  rise(t: number, step = 0.06, long = 0.42): void {
    this.words.forEach((w, i) => { w.style.transform = `translateY(${(1 - out(seg(t, i * step, i * step + long))) * 115}%)`; });
  }
}

/* ---------- Окно программы ---------- */

interface TakeFile { size: [number, number]; frames: [shot: number, x: number, y: number, held: number][]; marks: Record<string, number> }

export class Clip {
  private near = new Map<number, Promise<ImageBitmap>>();
  private constructor(readonly name: string, readonly take: TakeFile) {}
  static async open(name: string): Promise<Clip> {
    return new Clip(name, await (await fetch(`/media/takes/${name}/take.json`)).json());
  }
  get length(): number { return this.take.frames.length; }
  mark(name: string): number {
    const m = this.take.marks[name];
    if (m == null) throw new Error(`В сцене ${this.name} нет отметки ${name}`);
    return m;
  }
  /** Снимок окна. Держим только соседние: целая сцена не поместится в память */
  shot(n: number): Promise<ImageBitmap> {
    let p = this.near.get(n);
    if (p) return p;
    p = fetch(`/media/takes/${this.name}/${String(n).padStart(4, '0')}.jpg`).then((r) => r.blob()).then((b) => createImageBitmap(b));
    this.near.set(n, p);
    if (this.near.size > 4) {
      const [old, bmp] = this.near.entries().next().value!;
      this.near.delete(old);
      void bmp.then((b) => b.close());
    }
    return p;
  }
}

const ARROW = '<svg class="arrow" viewBox="-2 -2 18 25" width="54" height="75"><path d="M0 0v17.2l4.1-3.9 2.7 6.3 2.9-1.2L7 12.2h5.6z" fill="#000" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/></svg>';

/** Стрелка мыши: остриё точно в точке, при нажатии чуть меньше */
export function arrow(to: HTMLElement): (x: number, y: number, held?: number, o?: number) => void {
  const a = svg(to, ARROW);
  return (x, y, held = 0, o = 1) => { a.style.transform = `translate(${x - 6}px, ${y - 6}px) scale(${1 - held * 0.14})`; a.style.opacity = String(o); };
}

/** Камера: какая точка окна стоит в середине кадра и во сколько раз она крупнее */
export type Camera = [x: number, y: number, zoom: number];

export class Screen {
  private canvas: HTMLCanvasElement;
  private shade: HTMLElement;
  private point: ReturnType<typeof arrow>;
  private touch?: HTMLElement;
  private g: CanvasRenderingContext2D;
  constructor(to: HTMLElement, readonly clip: Clip, private o: { radius?: number; finger?: boolean; size: [number, number] }) {
    this.shade = el(to, 'div.shade');
    this.canvas = el<HTMLCanvasElement>(to, 'canvas.screen');
    [this.canvas.width, this.canvas.height] = o.size;
    this.g = this.canvas.getContext('2d')!;
    if (o.finger) this.touch = el(to, 'div.touch');
    this.point = arrow(to);
  }
  /** Нарисовать кадр сцены. Возвращает, где на экране оказалась точка окна */
  async show(frame: number, [cx, cy, z]: Camera, mid: [number, number] = [this.o.size[0] / 2, this.o.size[1] / 2], hand = 1): Promise<(x: number, y: number) => [number, number]> {
    const { size: [w, h], frames } = this.clip.take;
    const f = clamp(frame, 0, frames.length - 1);
    const [a, b] = [frames[Math.floor(f)], frames[Math.min(frames.length - 1, Math.floor(f) + 1)]];
    const bmp = await this.clip.shot(a[0]);
    const place = (x: number, y: number): [number, number] => [mid[0] + (x - cx) * z, mid[1] + (y - cy) * z];
    const [left, top] = place(0, 0);
    const g = this.g;
    const [W, H] = this.o.size;
    const round = (this.o.radius ?? 12) * z;
    g.clearRect(0, 0, W, H);
    g.save();
    g.beginPath();
    g.roundRect(left, top, w * z, h * z, round);
    g.clip();
    // Рисуем только то, что попало в кадр: так быстрее и точнее
    const k = bmp.width / w;
    const [x0, y0] = [Math.max(0, -left / z - 1), Math.max(0, -top / z - 1)];
    const [x1, y1] = [Math.min(w, (W - left) / z + 1), Math.min(h, (H - top) / z + 1)];
    g.imageSmoothingQuality = 'high';
    if (x1 > x0 && y1 > y0) g.drawImage(bmp, x0 * k, y0 * k, (x1 - x0) * k, (y1 - y0) * k, left + x0 * z, top + y0 * z, (x1 - x0) * z, (y1 - y0) * z);
    g.restore();
    Object.assign(this.shade.style, { left: `${left}px`, top: `${top}px`, width: `${w * z}px`, height: `${h * z}px`, borderRadius: `${round}px` });
    const part = f - Math.floor(f);
    const [px, py] = place(mix(a[1], b[1], part), mix(a[2], b[2], part));
    if (this.touch) {
      this.point(-200, -200);
      pose(this.touch, { x: px, y: py, s: a[3] ? 1 : 1.35, o: a[3] ? hand : 0 });
    } else this.point(px, py, a[3], hand);
    return place;
  }
}

let logos = 0;
/** Логотип. У каждого свой номер заливки: по чужому номеру браузер найдёт заливку в скрытой сцене и ничего не нарисует */
export const logo = (to: HTMLElement, size: number) => {
  const mark = svg(to, LOGO.replaceAll('#', `tile-${++logos}`));
  Object.assign(mark.style, { width: `${size}px`, height: `${size}px`, transformOrigin: '50% 50%' });
  return mark;
};
/** Сам знак, без плитки: на синем */
export const mark = (to: HTMLElement, size: number) => svg(to, `<svg class="logo" viewBox="0 0 32 32" width="${size}" height="${size}">${MARK}</svg>`);
const MARK = '<path fill="white" fill-rule="evenodd" d="M16 5.800h4.300l5.900 5.900V16A10.200 10.200 0 1 1 16 5.800zm0 5.500a4.700 4.700 0 1 0 0 9.400 4.700 4.700 0 0 0 0-9.400z"/><path fill="rgb(156 201 255)" d="M20.300 5.800l5.900 5.900h-4.100a1.800 1.800 0 0 1-1.800-1.800z"/>';
const LOGO = '<svg class="logo" viewBox="0 0 32 32"><defs><linearGradient id="#" x1="0" y1="0" x2="0" y2="1"><stop stop-color="rgb(58 155 255)"/><stop offset="1" stop-color="rgb(0 98 224)"/></linearGradient></defs><rect width="32" height="32" rx="8.4" fill="url(&num;#)"/>' + MARK + '</svg>';

/* ---------- Ролик ---------- */

/** Звук привязан ко времени ролика: что звучит и когда */
export interface Cue { at: number; what: string; gain?: number; pan?: number; long?: number; pitch?: number }
export interface Scene {
  from: number;
  to: number;
  /** Собрать сцену и вернуть, что она показывает в свою секунду t */
  make(root: HTMLElement): Promise<(t: number) => unknown> | ((t: number) => unknown);
}
/** Готовые записи: talks — когда говорят, tone — где у музыки срезан верх, парами «секунда, герцы». Ролик с ними выходит дважды: с одной музыкой и с голосом */
export interface Tracks { music: string; voice: string; talks: [from: number, to: number][]; tone?: [at: number, hz: number][] }
/** cover — секунда, кадр которой станет обложкой. У коротких роликов обложку рисует stills.ts */
/** swift — где движение быстрое и кадр смазывается, lines — субтитры */
export interface Film { size: [number, number]; long: number; cover?: number; scenes: Scene[]; cues: Cue[]; music: (d: Desk) => void; tracks?: Tracks; swift?: [from: number, to: number][]; lines?: [from: number, to: number, text: string][] }
