/**
 * Подчёркивание мешает чтецам: оно закрывает просветы между словами, и «15 ноября 2026» выходит одним словом, а запятая на черте
 * кажется точкой. Поэтому под буквами черту вычитаем: краска на снимке складывается, и то, что над чертой остаётся после неё, это
 * сами буквы. Там, где букв над чертой нет, это прочерк бланка, и он остаётся.
 */
import { relit, TALL, type Strip } from './strips';

/** Темнее этого — краска */
const INK = 128;
/** Толще черта не бывает, точки полосы */
const THICK = 12;
/** Длиннее этого, в высотах строки, нижние палочки соседних букв в ряд не складываются */
const LONG = 3;
/** Шире просвета между словами не бывает: дальше по черте идёт прочерк */
const APART = TALL * 1.3;
/** На сколько черта выходит за крайнюю букву */
const PAD = TALL * 0.3;
/** Мягкий край черты, точки полосы */
const SOFT = 5;
/** Разрыв короче этого — непропечатанное место, а не конец черты */
const HOLE = TALL * 0.1;
/** Столько краски буквы видно по обе стороны черты, если буква идёт сквозь неё */
const THROUGH = 64;
/** Столько краски выступает из-под черты, если на ней кончается хвостик запятой или ножка «д» */
const STUB = 32;
/** Настолько темнее обычной размытой ноги у края черты всё, что доходит до неё */
const REACH = 90;

/**
 * С какой длины, в высотах строки, черта на листе с этими языками — подчёркивание. У арабской вязи черта вдоль строки — часть самих
 * букв, а у иероглифов и слогов нижние палочки соседних знаков стоят в ряд
 */
export const leastOf = (langs: string[]): number => (langs.some((l) => /^(ara|fas)/.test(l)) ? Infinity : langs.some((l) => /^(chi|jpn|kor)/.test(l)) ? LONG : 0.8);

interface Rule {
  from: number;
  to: number;
  /** Нижний край черты в этом столбце */
  end: (x: number) => number;
  /** Столбцы, где над чертой есть буква */
  inked: number[];
}
const dark = ({ lum, w, h }: Strip, x: number, y: number) => y >= 0 && y < h && lum[y * w + x] < INK;

/** Тонкие ровные черты в нижней половине полосы, не короче least высот строки */
function rulesOf(s: Strip, least: number): Rule[] {
  const { w, h } = s;
  const all: { y: number; last: number; seen: [x: number, end: number, thick: number][] }[] = [];
  let open: typeof all = [];
  const half = h >> 1;
  for (let x = 0; x < w; x++) {
    open = open.filter((r) => x - r.last <= TALL);
    for (let y = half, top = dark(s, x, half - 1) ? -h : half; y <= h; y++) {
      if (dark(s, x, y)) continue;
      if (y > top && y - top <= THICK) {
        let r = open.find((o) => Math.abs(o.y - y) <= 2);
        if (!r) all.push((r = { y, last: x, seen: [] })), open.push(r);
        r.y += (y - r.y) * 0.1;
        r.last = x;
        r.seen.push([x, y, y - top]);
      }
      top = y + 1;
    }
  }
  return all.flatMap(({ seen }): Rule[] => {
    const [x0, x1] = [seen[0][0], seen[seen.length - 1][0]];
    if (x1 - x0 + 1 < TALL * least) return [];
    const ends = new Float32Array(x1 - x0 + 1);
    const alone = new Uint8Array(ends.length);
    seen.forEach(([x, y], i) => {
      const [x2, y2] = seen[i + 1] ?? [x + 1, y];
      alone[x - x0] = 1;
      for (let u = x; u < x2 && u <= x1; u++) ends[u - x0] = y + ((y2 - y) * (u - x)) / (x2 - x);
    });
    const end = (x: number) => Math.round(ends[Math.max(0, Math.min(ends.length - 1, x - x0))]);
    // Снизу к черте бывают прижаты буквы, и тогда она кажется толще, поэтому толщину берём по самым тонким местам
    const thick = seen.map((v) => v[2]).sort((a, b) => a - b)[Math.floor(seen.length / 3)];
    const solid = (x: number) => {
      const y = end(x) - 1 - (thick >> 1);
      return [y - 1, y, y + 1].some((v) => dark(s, x, v));
    };
    const any = (x: number, from: number, to: number) => {
      for (let y = Math.max(0, Math.round(from)); y < to; y++) if (dark(s, x, y)) return true;
      return false;
    };
    const parts: (Rule & { fit: boolean; sure: boolean })[] = [];
    let [from, to] = [x0, x0 - 1];
    const add = () => {
      const long = to - from + 1;
      if (long < 3) return;
      let [full, own, low, gap] = [0, 0, 0, 0];
      const inked: number[] = [];
      for (let x = from; x <= to; x++) {
        full += +solid(x);
        own += alone[x - x0];
        // Под чертой ничего нет, кроме хвостов. У перекладин «е» и «н», которые тоже стоят в ряд, ниже идёт сама буква
        low += +any(x, end(x) + 2, Math.min(h * 0.9, end(x) + 2 + TALL * 0.15));
        if (!any(x, h * 0.14, end(x) - thick - 2)) continue;
        if (inked.length) gap = Math.max(gap, x - inked[inked.length - 1]);
        inked.push(x);
      }
      // Ноги жирных букв тоже сливаются в ряд, но черта видна и между ними, и под просветами между словами. Чем она короче, тем строже
      const share = 0.95 - 0.45 * Math.min(1, (long / TALL - 0.8) / (LONG - 0.8));
      const fit = low < long * 0.35 && full > long * 0.95;
      parts.push({ from, to, end, inked, fit: fit && own > long * 0.4, sure: fit && long >= TALL * least && (own > long * share || (long > TALL * LONG && gap > TALL * 0.2)) });
    };
    for (let x = x0; x <= x1; x++) if (solid(x)) {
      if (x - to > HOLE) add(), (from = x);
      to = x;
    }
    add();
    // У хвостов букв черту часто прерывают, и короткий кусок узнаём по длинному соседу
    const out: Rule[] = [];
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i].sure) continue;
      let [a, b] = [i, i];
      const next = (p: Rule | undefined, q: Rule | undefined) => !!p && !!q && q.from - p.to < TALL * 0.6;
      while (parts[a - 1]?.fit && next(parts[a - 1], parts[a]) && !parts[a - 1].sure) a--;
      while ((parts[b + 1]?.fit || parts[b + 1]?.sure) && next(parts[b], parts[b + 1])) b++;
      out.push({ from: parts[a].from, to: parts[b].to, end, inked: parts.slice(a, b + 1).flatMap((p) => p.inked) });
      i = b;
    }
    return out;
  });
}

/** Строк над нижним краем черты и под ним, в которых ещё видна она сама */
const [UP, DOWN] = [THICK + SOFT + 3, SOFT + 1];
/** Сколько краски у самой черты в столбце x и в строке d от её нижнего края */
type Own = (x: number, d: number) => number;
const ink = ({ lum, w, h }: Strip, x: number, y: number) => (y >= 0 && y < h ? 255 - lum[y * w + x] : 0);

/** Буквы краску только добавляют, поэтому вокруг каждого места берём почти самое светлое. Под чертой буквы редки, и там хватает соседних столбцов */
function inkOf(s: Strip, { from, to, end }: Rule): Own {
  const step = TALL / 4;
  const list = Array.from({ length: Math.ceil((to - from + 1) / step) }, (_, i) => {
    const mid = from + (i + 0.5) * step;
    const near = (reach: number) => {
      const out: number[] = [];
      for (let x = Math.max(from, Math.round(mid - reach)); x <= Math.min(to, mid + reach); x++) if (dark(s, x, end(x) - 1) || dark(s, x, end(x) - 2)) out.push(x);
      return out;
    };
    const [wide, close] = [near(TALL), near(step * 1.5)];
    return Array.from({ length: UP + DOWN }, (_, j) => {
      const d = j - UP;
      const all = (d < -1 ? wide : close).map((x) => ink(s, x, end(x) + d)).sort((a, b) => a - b);
      return all[Math.floor(all.length * (d < -1 ? 0.2 : 0.4))] ?? 0;
    });
  });
  return (x, d) => list[Math.max(0, Math.min(list.length - 1, Math.floor((x - from) / step)))][d + UP] ?? 0;
}

/** Вычесть черту из столбцов x0..x1 */
function erase(s: Strip, { end }: Rule, own: Own, x0: number, x1: number, out: Uint8Array): void {
  const cols = Array.from({ length: x1 - x0 + 1 }, (_, i) => {
    const [x, e] = [x0 + i, end(x0 + i)];
    const all = (d: number) => ink(s, x, e + d);
    const rest = (d: number) => Math.max(0, all(d) - own(x, d));
    /** Краска буквы, которая идёт сквозь черту: часть её черта закрыла */
    const through = (d: number) => (rest(d) * 255) / Math.max(1, 255 - own(x, d));
    // Строки, где темна сама черта: от top до low
    let low = 0;
    while (low > -UP && own(x, low - 1) < INK) low--;
    let top = low;
    while (top > -UP && own(x, top - 1) >= INK) top--;
    let foot = false;
    for (let d = top - 3; d > top - 13; d--) if (rest(d) > INK) foot = true;
    let stub = 0;
    for (let d = low; d < low + 4; d++) stub += rest(d);
    return { x, e, top, low, all, rest, through, foot, stub, over: Math.min(through(top - 1), through(top - 2)), under: Math.min(through(low), through(low + 1)) };
  });
  // На ксерокопии просвет между буквами и чертой заплывает у многих букв, и по верхнему краю черты хвоста от ноги не отличить
  const feet = cols.filter((c) => c.foot).map((c) => c.over).sort((a, b) => a - b);
  const reach = (feet[feet.length >> 1] ?? 0) + REACH;
  const clear = feet.filter((v) => v > reach).length < feet.length * 0.2;
  const tail = cols.map((c, i) => c.over > THROUGH / 2 && (c.under > THROUGH || (clear && c.over > reach) || (c.stub + (cols[i - 1]?.stub ?? 0) + (cols[i + 1]?.stub ?? 0)) / 3 > STUB));

  cols.forEach(({ x, e, top, low, all, rest, through, over, under }, i) => {
    const put = (d: number, v: number) => {
      if (e + d >= 0 && e + d < s.h) out[(e + d) * s.w + x] = 255 - (v < 16 ? 0 : v);
    };
    if (tail[i] && (tail[i - 1] || tail[i + 1])) {
      for (let d = top - 1; d >= -UP && own(x, d) > 8; d--) put(d, through(d));
      for (let d = low; d < DOWN && own(x, d) > 8; d++) put(d, through(d));
      for (let d = top; d < low; d++) put(d, Math.min(all(d), under > THROUGH ? over + ((under - over) * (d - top + 0.5)) / (low - top) : over));
      return;
    }
    // На мутном снимке низ буквы заходит и под черту: там он сходит на нет так же, как над ней
    const slope = own(x, top - 3) > 16 ? rest(top - 1) / Math.max(1, rest(top - 2)) : 1;
    for (let d = top; d < low; d++) put(d, slope < 0.85 ? rest(top - 1) * slope ** (d - top + 1) : 0);
    // Местами черта толще, чем вокруг
    let lone = top;
    while (lone > top - 4 && all(lone - 1) >= INK) lone--;
    if (lone === top - 4) lone = top;
    for (let d = top - 1; d >= -UP && (own(x, d) > 8 || d >= lone); d--) put(d, d >= lone ? 0 : rest(d));
    for (let d = low; d < low + SOFT && all(d) <= Math.max(INK, all(d - 1)); d++) put(d, 0);
  });
}

/** За концом черты идёт её мягкий край */
function fade(s: Strip, { end }: Rule, own: Own, at: number, way: 1 | -1, out: Uint8Array): void {
  for (let n = 1; n <= SOFT; n++) {
    const x = at + n * way;
    if (x < 0 || x >= s.w) return;
    for (let d = 2; d >= -THICK && !dark(s, x, end(at) + d); d--) if (own(at, d) > 8) out[(end(at) + d) * s.w + x] = 255;
  }
}

/** Те же строки без черты под буквами */
export function bared(s: Strip, langs: string[] = []): Strip {
  let lum: Uint8Array | null = null;
  for (const rule of rulesOf(s, leastOf(langs))) {
    const { from, to, inked } = rule;
    /** Куски черты, над которыми стоят буквы */
    const spans: [number, number][] = [];
    for (const x of inked) {
      const last = spans[spans.length - 1];
      if (last && x - last[1] <= APART) last[1] = x;
      else spans.push([x, x]);
    }
    const words = spans.filter(([a, b]) => b - a >= TALL * 0.15);
    if (!words.length) continue;
    const out = (lum ??= Uint8Array.from(s.lum));
    const own = inkOf(s, rule);
    for (const [a, b] of words) {
      // Короткий конец черты не прочерк, а её запас за словом
      const [x0, x1] = [a - from < TALL ? from : Math.floor(a - PAD), to - b < TALL ? to : Math.ceil(b + PAD)];
      erase(s, rule, own, x0, x1, out);
      if (x0 === from) fade(s, rule, own, from, -1, out);
      if (x1 === to) fade(s, rule, own, to, 1, out);
    }
  }
  return lum ? relit(s, lum) : s;
}
