import { locale, t, texts } from '@/i18n';
import type { Box } from './pdfium';

/** Измерения на чертежах. Точки лежат в пунктах листа, а длина и площадь получаются такими, какие они в жизни. */

export type Point = [x: number, y: number];
export type Unit = 'mm' | 'cm' | 'm' | 'km' | 'in' | 'ft';

export interface Measure {
  /** Отрезок, ломаная или площадь внутри контура */
  what: 'length' | 'path' | 'area';
  /** Во сколько раз в жизни больше, чем на бумаге: 100 при масштабе 1:100 */
  by: number;
  unit: Unit;
  /** У огромных листов точка бывает крупнее обычной: во сколько раз, записано в самой странице */
  dot?: number;
}

/** Миллиметров в единице и в точке */
export const MM: Record<Unit, number> = { mm: 1, cm: 10, m: 1000, km: 1e6, in: 25.4, ft: 304.8 };
const DOT = 25.4 / 72;
export const UNITS: Record<Unit, string> = texts({ mm: 'мм', cm: 'см', m: 'м||метры', km: 'км', in: 'дюйм||единица', ft: 'фут||единица' });

/* ---------- Сколько это ---------- */

const step = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function lengthOf(pts: Point[], closed = false): number {
  let sum = closed && pts.length > 2 ? step(pts.at(-1)!, pts[0]) : 0;
  for (let i = 1; i < pts.length; i++) sum += step(pts[i - 1], pts[i]);
  return sum;
}

/** Со знаком: по нему видно, в какую сторону обошли контур */
const turnOf = (pts: Point[]) => pts.reduce((s, [x, y], i) => { const [a, b] = pts[(i + 1) % pts.length]; return s + x * b - a * y; }, 0) / 2;
export const areaOf = (pts: Point[]): number => Math.abs(turnOf(pts));

/** Сколько единиц в одной точке листа */
export const perDot = (m: Measure): number => (DOT * (m.dot ?? 1) * m.by) / MM[m.unit];
/** Рукой на экране не отмерить точнее десятой доли точки: лишние знаки после запятой обещали бы то, чего нет */
export const digits = (m: Measure): number => Math.min(3, Math.max(0, Math.floor(-Math.log10(perDot(m) / 10))));

const written = (v: number, m: Measure, square = false) => {
  const d = digits(m);
  return `${v.toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d })} ${UNITS[m.unit]}${square ? '²' : ''}`;
};

/** Величина в единицах местности: длина, а у площади квадратные единицы */
export const valueOf = (m: Measure, pts: Point[]): number => (m.what === 'area' ? areaOf(pts) * perDot(m) ** 2 : lengthOf(pts) * perDot(m));
export const said = (m: Measure, pts: Point[]): string => written(valueOf(m, pts), m, m.what === 'area');
export const rimSaid = (m: Measure, pts: Point[]): string => written(lengthOf(pts, true) * perDot(m), m);

/* ---------- Масштаб ---------- */

export function scaleName(by: number): string {
  const n = (v: number) => v.toLocaleString(locale(), { maximumFractionDigits: v < 100 ? 1 : 0, useGrouping: v >= 10_000 });
  return by >= 1 ? `1:${n(by)}` : `${n(1 / by)}:1`;
}

/** Отрезок на листе и его настоящая длина дают масштаб */
export const byKnown = (dots: number, value: number, unit: Unit, dot = 1): number => (value * MM[unit]) / (dots * DOT * dot);

/** Привычные масштабы: те, что предлагаем сами, и те, в которых чертят в дюймах */
export const METRIC = [1, 5, 10, 20, 50, 100, 200, 500, 1000];
export const IMPERIAL = [1, 12, 24, 48, 96, 192, 240, 600, 1200];
const ROUND = [...METRIC, ...IMPERIAL, 2, 2.5, 4, 15, 16, 25, 30, 32, 40, 60, 64, 75, 120, 125, 150, 250, 300, 360, 400, 480, 720, 750, 800, 1250, 2000, 2500, 5000, 10_000, 20_000, 25_000, 50_000, 100_000];

/** Рукой по чертежу точно не попасть: 1:99,7 — это 1:100. Дальше полупроцента уже не ошибка руки. */
export const tidy = (by: number): number => ROUND.find((r) => Math.abs(by / r - 1) < 0.005) ?? by;

/** Масштаб в дюймах и футах, если его так пишут: 1/4″ = 1′ */
export function inchName(by: number): string | undefined {
  const feet = by / 12;
  if ([1, 2, 4, 8, 16].includes(feet)) return `${feet > 1 ? `1/${feet}` : 1}″ = 1′`;
  return [10, 20, 30, 40, 50, 60, 100].includes(feet) ? `1″ = ${feet}′` : undefined;
}

/** Единицы под масштаб: метры на узле в натуральную величину или 1:10 и миллиметры на карте неудобны. Мелкие единицы человек мог выбрать нарочно. */
export function unitFor(by: number, liked: Unit): Unit {
  if (liked === 'ft') return by < 4 ? 'in' : 'ft';
  if (liked === 'km') return by <= 10 ? 'mm' : by < 5000 ? 'm' : 'km';
  return liked === 'm' && by <= 10 ? 'mm' : liked;
}

const LEAD = /(?:масштаб|м|m|scale|ma(?:ß|ss)stab|échelle|echelle|éch\.?|escala|esc\.?)/;
const RATIO = new RegExp(`(^|[^\\d:.,/\\p{L}])(${LEAD.source}[\\s:=]*)?1\\s?:\\s?(\\d{1,3}(?:[ \\u00a0.,]\\d{3})+|\\d+)(?![\\d:/]|[.,]\\d)`, 'giu');
const INCHES = /(\d+)(?:\/(\d+))?\s?["″”]\s?=\s?(\d+)\s?['′’]/g;
/** Без слова «масштаб» верим только привычным числам: 1:3 — это скорее раствор, а 1:30 — время */
const USUAL = new Set([5, 10, 20, 25, 40, 50, 75, 100, 200, 250, 400, 500, 800, 1000, 1250, 2000, 2500, 5000, 10_000, 20_000, 25_000, 50_000, 100_000, 200_000, 500_000, 1_000_000]);

export interface Written {
  by: number;
  /** Равенство дюймов и футов само говорит, в чём мерить */
  unit?: Unit;
}

/** Масштабы, написанные на листе: в штампе чертежа и под узлами */
export function scalesIn(lines: string[]): Written[] {
  const found = new Map<number, Written>();
  for (const s of lines) {
    for (const [, , lead, n] of s.matchAll(RATIO)) {
      const by = +n.replace(/\D/g, '');
      if (by > 0 && by <= 1e7 && (lead || USUAL.has(by)) && !found.has(by)) found.set(by, { by });
    }
    for (const [, a, b, feet] of s.matchAll(INCHES)) {
      const by = (+feet * 12) / (+a / +(b ?? 1));
      if (Number.isFinite(by) && by >= 1) found.set(by, { by, unit: 'ft' });
    }
  }
  return [...found.values()];
}

/* ---------- Сколько всего ---------- */

/** Суммы: отрезки вместе с ломаными и отдельно площади. Одно измерение складывать не с чем. */
export function totals(list: { measure: Measure; pts: Point[] }[]): { length?: string; area?: string } {
  const sum = (flat: boolean) => {
    const some = list.filter((x) => (x.measure.what === 'area') === flat);
    const first = some[0]?.measure;
    const mm = some.reduce((s, { measure, pts }) => s + valueOf(measure, pts) * MM[measure.unit] ** (flat ? 2 : 1), 0);
    return some.length > 1 ? written(mm / MM[first.unit] ** (flat ? 2 : 1), first, flat) : undefined;
  };
  return { length: sum(false), area: sum(true) };
}

/* ---------- Как это выглядит ---------- */

export interface Drawn {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Точки в долях рамки */
  points?: Point[];
  width: number;
  /** Кегль подписи */
  size?: number;
  measure: Measure;
}

export interface Art {
  /** Контуры в записи SVG, ноль в левом верхнем углу рамки */
  line: string;
  ticks: string;
  closed: boolean;
  /** Место подписи: её середина, поворот по часовой и размер плашки */
  label: { text: string; x: number; y: number; angle: number; w: number; h: number; size: number };
  /** Всё вместе с засечками и подписью: выходит за рамку объекта */
  box: Box;
}

/** Насколько видна заливка площади и насколько плотна плашка под подписью */
export const TINT = 0.14;
export const PAPER = 0.86;

/** Ширина строки в долях кегля. Точные метрики в программе и в файле дал бы шрифт, но плашке хватает и этого. */
const wide = (s: string) => [...s].reduce((sum, c) => sum + (/\d/.test(c) ? 0.556 : /[\s.,’'\u00a0\u202f]/.test(c) ? 0.29 : c === '²' ? 0.34 : /[mмю]/.test(c) ? 0.8 : 0.56), 0);

const inside = ([x, y]: Point, pts: Point[]) => pts.reduce((odd, [ax, ay], i) => { const [bx, by] = pts[(i + 1) % pts.length]; return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !odd : odd; }, false);
const away = ([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) => {
  const len = (bx - ax) ** 2 + (by - ay) ** 2;
  const k = len ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len)) : 0;
  return Math.hypot(x - ax - k * (bx - ax), y - ay - k * (by - ay));
};
const room = (p: Point, pts: Point[]) => Math.min(...pts.map((a, i) => away(p, a, pts[(i + 1) % pts.length])));

/** Куда поставить подпись площади: в центр, а если он снаружи или у самого края, то туда, где внутри просторнее всего */
function middle(pts: Point[], need: number): Point {
  const s = turnOf(pts);
  const flat: Point = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  if (Math.abs(s) < 1e-6) return flat;
  const c = pts.reduce<Point>(([cx, cy], [x, y], i) => { const [a, b] = pts[(i + 1) % pts.length]; const k = x * b - a * y; return [cx + (x + a) * k, cy + (y + b) * k]; }, [0, 0]).map((v) => v / (6 * s)) as Point;
  if (inside(c, pts) && room(c, pts) >= need) return c;
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best = c;
  let most = inside(c, pts) ? room(c, pts) : -1;
  for (let i = 1; i < 32; i++) for (let k = 1; k < 32; k++) {
    const p: Point = [x0 + ((x1 - x0) * i) / 32, y0 + ((y1 - y0) * k) / 32];
    if (!inside(p, pts)) continue;
    const r = room(p, pts);
    if (r > most + 1e-9) [best, most] = [p, r];
  }
  return best;
}

/** Линия, засечки и подпись: одни и те же на экране и в файле */
export function art(o: Drawn): Art {
  const pts = (o.points ?? [[0, 0], [1, 1]]).map(([x, y]): Point => [x * o.w, y * o.h]);
  const closed = o.measure.what === 'area';
  const size = o.size ?? 10;
  const text = said(o.measure, pts);
  const [w, h] = [wide(text) * size + size * 0.7, size * 1.36];
  const bar = o.width + size * 0.32;
  let ticks = '';
  let label: Art['label'];
  if (closed) {
    const [x, y] = middle(pts, h * 0.7);
    label = { text, x, y, angle: 0, w, h, size };
  } else {
    const parts = pts.slice(1).map((b, i) => [pts[i], b] as const).filter(([a, b]) => step(a, b) > 0);
    const [a, b] = parts.reduce((m, p) => (step(...p) > step(...m) + 1e-6 ? p : m), parts[0] ?? [pts[0], pts.at(-1)!]);
    let angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    if (angle >= 90 - 1e-9) angle -= 180;
    else if (angle < -90 - 1e-9) angle += 180;
    angle = Math.max(-90, Math.round(angle * 1e6) / 1e6);
    const r = (angle * Math.PI) / 180;
    const up = h / 2 + o.width / 2 + size * 0.18;
    label = { text, x: (a[0] + b[0]) / 2 + Math.sin(r) * up, y: (a[1] + b[1]) / 2 - Math.cos(r) * up, angle: angle + 0, w, h, size };
    for (const [[x, y], [tx, ty]] of parts.length ? [[parts[0][0], parts[0][1]], [parts.at(-1)![1], parts.at(-1)![0]]] : []) {
      const len = Math.hypot(tx - x, ty - y);
      const [dx, dy] = [((ty - y) / len) * bar, ((tx - x) / len) * bar];
      ticks += `M${x - dx} ${y + dy}L${x + dx} ${y - dy}`;
    }
  }
  const r = (label.angle * Math.PI) / 180;
  const [lw, lh] = [Math.abs(Math.cos(r)) * w + Math.abs(Math.sin(r)) * h, Math.abs(Math.sin(r)) * w + Math.abs(Math.cos(r)) * h];
  const pad = closed ? o.width * 2 : bar + o.width;
  const xs = [...pts.map((p) => p[0]).flatMap((x) => [x - pad, x + pad]), label.x - lw / 2, label.x + lw / 2];
  const ys = [...pts.map((p) => p[1]).flatMap((y) => [y - pad, y + pad]), label.y - lh / 2, label.y + lh / 2];
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: 0, h: 0 };
  box.w = Math.max(...xs) - box.x;
  box.h = Math.max(...ys) - box.y;
  return { line: pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('') + (closed ? 'Z' : ''), ticks, closed, label, box };
}

/** Что под рукой: сама линия, подпись или место внутри контура */
export function over(o: Drawn, [px, py]: Point, slack = 0): 'line' | 'label' | 'inside' | '' {
  const { label, closed } = art(o);
  const p: Point = [px - o.x, py - o.y];
  const r = (-label.angle * Math.PI) / 180;
  const [dx, dy] = [p[0] - label.x, p[1] - label.y];
  if (Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= label.w / 2 + slack && Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= label.h / 2 + slack) return 'label';
  const pts = (o.points ?? [[0, 0], [1, 1]]).map(([x, y]): Point => [x * o.w, y * o.h]);
  const near = pts.some((a, i) => (i || closed) && away(p, pts.at(i - 1)!, a) <= o.width / 2 + 4 + slack);
  return near ? 'line' : closed && inside(p, pts) ? 'inside' : '';
}

export const WHAT: Record<Measure['what'], string> = texts({ length: 'Длина', path: 'Ломаная', area: 'Площадь' });
/** Подробности для карточки и списка: у площади ещё и периметр */
export const details = (m: Measure, pts: Point[]): string => (m.what === 'area' ? t`Периметр ${rimSaid(m, pts)}` : '');
