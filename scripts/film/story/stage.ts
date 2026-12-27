// Общее для всех сцен длинного ролика: реквизит, надписи и то, как сцена устроена.
import { Group, Quaternion, Vector3, type Mesh, type Texture } from 'three';
import { SIGNATURES } from '../../shots/signature';
import { clamp, el, out, pop, seg, Words, type Clip, type Cue } from '../kit';
import { DEED } from './deed';
import { drawn, picture, type Box } from './sheet';
import { place, type Panel } from './things';
import { framed, type Look, type Shot, type V3, type World } from './world';

export type Lang = 'ru' | 'en';
interface Word { text: string; x: number; y: number; w: number; h: number; by: number; size: number; bold: boolean }

export interface Props {
  world: World;
  size: [number, number];
  tall: boolean;
  lang: Lang;
  page: Texture;
  photo: Texture;
  leaves: Texture;
  pen: Texture;
  seal: Texture;
  /** Чем рисовать на странице: одно и то же для всех договоров в ролике */
  ink: { map: Texture; pen: Texture; seal: Texture };
  deed: {
    size: [number, number];
    words: Word[];
    /** Рамка слов подряд, в долях страницы. pad — на сколько пунктов шире */
    find(text: string, nth?: number, pad?: [number, number]): Box;
    word(text: string, nth?: number): Word;
    /** Росчерк в долях страницы */
    sign: Box;
    seal: { x: number; y: number; angle: number };
  };
  /** Перо по росчерку: где остриё в доле k и касается ли бумаги */
  stroke(k: number): { x: number; y: number; down: boolean };
  /** Одно из двух: для широкого кадра и для высокого */
  by<T>(wide: T, tall: T): T;
}

/** Росчерк по времени: в красном — чернила, в зелёном — когда их провели */
function handwriting(): { map: Texture; at: (k: number) => { x: number; y: number; down: boolean } } {
  const strokes = SIGNATURES.anna;
  const path: { x: number; y: number; t: number; down: boolean }[] = [];
  let t = 0;
  strokes.forEach((s, n) => s.forEach(([x, y], i) => {
    const last = path.at(-1);
    if (last) t += Math.hypot(x - last.x, y - last.y) * (i ? 1 : 0.5) + (i || !n ? 0 : 10);
    path.push({ x, y, t, down: i > 0 });
  }));
  for (const p of path) p.t /= t;
  const k = 5;
  const map = drawn(300 * k, 124 * k, (g) => {
    g.lineCap = g.lineJoin = 'round';
    // Где линии пересекаются, видна та, что проведена раньше: иначе в ней была бы дырка, пока не дошла очередь до второй
    g.globalCompositeOperation = 'destination-over';
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      if (!b.down) continue;
      const fast = Math.hypot(b.x - a.x, b.y - a.y);
      g.strokeStyle = `rgb(255 ${Math.round(4 + b.t * 250)} 0)`;
      g.lineWidth = k * clamp(3.9 - fast * 0.22, 2.1, 3.7);
      g.beginPath();
      g.moveTo(a.x * k, a.y * k);
      g.lineTo(b.x * k, b.y * k);
      g.stroke();
    }
    g.fillStyle = '#000';
    g.fillRect(0, 0, 300 * k, 124 * k);
  }, false);
  return {
    map, at(k) {
      const i = path.findIndex((p) => p.t >= k);
      if (i <= 0) return { ...path[i < 0 ? path.length - 1 : 0], down: i !== 0 };
      const [a, b] = [path[i - 1], path[i]];
      const f = (k - a.t) / (b.t - a.t || 1);
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, down: b.down };
    },
  };
}

export async function props(world: World, lang: Lang, tall: boolean): Promise<Props> {
  const dir = `/media/takes/paper-${lang}`;
  const [page, photo, leaves, seal, deed] = await Promise.all([
    picture(`${dir}/page.png`), picture(`${dir}/photo.jpg`), picture(`${dir}/leaves.webp`), picture(`/media/takes/art-${lang}/seal.png`),
    fetch(`${dir}/words.json`).then((r) => r.json()) as Promise<{ words: Word[]; size: [number, number] }>,
  ]);
  const { map: pen, at } = handwriting();
  const [W, H] = deed.size;
  const plain = (s: string) => s.replace(/\u00a0/g, ' ');
  const word = (text: string, nth = 0) => {
    const w = deed.words.filter((x) => plain(x.text) === text)[nth];
    if (!w) throw new Error(`В договоре нет слова «${text}»`);
    return w;
  };
  const find = (text: string, nth = 0, [px, py] = [1.5, 1.5]): Box => {
    const want = text.split(' ');
    const starts = deed.words.map((_, i) => i).filter((i) => want.every((w, k) => plain(deed.words[i + k]?.text ?? '') === w));
    if (starts[nth] == null) throw new Error(`В договоре нет слов «${text}»`);
    const all = deed.words.slice(starts[nth], starts[nth] + want.length);
    const [x, y] = [Math.min(...all.map((w) => w.x)) - px, Math.min(...all.map((w) => w.y)) - py];
    return [x / W, y / H, (Math.max(...all.map((w) => w.x + w.w)) + px - x) / W, (Math.max(...all.map((w) => w.y + w.h)) + py - y) / H];
  };
  const line = deed.words.find((w) => /^_{6}/.test(w.text))!;
  const place = deed.words.find((w) => plain(w.text) === DEED[lang].seal)!;
  // Росчерк шириной 48 мм стоит на черте
  const [sw, sh] = [0.48 / 2.1, (0.48 * 124) / 300 / 2.97];
  const sign: Box = [(line.x + line.w / 2) / W - sw * 0.5, line.by / H - sh * 0.79, sw, sh];
  return {
    world, lang, tall, size: world.size, page, photo, leaves, pen, seal, ink: { map: page, pen, seal },
    deed: { ...deed, find, word, sign, seal: { x: (place.x + 62) / W, y: (place.y + 6) / H, angle: -0.14 } },
    stroke(k) { const p = at(k); return { x: sign[0] + (p.x / 300) * sign[2], y: sign[1] + (p.y / 124) * sign[3], down: p.down }; },
    by: (wide, high) => (tall ? high : wide),
  };
}

/* ---------- Сцена ---------- */

export interface Chapter {
  /** Как всё стоит через t секунд от начала сцены и откуда на это смотрят. Зовётся десятки раз на кадр */
  pose(t: number): Look;
  /** Что надо успеть загрузить до кадра */
  load?(t: number): Promise<unknown>;
}
/** Часть ролика. Время внутри неё своё, от нуля */
export interface Part {
  from: number;
  to: number;
  make(p: Props): Promise<Chapter> | Chapter;
  say?(p: Props): Say[];
  cues?(p: Props): Cue[];
}

const [UP, DIR, SPIN] = [new Vector3(0, 1, 0), new Vector3(), new Quaternion()];
/** Поставить длинную вещь остриём в точку и направить её корпус */
export function hold(o: Mesh | Group, tip: V3, dir: V3, spin = 0, s = 1): void {
  o.position.set(...tip);
  o.scale.setScalar(s);
  o.quaternion.setFromUnitVectors(UP, DIR.set(...dir).normalize());
  if (spin) o.quaternion.multiply(SPIN.setFromAxisAngle(UP, spin));
}
export const mixed = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
/** Камера между двумя точками съёмки */
export function between(a: Shot, b: Shot, k: number): Shot {
  const n = (x = 0, y = 0) => x + (y - x) * k;
  return { eye: mixed(a.eye, b.eye, k), at: mixed(a.at, b.at, k), fov: n(a.fov, b.fov), tilt: n(a.tilt, b.tilt), lens: n(a.lens, b.lens), focus: mixed(a.focus ?? a.at, b.focus ?? b.at, k) };
}
/** Камеру тряхнуло: t — секунды после удара */
export const shake = (t: number, power = 0.05): V3 => (t < 0 ? [0, 0, 0] : [Math.sin(t * 61) * power * 0.5 * Math.exp(-t * 9), Math.sin(t * 73 + 1) * power * Math.exp(-t * 8), 0]);
export const shift = (s: Shot, d: V3): Shot => ({ ...s, eye: [s.eye[0] + d[0], s.eye[1] + d[1], s.eye[2] + d[2]], at: [s.at[0] + d[0], s.at[1] + d[1], s.at[2] + d[2]] });

/** Камера у окна программы: точка окна в середине кадра, сколько точек окна влезает по ширине и под каким углом смотрим */
export type Near = [x: number, y: number, wide: number, yaw: number, pitch: number];
export function atWindow(p: Props, win: Panel, [x, y, wide, yaw, pitch]: Near, more: Partial<Shot> = {}): Shot {
  const [px, py] = win.where(x, y);
  const { position: c } = win.group;
  return framed(p.size, [c.x + px, c.y + py, c.z], [(wide / win.view[2]) * win.size[0], 0.001], [yaw, pitch], { fov: 30, lens: 0.008, ...more });
}
/** Окно въезжает снизу, а камера стоит: иначе движения не видно */
export function enter(p: Props, win: Panel, t: number, y: number, near: Near): Shot {
  const up = pop(t, 1.7, 7);
  place(win.group, { at: [0, y - 3.6 * (1 - up), 0], turn: [0, 0.35 * (1 - up), 0] });
  const shot = atWindow(p, win, near);
  shot.at[1] += 3.6 * (1 - up);
  shot.eye[1] += 3.6 * (1 - up);
  return shot;
}
/** Точка окна, где была рука у этой отметки */
export const hand = (c: Clip, mark: string, dx = 0, dy = 0): [number, number] => { const f = c.take.frames[Math.min(c.length - 1, c.mark(mark))]; return [f[1] + dx, f[2] + dy]; };

/* ---------- Надписи ---------- */

export interface Say {
  from: number;
  to: number;
  text: string[];
  size: number;
  /** Где стоит: доли кадра. x — левый край, середина или правый, смотря по align; y — середина надписи */
  x?: number;
  y?: number;
  align?: 'left' | 'center' | 'right';
  color?: string;
  weight?: number;
  step?: number;
  /** Уходит вверх, гаснет или пропадает сразу */
  end?: 'up' | 'fade' | 'cut';
  /** Появляется из-под строки или сразу */
  start?: 'rise' | 'cut' | 'fade';
  /** Слово меняется на ходу: счёт или название языка */
  live?: (t: number) => string;
  /** Какое слово меняется, если не первое */
  nth?: number;
  /** Когда поднимается каждое слово, если не друг за другом */
  late?: number[];
}
export function captions(root: HTMLElement, list: Say[], [W, H]: [number, number]): (t: number) => void {
  const all = list.map((s) => {
    const w = new Words(root, s.text);
    const { x = 0.5, y = 0.5, align = 'center', color = '#fff', weight = 680 } = s;
    Object.assign(w.box.style, {
      left: align === 'left' ? `${x * W}px` : align === 'center' ? `${(x - 0.5) * W}px` : 'auto', right: align === 'right' ? `${(1 - x) * W}px` : align === 'center' ? `${(0.5 - x) * W}px` : 'auto',
      top: `${y * H}px`, textAlign: align, color, fontSize: `${s.size}px`, fontWeight: String(weight),
    });
    return { s, w };
  });
  return (t) => {
    for (const { s, w } of all) {
      const long = s.end === 'cut' ? 0 : 0.3;
      const on = t >= s.from && t < s.to + long;
      w.box.hidden = !on;
      if (!on) continue;
      if (s.live) { const [word, now] = [w.words[s.nth ?? 0], s.live(t - s.from)]; if (word.textContent !== now) word.textContent = now; }
      const step = s.step ?? 0.07;
      const gone = long ? seg(t, s.to, s.to + long) : 0;
      if (s.start === 'cut' || s.start === 'fade') w.words.forEach((x) => { x.style.transform = ''; });
      else w.rise(t - s.from, step, 0.5);
      s.late?.forEach((l, i) => { w.words[i].style.transform = `translateY(${(1 - out(seg(t - s.from, l, l + 0.5))) * 115}%)`; });
      if (gone > 0 && s.end !== 'fade') w.words.forEach((x) => { x.style.transform = `translateY(${-(gone ** 3) * 115}%)`; });
      w.box.style.opacity = String((s.end === 'fade' ? 1 - gone : 1) * (s.start === 'fade' ? out(seg(t, s.from, s.from + 0.6)) : 1));
    }
  };
}
export { el, Group };
