import type { Raster } from '../env';

/**
 * Правка JPEG без пересжатия. Снимок записан в нём клетками 8×8, по 64 числа на клетку. Меняем числа только там, где что-то
 * изменилось, а остальные переписываем как есть. Поэтому лист вокруг правки остаётся прежним до последней точки, сколько бы
 * раз его ни правили, швов не бывает ни в одной программе, а старых букв в файле больше нет.
 */

/** Один цвет снимка */
interface Plane {
  id: number;
  /** Во сколько раз чаще стоят его точки, чем у самого редкого цвета: вширь и ввысь */
  h: number;
  v: number;
  /** Клеток в строке и строк с запасом до целого блока */
  cols: number;
  rows: number;
  /** А столько из них занимает сам снимок */
  wide: number;
  tall: number;
  /** С каким шагом округлены числа клетки */
  steps: Uint16Array;
  /** Числа всех клеток подряд, в каждой от плавных перепадов к резким */
  c: Int16Array;
  /** Клетки, которые уже поменяли, какими они были: по ним снимок узнают, когда рядом правят ещё одно место */
  was: Map<number, Int16Array>;
}

export interface Jpeg {
  width: number;
  height: number;
  planes: Plane[];
  /** Профиль цвета, разрешение и прочие пометки */
  notes: Uint8Array[];
  /** Цвета записаны прямо, без перевода в яркость и оттенки */
  direct: boolean;
}

/** Где в клетке стоит число: в файле они идут змейкой */
const SNAKE = Uint8Array.from([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);
/** Лист A4 на 600 точках на дюйм — это 35 миллионов. Больше не берём: числа такого снимка не поместятся в память вкладки. */
const MOST = 40_000_000;

class Broken extends Error {}

/* ------------------------------ Чтение ------------------------------ */

/** Биты подряд. Перед меткой останавливается и дальше отдаёт нули. */
class Bits {
  private buf = 0;
  private n = 0;
  private dry = 0;
  constructor(private readonly b: Uint8Array, public at: number) {}

  /** Следующие 16 бит */
  private ahead(): number {
    const { b } = this;
    while (this.n < 16) {
      let v = b[this.at] ?? 0;
      if (this.at >= b.length || (v === 0xff && b[this.at + 1])) {
        v = 0;
        if (++this.dry > 32) throw new Broken();
      } else this.at += v === 0xff ? 2 : 1;
      this.buf = (this.buf << 8) | v;
      this.n += 8;
    }
    return (this.buf >>> (this.n - 16)) & 0xffff;
  }

  take(k: number): number {
    if (!k) return 0;
    const v = this.ahead() >>> (16 - k);
    this.n -= k;
    return v;
  }

  code(table: Uint16Array): number {
    const e = table[this.ahead()];
    if (!e) throw new Broken();
    this.n -= e >> 8;
    return e & 255;
  }

  /** Число, у которого записано, сколько в нём бит */
  value(k: number): number {
    const v = this.take(k);
    return k && v < 1 << (k - 1) ? v - (1 << k) + 1 : v;
  }

  /** Метка на случай сбоя связи: после неё счёт начинается заново */
  restart(): void {
    const { b } = this;
    [this.buf, this.n, this.dry] = [0, 0, 0];
    while (b[this.at] !== 0xff || b[this.at + 1] < 0xd0 || b[this.at + 1] > 0xd7) {
      if (this.at >= b.length || (b[this.at] === 0xff && b[this.at + 1] && b[this.at + 1] !== 0xff)) throw new Broken();
      this.at++;
    }
    this.at += 2;
  }
}

/** Таблица кодов: по следующим 16 битам сразу видно и само значение, и сколько бит оно заняло */
function codesOf(b: Uint8Array, at: number): Uint16Array {
  const table = new Uint16Array(65536);
  let [code, i] = [0, at + 16];
  for (let len = 1; len <= 16; len++) {
    for (let k = 0; k < b[at + len - 1]; k++, i++, code++) table.fill((len << 8) | b[i], code << (16 - len), (code + 1) << (16 - len));
    code <<= 1;
  }
  return table;
}

/** Разобрать снимок. Необычный (другая разрядность, четыре краски, арифметическое сжатие) и повреждённый не берём. */
export function readJpeg(b: Uint8Array): Jpeg | null {
  try {
    return parsed(b);
  } catch {
    return null;
  }
}

function parsed(b: Uint8Array): Jpeg | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const word = (i: number) => (b[i] << 8) | b[i + 1];
  const notes: Uint8Array[] = [];
  const tables: Uint16Array[] = [];
  const codes: Uint16Array[] = [];
  const planes: (Plane & { table: number })[] = [];
  let [width, height, every, gradual] = [0, 0, 0, false];
  let space: number | undefined;
  for (let at = 2; at < b.length;) {
    const mark = b[at + 1];
    if (b[at] !== 0xff || !mark || mark === 0xff) {
      at++;
      continue;
    }
    if (mark === 0xd9) {
      const direct = space === 0 || (space === undefined && String.fromCharCode(...planes.map((p) => p.id)) === 'RGB');
      return planes.length && planes.every((p) => p.steps.length) ? { width, height, planes, notes, direct } : null;
    }
    if (mark === 1 || (mark >= 0xd0 && mark <= 0xd8)) {
      at += 2;
      continue;
    }
    const [from, end] = [at + 4, at + 2 + word(at + 2)];
    if (end > b.length) return null;
    const text = String.fromCharCode(...b.subarray(from, from + 5));
    // Маленькая копия снимка в пометках после правки показывала бы прежнее
    if (((mark >= 0xe0 && mark <= 0xef) || mark === 0xfe) && text !== 'Exif\0') notes.push(b.slice(at, end));
    if (mark === 0xee && text === 'Adobe') space = b[from + 11];
    else if (mark === 0xdb) for (let i = from; i < end; i += b[i] >> 4 ? 129 : 65) tables[b[i] & 3] = Uint16Array.from({ length: 64 }, (_, k) => (b[i] >> 4 ? word(i + 1 + k * 2) : b[i + 1 + k]));
    else if (mark === 0xc4) for (let i = from; i < end; i += 17 + b.subarray(i + 1, i + 17).reduce((s, v) => s + v, 0)) codes[b[i]] = codesOf(b, i + 1);
    else if (mark === 0xdd) every = word(from);
    else if (mark >= 0xc0 && mark <= 0xc2) {
      [height, width, gradual] = [word(from + 1), word(from + 3), mark === 0xc2];
      const n = b[from + 5];
      if (planes.length || b[from] !== 8 || (n !== 1 && n !== 3) || !width || !height || width * height > MOST) return null;
      const list = Array.from({ length: n }, (_, i) => from + 6 + i * 3).map((i) => ({ id: b[i], h: b[i + 1] >> 4, v: b[i + 1] & 15, table: b[i + 2] }));
      const [hm, vm] = [Math.max(...list.map((p) => p.h)), Math.max(...list.map((p) => p.v))];
      if (list.some((p) => !p.h || !p.v || hm % p.h || vm % p.v || p.h > 4 || p.v > 4)) return null;
      for (const p of list) {
        const [cols, rows] = [Math.ceil(width / (8 * hm)) * p.h, Math.ceil(height / (8 * vm)) * p.v];
        planes.push({ ...p, cols, rows, wide: Math.ceil((width * p.h) / hm / 8), tall: Math.ceil((height * p.v) / vm / 8), steps: new Uint16Array(), c: new Int16Array(cols * rows * 64), was: new Map() });
      }
    } else if (mark > 0xc2 && mark <= 0xcf) return null;
    else if (mark === 0xda) {
      const n = b[from];
      const parts = Array.from({ length: n }, (_, i): Part => {
        const [id, t] = [b[from + 1 + i * 2], b[from + 2 + i * 2]];
        const p = planes.find((x) => x.id === id);
        if (!p || !tables[p.table]) throw new Broken();
        if (!p.steps.length) p.steps = tables[p.table];
        return { p, pred: 0, dc: codes[t >> 4], ac: codes[16 | (t & 15)] };
      });
      const [first, last, step] = [0, 1, 2].map((i) => b[from + 1 + n * 2 + i]);
      at = pass(new Bits(b, end), parts, gradual ? { first, last, high: step >> 4, low: step & 15 } : null, every);
      continue;
    }
    at = end;
  }
  return null;
}

interface Part {
  p: Plane;
  /** Яркость предыдущей клетки: записана только разница с ней */
  pred: number;
  dc: Uint16Array;
  ac: Uint16Array;
}
/** Какая часть чисел записана в этом проходе и с какой точностью */
interface Share {
  first: number;
  last: number;
  high: number;
  low: number;
}

/** Один проход по клеткам. Вернёт место, где он кончился. */
function pass(bits: Bits, parts: Part[], share: Share | null, every: number): number {
  /** Сколько клеток подряд пустые */
  let run = 0;
  const { first, last, high, low } = share ?? { first: 0, last: 63, high: 0, low: 0 };
  if (!parts.length || last > 63 || first > last || (share && first && parts.length > 1)) throw new Broken();
  const plus = 1 << low;

  const whole = (t: Part, o: number) => {
    const { c } = t.p;
    if (!first) c[o] = (t.pred += bits.value(bits.code(t.dc))) << low;
    if (share && !first) return;
    if (run) {
      run--;
      return;
    }
    for (let k = Math.max(1, first); k <= last;) {
      const e = bits.code(t.ac);
      const [zeros, size] = [e >> 4, e & 15];
      if (size) {
        k += zeros;
        if (k > 63) throw new Broken();
        c[o + k++] = bits.value(size) * plus;
      } else if (zeros === 15) k += 16;
      else {
        run = (1 << zeros) - 1 + bits.take(zeros);
        break;
      }
    }
  };
  /** Следующий знак числа, начало которого уже прочитано */
  const finer = (t: Part, o: number) => {
    const { c } = t.p;
    if (!first) {
      if (bits.take(1)) c[o] |= plus;
      return;
    }
    const more = (i: number) => {
      if (bits.take(1) && !(c[i] & plus)) c[i] += c[i] < 0 ? -plus : plus;
    };
    let k = first;
    if (!run) for (; k <= last; k++) {
      const e = bits.code(t.ac);
      let zeros = e >> 4;
      let fresh = 0;
      if (e & 15) fresh = bits.take(1) ? plus : -plus;
      else if (zeros < 15) {
        run = (1 << zeros) + bits.take(zeros);
        break;
      }
      for (; k <= last; k++) {
        if (c[o + k]) more(o + k);
        else if (--zeros < 0) break;
      }
      if (fresh && k <= last) c[o + k] = fresh;
    }
    if (!run) return;
    for (; k <= last; k++) if (c[o + k]) more(o + k);
    run--;
  };
  const block = high ? finer : whole;

  const [{ p: one }] = parts;
  const across = one.cols / one.h;
  const total = parts.length === 1 ? one.wide * one.tall : across * (one.rows / one.v);
  for (let m = 0; m < total; m++) {
    if (every && m && m % every === 0) {
      bits.restart();
      run = 0;
      for (const t of parts) t.pred = 0;
    }
    if (parts.length === 1) block(parts[0], (((m / one.wide) | 0) * one.cols + (m % one.wide)) * 64);
    else for (const t of parts) {
      const { h, v, cols } = t.p;
      const [x, y] = [(m % across) * h, ((m / across) | 0) * v];
      for (let j = 0; j < v; j++) for (let i = 0; i < h; i++) block(t, ((y + j) * cols + x + i) * 64);
    }
  }
  return bits.at;
}

/* ------------------------------ Запись ------------------------------ */

/** Самые короткие коды для этих значений: сколько кодов каждой длины и сами значения от частых к редким */
function shortest(count: Uint32Array): { lengths: number[]; list: number[] } {
  // Лишнее значение занимает код из одних единиц: его в JPEG использовать нельзя
  const n = Float64Array.from({ length: 257 }, (_, i) => (i < 256 ? count[i] : 1));
  const [size, next] = [new Uint16Array(257), new Int16Array(257).fill(-1)];
  for (;;) {
    let [a, b] = [-1, -1];
    for (let i = 0; i < 257; i++) if (n[i] && (a < 0 || n[i] <= n[a])) a = i;
    for (let i = 0; i < 257; i++) if (n[i] && i !== a && (b < 0 || n[i] <= n[b])) b = i;
    if (b < 0) break;
    n[a] += n[b];
    n[b] = 0;
    for (let i = a; ; i = next[i]) {
      size[i]++;
      if (next[i] < 0) {
        next[i] = b;
        break;
      }
    }
    for (let i = b; i >= 0; i = next[i]) size[i]++;
  }
  const lengths = Array.from({ length: 258 }, () => 0);
  for (const s of size) if (s) lengths[s]++;
  // Коды длиннее 16 бит укорачиваем, удлиняя короткие
  for (let i = 257; i > 16; i--) while (lengths[i] > 0) {
    let j = i - 2;
    while (!lengths[j]) j--;
    lengths[i] -= 2;
    lengths[i - 1]++;
    lengths[j + 1] += 2;
    lengths[j]--;
  }
  let most = 16;
  while (most && !lengths[most]) most--;
  lengths[most]--;
  const list = Array.from({ length: 256 }, (_, i) => i).filter((i) => size[i]).sort((a, b) => size[a] - size[b] || a - b);
  return { lengths: lengths.slice(1, 17), list };
}

const sizeOf = (v: number) => 32 - Math.clz32(Math.abs(v));

export function writeJpeg({ width, height, planes, notes }: Jpeg): Uint8Array {
  let out = new Uint8Array(planes.reduce((n, p) => n + p.c.length, 0) / 4 + 65536);
  let at = 0;
  const put = (...list: (number | Uint8Array | number[])[]) => {
    for (const v of list) {
      const n = typeof v === 'number' ? 1 : v.length;
      if (at + n + 8 > out.length) {
        const next = new Uint8Array(out.length * 1.5 + n);
        next.set(out);
        out = next;
      }
      if (typeof v === 'number') out[at] = v;
      else out.set(v, at);
      at += n;
    }
  };
  const word = (v: number) => [v >> 8, v & 255];

  /** Пройти по всем числам. Первые две таблицы кодов — для яркости клетки, вторые — для остального; у оттенков они свои. */
  const each = (see: (table: number, code: number, value: number, bits: number) => void) => {
    const pred = planes.map(() => 0);
    const block = (n: number, o: number) => {
      const { c } = planes[n];
      const kind = +(n > 0);
      const d = c[o] - pred[n];
      pred[n] = c[o];
      see(kind, sizeOf(d), d, sizeOf(d));
      let zeros = 0;
      for (let k = 1; k < 64; k++) {
        const v = c[o + k];
        if (!v) {
          zeros++;
          continue;
        }
        for (; zeros > 15; zeros -= 16) see(2 + kind, 0xf0, 0, 0);
        see(2 + kind, (zeros << 4) | sizeOf(v), v, sizeOf(v));
        zeros = 0;
      }
      if (zeros) see(2 + kind, 0, 0, 0);
    };
    const [one] = planes;
    if (planes.length === 1) for (let y = 0; y < one.tall; y++) for (let x = 0; x < one.wide; x++) block(0, (y * one.cols + x) * 64);
    else for (let y = 0; y < one.rows / one.v; y++) for (let x = 0; x < one.cols / one.h; x++) planes.forEach(({ h, v, cols }, n) => {
      for (let j = 0; j < v; j++) for (let i = 0; i < h; i++) block(n, ((y * v + j) * cols + x * h + i) * 64);
    });
  };

  put(0xff, 0xd8, ...notes);
  const deep = planes.some((p) => p.steps.some((v) => v > 255));
  planes.forEach(({ steps }, n) => put(0xff, 0xdb, word(deep ? 131 : 67), (+deep << 4) | n, deep ? [...steps].flatMap(word) : [...steps]));
  put(0xff, deep ? 0xc1 : 0xc0, word(8 + planes.length * 3), 8, word(height), word(width), planes.length);
  planes.forEach(({ id, h, v }, n) => put(id, planes.length === 1 ? 0x11 : (h << 4) | v, n));

  const counts = Array.from({ length: 4 }, () => new Uint32Array(256));
  each((table, code) => { counts[table][code]++; });
  const [codes, sizes] = [counts.map(() => new Uint32Array(256)), counts.map(() => new Uint8Array(256))];
  for (const [t, count] of counts.entries()) {
    if (planes.length === 1 && t % 2) continue;
    const { lengths, list } = shortest(count);
    put(0xff, 0xc4, word(19 + list.length), ((t >> 1) << 4) | t % 2, lengths, list);
    let [code, i] = [0, 0];
    lengths.forEach((n, len) => {
      for (let k = 0; k < n; k++) [codes[t][list[i]], sizes[t][list[i++]]] = [code++, len + 1];
      code <<= 1;
    });
  }
  put(0xff, 0xda, word(6 + planes.length * 2), planes.length);
  planes.forEach(({ id }, n) => put(id, n ? 0x11 : 0));
  put(0, 63, 0);

  let [buf, n] = [0, 0];
  const write = (v: number, bits: number) => {
    buf = (buf << bits) | v;
    n += bits;
    while (n >= 8) {
      n -= 8;
      const byte = (buf >>> n) & 255;
      put(byte);
      // После 255 всегда стоит ноль: иначе это была бы метка
      if (byte === 255) put(0);
    }
  };
  each((table, code, value, bits) => {
    write(codes[table][code], sizes[table][code]);
    if (bits) write((value < 0 ? value - 1 : value) & ((1 << bits) - 1), bits);
  });
  if (n) write((1 << (8 - n)) - 1, 8 - n);
  put(0xff, 0xd9);
  return out.slice(0, at);
}

/* ------------------------------ Правка ------------------------------ */

/** Из чего складывается клетка: волны от ровной до самой частой */
const WAVES = Float64Array.from({ length: 64 }, (_, i) => (i < 8 ? Math.SQRT1_2 : 1) / 2 * Math.cos((((i % 8) * 2 + 1) * (i >> 3) * Math.PI) / 16));

/** Точки клетки → её числа, а back — обратно */
function waves(f: Float64Array, back: boolean): Float64Array {
  const [mid, out] = [new Float64Array(64), new Float64Array(64)];
  const w = (k: number, x: number) => (back ? WAVES[x * 8 + k] : WAVES[k * 8 + x]);
  for (let y = 0; y < 8; y++) for (let k = 0; k < 8; k++) for (let x = 0; x < 8; x++) mid[y * 8 + k] += f[y * 8 + x] * w(k, x);
  for (let k = 0; k < 8; k++) for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out[k * 8 + x] += mid[y * 8 + x] * w(k, y);
  return out;
}

/** Яркость и два оттенка из красного, зелёного и синего */
const TONES = [[0.299, 0.587, 0.114], [-0.168736, -0.331264, 0.5], [0.5, -0.418688, -0.081312]];
/** Насколько точки снимка могут расходиться с тем, что видно на листе: у яркости и у оттенков */
const CLOSE = [2, 5];

/**
 * Заменить кусок снимка. was — каким его видно на листе, now — каким он должен стать, at — где его угол.
 * Если на листе видно не сам снимок (поверх него что-то лежит, цвет меняет профиль), ничего не меняет и вернёт false.
 */
export function mendJpeg({ width, height, planes, direct }: Jpeg, was: Raster, now: Raster, at: { x: number; y: number }): boolean {
  const { width: w, height: h } = was;
  const [hm, vm] = [Math.max(...planes.map((p) => p.h)), Math.max(...planes.map((p) => p.v))];
  const ready: { p: Plane; o: number; next: number[] }[] = [];
  const [old, change, seen] = [new Float64Array(64), new Float64Array(64), new Uint8Array(64)];
  for (const [n, p] of planes.entries()) {
    const [kx, ky] = [hm / p.h, vm / p.v];
    const tone = direct ? [0, 1, 2].map((c) => +(c === n)) : TONES[n];
    // Серым числа считаются от середины
    const zero = direct || !n ? 128 : 0;
    const level = ({ data }: Raster, i: number) => data[i] * tone[0] + data[i + 1] * tone[1] + data[i + 2] * tone[2] - zero;
    const [x1, y1] = [Math.min(p.cols, Math.ceil((at.x + w) / kx / 8)), Math.min(p.rows, Math.ceil((at.y + h) / ky / 8))];
    let [off, count] = [0, 0];
    for (let by = Math.max(0, Math.floor(at.y / ky / 8)); by < y1; by++) for (let bx = Math.max(0, Math.floor(at.x / kx / 8)); bx < x1; bx++) {
      let touched = false;
      for (let i = 0; i < 64; i++) {
        let [sum, d, inside] = [0, 0, 0];
        for (let v = 0; v < ky; v++) for (let u = 0; u < kx; u++) {
          // Клетка у края листа выходит за снимок: там повторяем крайние точки
          const x = Math.min(width - 1, (bx * 8 + (i & 7)) * kx + u) - at.x;
          const y = Math.min(height - 1, (by * 8 + (i >> 3)) * ky + v) - at.y;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const j = (y * w + x) * 4;
          const before = level(was, j);
          [sum, d, inside] = [sum + before, d + level(now, j) - before, inside + 1];
        }
        [old[i], change[i], seen[i]] = [sum / (inside || 1), d / (kx * ky), +(inside === kx * ky)];
        touched ||= Math.abs(change[i]) > 0.01;
      }
      // Нетронутых клеток на листе тысячи: чтобы узнать снимок, хватит каждой четвёртой
      if (!touched && (bx + by) % 4) continue;
      const o = (by * p.cols + bx) * 64;
      const cell = p.was.get(o) ?? p.c.subarray(o, o + 64);
      const raw = new Float64Array(64);
      for (let k = 0; k < 64; k++) raw[SNAKE[k]] = cell[k] * p.steps[k];
      const own = waves(raw, true);
      for (let i = 0; i < 64; i++) if (seen[i]) {
        const shown = Math.max(-128, Math.min(127, own[i]));
        off += Math.abs(shown - old[i]);
        count++;
        // Чернее чёрного и белее белого на листе не видно, а в снимке такие числа бывают. Где точка меняется, лишнее уходит вместе с прежним цветом.
        if (Math.abs(change[i]) > 0.01) change[i] += shown - own[i];
      }
      if (!touched) continue;
      const add = waves(change, false);
      ready.push({ p, o, next: Array.from(SNAKE, (z, k) => Math.max(k ? -1023 : -1024, Math.min(1023, Math.round(p.c[o + k] + add[z] / p.steps[k])))) });
    }
    if (off > count * CLOSE[+(n > 0 && !direct)]) return false;
  }
  for (const { p, o, next } of ready) {
    if (!p.was.has(o)) p.was.set(o, p.c.slice(o, o + 64));
    p.c.set(next, o);
  }
  return true;
}
