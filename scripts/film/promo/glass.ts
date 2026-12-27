// Вещи этого ролика: лист с загнутым углом, стеклянная панель и окно программы. Всё стоит в одном пространстве с перспективой.
import { clamp, Clip, el, mix, svg } from '../kit';

export type Size = [w: number, h: number];
/** Середина кадра — ноль. z ближе к зрителю больше, углы в градусах, blur в точках экрана */
export interface Place { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; s?: number; o?: number; blur?: number }
export function place(e: HTMLElement, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1, o = 1, blur = 0 }: Place): void {
  const on = o > 0.002 && s > 0.0005;
  e.style.visibility = on ? '' : 'hidden';
  if (!on) return;
  e.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(3)}px, ${y.toFixed(3)}px, ${z.toFixed(3)}px) rotateX(${rx.toFixed(4)}deg) rotateY(${ry.toFixed(4)}deg) rotateZ(${rz.toFixed(4)}deg) scale(${s.toFixed(5)})`;
  e.style.opacity = o >= 0.999 ? '' : clamp(o).toFixed(4);
  e.style.filter = blur > 0.15 ? `blur(${blur.toFixed(2)}px)` : '';
}
/** Промежуточное положение между двумя */
export const between = (a: Place, b: Place, k: number): Place => {
  const c: Place = {};
  for (const n of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Place>) {
    const plain = n === 's' || n === 'o' ? 1 : 0;
    c[n] = mix(a[n] ?? plain, b[n] ?? plain, k);
  }
  return c;
};

/** Пространство: у всего, что внутри, общая точка схода */
export function space(root: HTMLElement, depth = 2400): HTMLElement {
  const s = el(root, 'div.space');
  s.style.perspective = `${depth}px`;
  return s;
}
/** Группа вещей, которая движется целиком и не сплющивает своих по глубине */
export const group = (to: HTMLElement): HTMLElement => el(to, 'div.group');

export const PAGE = '/media/takes/paper-en/page.png';
/** Лист с загнутым углом, как на логотипе. w — ширина, рисунок страницы внутри */
export function sheet(to: HTMLElement, w: number, o: { page?: string; chip?: boolean; ratio?: number; fold?: boolean } = {}): HTMLElement {
  const { page = PAGE, chip = true, ratio = 1.29, fold = true } = o;
  const s = el(to, `div.sheet${fold ? '.fold' : ''}`);
  Object.assign(s.style, { width: `${w}px`, height: `${w * ratio}px` });
  s.style.setProperty('--w', `${w}px`);
  const face = el(s, 'div.sheet-face');
  const art = el(face, 'div.sheet-art');
  art.style.backgroundImage = `url(${page})`;
  if (fold) el(s, 'div.sheet-fold');
  if (chip) el(s, 'div.sheet-chip', 'PDF');
  return s;
}

/** Стеклянная панель */
export function glass(to: HTMLElement, [w, h]: Size, name = '', r = 34): HTMLElement {
  const g = el(to, `div.glass${name && `.${name}`}`);
  Object.assign(g.style, { width: `${w}px`, height: `${h}px`, borderRadius: `${r}px` });
  return g;
}

/** Окно программы, снятое по кадрам. Размер окна в точках сцены — w */
export class App {
  readonly box: HTMLElement;
  readonly scale: number;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private hand: SVGSVGElement;
  private constructor(to: HTMLElement, readonly clip: Clip, w: number, name: string) {
    const [cw, ch] = clip.take.size;
    this.scale = w / cw;
    this.box = el(to, `div.app${name && `.${name}`}`);
    Object.assign(this.box.style, { width: `${w}px`, height: `${ch * this.scale}px`, borderRadius: `${15 * this.scale}px` });
    this.canvas = el<HTMLCanvasElement>(this.box, 'canvas');
    this.g = this.canvas.getContext('2d')!;
    this.hand = pointer(this.box, 30 * this.scale);
  }
  static async open(to: HTMLElement, take: string, w: number, name = ''): Promise<App> { return new App(to, await Clip.open(take), w, name); }
  /** Кадр съёмки. zoom — во сколько раз окно крупнее своих точек на экране: по нему выбирается чёткость */
  async show(frame: number, zoom = 1, hand = 1): Promise<void> {
    const { size: [w, h], frames } = this.clip.take;
    const f = clamp(frame, 0, frames.length - 1);
    const [a, b] = [frames[Math.floor(f)], frames[Math.min(frames.length - 1, Math.floor(f) + 1)]];
    const bmp = await this.clip.shot(a[0]);
    const q = clamp(Math.ceil(this.scale * zoom * 1.1 * 8) / 8, 0.75, 2.5);
    const [cw, ch] = [Math.round(w * q), Math.round(h * q)];
    if (this.canvas.width !== cw) [this.canvas.width, this.canvas.height] = [cw, ch];
    this.g.imageSmoothingQuality = 'high';
    this.g.drawImage(bmp, 0, 0, cw, ch);
    const k = f - Math.floor(f);
    const held = mix(a[3], b[3], k);
    this.hand.style.transform = `translate(${mix(a[1], b[1], k) * this.scale}px, ${mix(a[2], b[2], k) * this.scale}px) scale(${1 - held * 0.16})`;
    this.hand.style.opacity = String(hand);
  }
  /** Точка окна в точках сцены от середины окна */
  spot(x: number, y: number): [number, number] {
    const [w, h] = this.clip.take.size;
    return [(x - w / 2) * this.scale, (y - h / 2) * this.scale];
  }
}

/** Стрелка мыши: остриё в точке. Синяя, чтобы не терялась на белой бумаге */
export function pointer(to: HTMLElement, size: number): SVGSVGElement {
  const a = svg(to, `<svg class="pointer" viewBox="-3 -3 26 28" width="${size * 1.18}" height="${size * 1.27}"><path d="M1.700 1.200 18.600 8.300a1.300 1.300 0 0 1-.1 2.440l-6.700 2.260a1.300 1.300 0 0 0-.82.830L8.800 20.500a1.300 1.300 0 0 1-2.440.080L.05 2.850A1.300 1.300 0 0 1 1.700 1.200z" fill="#0b1220" stroke="#fff" stroke-width="1.9" stroke-linejoin="round"/></svg>`);
  Object.assign(a.style, { marginLeft: `${-size * 0.17}px`, marginTop: `${-size * 0.17}px`, transformOrigin: `${size * 0.17}px ${size * 0.17}px` });
  return a;
}

/** Сделать край кадра мягким, как у объектива с малой глубиной: сверху и снизу всё расплывается */
export function haze(root: HTMLElement, o: { top?: number; bottom?: number; left?: number; right?: number; blur?: number } = {}): HTMLElement[] {
  const { blur = 14 } = o;
  const made: HTMLElement[] = [];
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const size = o[side];
    if (!size) continue;
    // Три слоя один за другим: размытие нарастает к краю, а не включается ступенькой
    for (const [k, part] of [1, 0.66, 0.36].entries()) {
      const h = el(root, `div.haze.${side}`);
      h.style.setProperty('--n', `${size * part}px`);
      h.style.backdropFilter = `blur(${(blur * [0.25, 0.5, 1][k]).toFixed(1)}px)`;
      made.push(h);
    }
  }
  return made;
}
