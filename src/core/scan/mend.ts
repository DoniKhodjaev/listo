import { zlibSync } from 'fflate';
import type { Raster } from '../env';
import { mendJpeg, readJpeg, writeJpeg } from './jpeg';

/**
 * Правка пишется в сам снимок, а не ложится поверх него: второй картинки на листе нет, швов не бывает ни при каком
 * увеличении, а старых букв в файле больше нет. JPEG меняем по клеткам без пересжатия, всё остальное пишем без потерь.
 */

/** Как снимок лежит на листе: на боку ли он и не идут ли его столбцы и строки в обратную сторону */
export interface Spin {
  side: boolean;
  flipX: boolean;
  flipY: boolean;
}

export interface Point {
  x: number;
  y: number;
}

/** Направления сторон снимка на листе → как он лежит. u — вдоль строки, v — от нижней строки к верхней; ось y листа смотрит вниз. */
export function spinOf(u: Point, v: Point): Spin {
  return Math.abs(u.x) > Math.abs(u.y) ? { side: false, flipX: u.x < 0, flipY: v.y > 0 } : { side: true, flipX: u.y < 0, flipY: v.x > 0 };
}

/** Кусок листа, угол которого стоит в точке at → тот же кусок, каким он записан в снимке width × height, и его угол там */
export function filed(r: Raster, at: Point, { side, flipX, flipY }: Spin, width: number, height: number): Raster & Point {
  const [w, h] = side ? [r.height, r.width] : [r.width, r.height];
  const [x, y] = side ? [at.y, at.x] : [at.x, at.y];
  const place = { x: flipX ? width - x - w : x, y: flipY ? height - y - h : y };
  if (!side && !flipX && !flipY) return { ...r, ...place };
  const data = new Uint8ClampedArray(w * h * 4);
  const [from, to] = [new Uint32Array(r.data.buffer, r.data.byteOffset, w * h), new Uint32Array(data.buffer)];
  for (let v = 0, o = 0; v < h; v++) for (let u = 0; u < w; u++, o++) {
    const [i, j] = [flipX ? w - 1 - u : u, flipY ? h - 1 - v : v];
    to[o] = from[side ? i * r.width + j : j * r.width + i];
  }
  return { width: w, height: h, data, ...place };
}

/** Точки снимка подряд: по одному числу на серую и по три на цветную */
export interface Dots {
  width: number;
  height: number;
  gray: boolean;
  data: Uint8Array;
  /** Числа значат то же, что и прежде, поэтому цвета снимка описывать заново не нужно */
  same?: boolean;
}

/** Снимок, в который вписана правка */
export interface Renewed {
  jpeg?: Uint8Array;
  dots?: Dots;
}

export interface Mender {
  /** Заменить кусок: каким его видно на листе и каким он должен стать. Ложь — на листе видно не сам снимок, и менять в нём нечего. */
  mend(was: Raster & Point, now: Raster): boolean;
  /** Снимок с правками, если они были */
  done(): Renewed | null;
}

export function jpegMender(bytes: Uint8Array, width: number, height: number): Mender | null {
  const j = readJpeg(bytes);
  if (!j || j.width !== width || j.height !== height) return null;
  let changed = false;
  return {
    mend: (was, now) => {
      const ok = mendJpeg(j, was, now, was);
      changed ||= ok;
      return ok;
    },
    done: () => (changed ? { jpeg: writeJpeg(j) } : null),
  };
}

/** Подходит тот способ, который первым узнал снимок: он и правит дальше */
export function firstOf(...ways: (() => Mender | null)[]): Mender {
  let own: Mender | null = null;
  const made = ways.map((make) => {
    let got: Mender | null | undefined;
    return () => (got === undefined ? (got = make()) : got);
  });
  return {
    mend: (was, now) => {
      if (own) return own.mend(was, now);
      for (const make of made) {
        const one = make();
        if (!one?.mend(was, now)) continue;
        own = one;
        return true;
      }
      return false;
    },
    done: () => own?.done() ?? null,
  };
}

/** Насколько в среднем точка снимка может отличаться от того, что видно на листе */
const CLOSE = 2.5;

export function dotsMender(dots: Dots): Mender {
  const { width, height, gray, data } = dots;
  let changed = false;
  /** Точки, которые уже поменяли, по биту на каждую: узнавать по ним снимок больше нельзя */
  const fresh = new Uint8Array((width * height + 7) >> 3);
  return {
    mend(was, now) {
      const { x, y } = was;
      const n = gray ? 1 : 3;
      const each = (see: (i: number, o: number) => void) => {
        for (let v = Math.max(0, -y); v < Math.min(was.height, height - y); v++) for (let u = Math.max(0, -x); u < Math.min(was.width, width - x); u++) see((v * was.width + u) * 4, ((y + v) * width + x + u) * n);
      };
      let [off, count] = [0, 0];
      each((i, o) => {
        if (fresh[(o / n) >> 3] & (1 << ((o / n) & 7))) return;
        for (let c = 0; c < 3; c++) off += Math.abs(was.data[i + c] - data[o + (gray ? 0 : c)]);
        count += 3;
      });
      if (off > count * CLOSE) return false;
      // Добавляем только разницу: у снимка может быть свой профиль, и на листе его числа видны чуть другими
      each((i, o) => {
        if (was.data[i] !== now.data[i] || was.data[i + 1] !== now.data[i + 1] || was.data[i + 2] !== now.data[i + 2]) fresh[(o / n) >> 3] |= 1 << ((o / n) & 7);
        if (gray) {
          const d = Math.round((now.data[i] - was.data[i]) * 0.299 + (now.data[i + 1] - was.data[i + 1]) * 0.587 + (now.data[i + 2] - was.data[i + 2]) * 0.114);
          if (d) data[o] = Math.max(0, Math.min(255, data[o] + d));
        } else for (let c = 0; c < 3; c++) {
          const d = now.data[i + c] - was.data[i + c];
          if (d) data[o + c] = Math.max(0, Math.min(255, data[o + c] + d));
        }
      });
      changed = true;
      return true;
    },
    done: () => (changed ? { dots } : null),
  };
}

export function dotsOf({ width, height, data }: Raster): Dots {
  let gray = true;
  for (let i = 0; gray && i < data.length; i += 4) gray = data[i] === data[i + 1] && data[i] === data[i + 2];
  const n = gray ? 1 : 3;
  const out = new Uint8Array(width * height * n);
  for (let i = 0, o = 0; i < data.length; i += 4) for (let c = 0; c < n; c++) out[o++] = data[i + c];
  return { width, height, gray, data: out };
}

/** Два цвета снимка, если их только два: сначала тёмный */
function twoOf({ gray, data }: Dots): [number[], number[]] | null {
  const n = gray ? 1 : 3;
  const key = (i: number) => (gray ? data[i] * 0x010101 : (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  const a = key(0);
  let b = -1;
  for (let i = n; i < data.length; i += n) {
    const k = key(i);
    if (k === a || k === b) continue;
    if (b >= 0) return null;
    b = k;
  }
  if (b < 0) return null;
  return [Math.min(a, b), Math.max(a, b)].map((k) => [k >> 16, (k >> 8) & 255, k & 255]) as [number[], number[]];
}

/** Строки, в которых записана только разница с соседями: так снимок сжимается заметно лучше. Способ у каждой строки свой, как в PNG. */
function filtered(data: Uint8Array, row: number, height: number, step: number): Uint8Array {
  const out = new Uint8Array((row + 1) * height);
  const tries = Array.from({ length: 5 }, () => new Uint8Array(row));
  for (let y = 0; y < height; y++) {
    const [at, up] = [y * row, y ? (y - 1) * row : -1];
    const cost = [0, 0, 0, 0, 0];
    for (let i = 0; i < row; i++) {
      const v = data[at + i];
      const a = i >= step ? data[at + i - step] : 0;
      const b = up < 0 ? 0 : data[up + i];
      const c = up < 0 || i < step ? 0 : data[up + i - step];
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const near = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      for (let k = 0; k < 5; k++) {
        const d = (v - (k === 0 ? 0 : k === 1 ? a : k === 2 ? b : k === 3 ? (a + b) >> 1 : near)) & 255;
        tries[k][i] = d;
        cost[k] += d < 128 ? d : 256 - d;
      }
    }
    const best = cost.indexOf(Math.min(...cost));
    out[y * (row + 1)] = best;
    out.set(tries[best], y * (row + 1) + 1);
  }
  return out;
}

/** Чем снимок записан в файл: его байты и строки описания, которые надо поменять. two — пара цветов снимка, если их только два. */
export function lossless(d: Dots): { bytes: Uint8Array; bits: 1 | 8; colors: 1 | 3; two?: [number[], number[]] } {
  const { width, height, gray, data } = d;
  const colors = gray ? 1 : 3;
  const two = d.same ? null : twoOf(d);
  if (!two) return { bytes: zlibSync(filtered(data, width * colors, height, colors), { level: 7 }), bits: 8, colors };
  const row = Math.ceil(width / 8);
  const out = new Uint8Array((row + 1) * height);
  const light = two[1];
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += colors) {
    if (data[i] === light[0] && (gray || (data[i + 1] === light[1] && data[i + 2] === light[2]))) out[y * (row + 1) + 1 + (x >> 3)] |= 128 >> (x & 7);
  }
  return { bytes: zlibSync(out, { level: 9 }), bits: 1, colors: 1, two };
}
