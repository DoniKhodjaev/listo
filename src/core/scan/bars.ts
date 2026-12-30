import type { Raster } from '../env';
import type { Hole, Paper } from './paper';

/**
 * Черта под словами. Напечатана она той же краской, что и буквы, и хвосты букв проходят её насквозь. Линейку бланка и границу
 * таблицы считаем частью листа: слово уходит и переезжает без неё, а новое ложится поверх. А подчёркивание принадлежит своим
 * словам: уходит и едет вместе с ними.
 */

/** Буквы, у которых есть своя длинная черта: индийские на ней висят, арабские стоят, а у иероглифов она в каждом втором */
export const BARRED = /[^\P{L}\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u;
/** Буквы и цифры круглые снизу или на одной ноге: рядом с ними в самом низу слова всегда есть просвет */
const ROUND = /[ОСЭЗЮУФЧТГРосеэзюуфчтгрCGIJOPQSTUVWYFcefgijlopqrstvwy013-9]/gu;
/** Заметны ли в самом низу слова просветы: тогда сплошной ряд краски под ним — не ноги его букв, а черта */
export const airy = (text: string, width: number, size: number): boolean => (text.match(ROUND)?.length ?? 0) * size * 0.2 > width * 0.1;

/** Черты в ряду точек, от какой до какой: краска в них идёт подряд или частыми точками дальше кегля. Буквы короче, а их хвосты стоят реже. */
export function barsOf(dark: (x: number) => boolean, from: number, to: number, size: number, gap = size * 0.2): [number, number][] {
  const runs: [number, number][] = [];
  for (let x = Math.round(from); x < to; x++) if (dark(x)) {
    const last = runs.at(-1);
    if (last && x - last[1] <= Math.max(1, gap)) last[1] = x;
    else runs.push([x, x]);
  }
  return runs.filter(([a, b]) => b - a > size);
}

/** Доля буквы, меньше которой точку считаем чистой: зерно бумаги меняет черту не сильнее */
const THIN = 0.15;

/** Черта под словом */
export interface Bar {
  /** Первый и последний её ряд */
  top: number;
  end: number;
  /** Первый и последний столбец */
  a: number;
  b: number;
  /** Столбцы, до которых не достают буквы */
  clean: Set<number>;
  /** Через сколько точек она повторяет себя: сплошная — сразу, пунктир — через свой шаг */
  step: number;
}

/** Шаг черты по тем столбцам, где её видно. Ноль — это не черта: точки стоят как попало. */
function stepOf(clean: Set<number>, dark: (u: number) => boolean): number {
  const full = [...clean].filter(dark);
  // На затёртой копии местами вытерта и сплошная
  const solid = +(full.length > clean.size * 0.8);
  /** Середины точек пунктира, которые видно целиком */
  const dots = full.filter((u) => clean.has(u - 1) && !dark(u - 1)).flatMap((u) => {
    let end = u;
    while (dark(end + 1)) end++;
    return clean.has(end + 1) ? [(u + end) / 2] : [];
  });
  if (dots.length < 4) return solid;
  // Между соседними видными точками часто есть и закрытые буквой
  const gaps = dots.slice(1).map((c, i) => c - dots[i]).sort((a, b) => a - b);
  const near = gaps.filter((g) => Math.abs(g - gaps[gaps.length >> 2]) < gaps[gaps.length >> 2] * 0.2);
  const rough = near.reduce((a, b) => a + b, 0) / near.length;
  /** Уточнить шаг, считая от этой точки: чем дальше от неё, тем он точнее */
  const exact = (from: number) => {
    let step = rough;
    /** Насколько точка пунктира стоит не на своём месте, в шагах */
    const off = (c: number) => Math.abs((c - from) / step - Math.round((c - from) / step));
    for (const c of dots) if (Math.abs(c - from) > rough * 4 && off(c) < 0.25) step = (c - from) / Math.round((c - from) / step);
    return dots.filter((c) => off(c) < 0.2).length > dots.length * 0.8 ? step : 0;
  };
  // Точка, к которой прилип хвост буквы, стоит не на месте: тогда считаем от следующей
  return exact(dots[0]) || exact(dots[1]) || solid;
}

/** Найти черту под словом. width — ширина листа, first и last — в каких рядах искать, open — у слова внизу заметны просветы. */
export function barUnder(dark: (u: number, v: number) => boolean, width: number, [first, last]: [number, number], { x, w, h }: Pick<Hole, 'x' | 'w' | 'h'>, { soft, side, open }: Pick<Paper, 'soft' | 'side'> & { open?: boolean }): Bar | null {
  const [gap, edge] = [h * 0.3, Math.round(h * 0.2)];
  const runOf = (v: number) => {
    // Черта, которая начинается сразу за словом, под ним не проходит
    const find = (from: number, to: number) => barsOf((u) => dark(u, v), from, to, Math.min(h, w + h - 2), gap).find(([a, b]) => Math.min(b, x + w) - Math.max(a, x) > edge) ?? [0, 0];
    const run = find(x - h, x + w + h);
    // Весь ряд смотрим, только если она идёт дальше
    return run[1] && (run[0] < x - h + gap || run[1] > x + w + h - gap) ? find(0, width) : run;
  };
  const near = (u: number, v: number) => {
    for (let n = u - soft; n <= u + soft; n++) if (dark(n, v)) return true;
    return false;
  };
  const rows = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => ({ v: first + i, run: runOf(first + i) })).filter(({ run }) => run[1]);
  for (const { v, run: [a, b] } of rows.sort((p, q) => q.run[1] - q.run[0] - p.run[1] + p.run[0])) {
    /** Сколько краски в этом ряду под самим словом */
    const inkAt = (v: number) => {
      let n = 0;
      for (let u = Math.ceil(x); u < x + w; u++) n += +dark(u, v);
      return n;
    };
    const full = inkAt(v);
    // Ноги букв тоже стоят в ряд, но просветов в нём больше
    const same = (v: number) => {
      const [c, d] = runOf(v);
      return Math.min(b, d) - Math.max(a, c) > (b - a) * 0.8 && inkAt(v) > full * 0.7;
    };
    let [top, end] = [v, v];
    while (end - top < side && same(top - 1)) top--;
    while (end - top < side && same(end + 1)) end++;
    // Толще бывает плашка, а не черта
    if (end - top >= side) continue;
    const clean = new Set<number>();
    for (let u = a; u <= b; u++) if (!near(u, top - 2) && !near(u, end + 2)) clean.add(u);
    const step = stepOf(clean, (u) => dark(u, v));
    // Низы самих букв тоже бывают похожи на черту. Но дальше слова они не идут, буквы стоят прямо на них, и ниже ничего нет.
    const past = a < x - edge || b > x + w + edge;
    const apart = clean.size * 2 > b - a || end - first > soft * 2 || (!!open && full > (b - a) * 0.96);
    if (past ? !step : step !== 1 || !apart) continue;
    // От хвоста, который лёг на черту, виден порой один кончик у её края. Мягкий край самой черты тянется дальше.
    const tip = (u: number, v: number) => dark(u, v) && !dark(u - edge, v) && !dark(u + edge, v);
    if (step === 1) for (const u of clean) if (tip(u, top - 1) || tip(u, end + 1)) clean.delete(u);
    return { top, end, a, b, clean, step };
  }
  return null;
}

/** Точка снимка в этом столбце и ряду, если считать ряды вдоль строки. За краем её нет. */
const along = (W: number, H: number, { x, w, lean = 0 }: Hole) => (u: number, v: number): number => {
  const q = v + Math.round((u + 0.5 - x - w / 2) * lean);
  return u < 0 || u >= W || q < 0 || q >= H ? -1 : q * W + u;
};

/**
 * Как подчёркивание выглядит под словом: на сколько его середина ниже строки у левого и у правого края рамки, сколько света
 * забирает каждый его столбец и во скольких столбцах оно видно чисто
 */
export interface Under {
  y: [number, number];
  ink: number[];
  seen: number;
}

/** Рассмотреть подчёркивание, которое вошло в рамку слова. thick — его толщина, base — где стоит строка. */
export function underOf({ width: W, height: H, data }: Raster, { bare, ink, soft }: Paper, hole: Hole, thick: number, base: (x: number) => number): Under | null {
  const { x, y, w, h, lean = 0, under = 0 } = hole;
  const [at, low] = [along(W, H, hole), Math.round(y + h)];
  // Рамку отмерили с точностью до точки, ещё одна уходит на мягкий край черты. Краска в самом верхнем ряду — уже буква.
  const from = low - under - soft - 1;
  const seen: { u: number; y: number; part: number[] }[] = [];
  for (let u = Math.ceil(x); u < x + w; u++) {
    /** Ряды, где в этом столбце есть краска. Видно черту там, где её не касается буква. */
    const rows: number[] = [];
    for (let v = from; v < low + soft; v++) if (ink[at(u, v)] > 0) rows.push(v);
    const [top, end] = [rows[0], rows.at(-1)!];
    if (!rows.length || top === from || end - top >= rows.length || end - top > thick + soft * 2) continue;
    const sum = [0, 0, 0];
    let [all, moment] = [0, 0];
    for (let v = top - soft - 1; v <= end + soft + 1; v++) {
      const p = at(u, v);
      if (p >= 0) for (let c = 0; c < 3; c++) {
        const part = 1 - data[p * 4 + c] / Math.max(1, bare[p * 3 + c]);
        sum[c] += part;
        all += part;
        moment += part * (v + 0.5);
      }
    }
    seen.push({ u, y: moment / all + Math.round((u + 0.5 - x - w / 2) * lean) - base(u + 0.5), part: sum });
  }
  if (seen.length < 3) return null;
  /** Какое из чисел стоит на этой доле их списка, если выстроить его по порядку */
  const rank = (list: number[], share: number) => list.sort((a, b) => a - b)[Math.floor(list.length * share)];
  // Мягкий низ букв тянет середину черты вверх и прибавляет ей краски, а вниз её не тянет ничто. Поэтому верим столбцам, где она ниже.
  const [left, right] = [x, x + w].map((edge) => rank([...seen].sort((a, b) => Math.abs(a.u - edge) - Math.abs(b.u - edge)).slice(0, 12).map((s) => s.y), 0.75));
  const clean = seen.filter((s) => s.y > left + ((right - left) * (s.u + 0.5 - x)) / w - 0.4);
  return { y: [left, right], ink: [0, 1, 2].map((c) => rank((clean.length > 2 ? clean : seen).map((s) => s.part[c]), 0.5)), seen: clean.length };
}

/** Тот же лист, но черты под словами теперь его часть */
export function lined({ width: W, height: H, data }: Raster, paper: Paper, holes: Hole[]): Paper {
  const { bare, ink, soft } = paper;
  let out: (Paper & { cover: Float32Array; bars: Uint8Array }) | null = null;
  for (const hole of holes) {
    // Подчёркивание, которое попало в рамку, уходит вместе со словом
    if (hole.under) continue;
    const { x, y, w, h, ink: own = [0, 0, 0] } = hole;
    const [at, low] = [along(W, H, hole), Math.round(y + h)];
    const bar = barUnder((u, v) => ink[at(u, v)] > 0, W, [low - soft, low + soft * 2 - 1], hole, paper);
    if (!bar || bar.end <= low) continue;
    const { top, end, a, b, clean, step } = bar;
    out ??= { ...paper, shade: paper.shade.slice(), cover: paper.cover?.slice() ?? new Float32Array(W * H).fill(-1), bars: new Uint8Array(W * H) };
    const { shade, cover, bars } = out;
    for (let u = Math.max(a, Math.floor(x - h / 2)); u <= Math.min(b, x + w + h / 2); u++) {
      /** Ближайший чистый столбец с этой стороны, где черта такая же */
      const seek = (way: number) => {
        for (let n = 1, q = u; q >= a && q <= b; q = Math.round(u + way * step * n++)) if (clean.has(q)) return q;
        return -1;
      };
      // Под буквой черты не видно: продолжаем её от одного чистого столбца до другого
      const [before, after] = [seek(-1), seek(1)];
      const [l, r] = [before < 0 ? after : before, after < 0 ? before : after];
      if (l < 0) continue;
      const g = l === r ? 0 : (u - l) / (r - l);
      const parts: [p: number, part: number][] = [];
      for (let v = top - soft; v <= end + soft; v++) {
        const p = at(u, v);
        if (p < 0) continue;
        let [got, gap, full] = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          const line = data[at(l, v) * 4 + c] * (1 - g) + data[at(r, v) * 4 + c] * g;
          shade[p * 3 + c] = line;
          got += (line - data[p * 4 + c]) * (line - own[c]);
          gap += (line - own[c]) ** 2;
          full += (bare[p * 3 + c] - own[c]) ** 2;
        }
        // Где черта темна, как сама буква, буквы на ней не видно
        parts.push([p, gap > full * THIN ? Math.max(0, Math.min(1, got / gap)) : -1]);
      }
      parts.forEach(([p, part], n) => {
        // Там она такая же, как выше и ниже
        if (part < 0) part = ((parts.slice(0, n).findLast((o) => o[1] >= 0)?.[1] ?? 0) + (parts.slice(n).find((o) => o[1] >= 0)?.[1] ?? 0)) / 2;
        cover[p] = part < 0.03 ? 0 : part;
        bars[p] = part < THIN ? 1 : 2;
      });
    }
  }
  return out ?? paper;
}
