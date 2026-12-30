import type { Align } from '../layout';

/**
 * Куда встают слова, когда одно из них стало длиннее или короче. Здесь только числа: ширины, просветы и края набора.
 * Строка меняется как можно меньше: чего замена не коснулась, остаётся там, где стояло на снимке.
 */

export interface Piece {
  width: number;
  /** Просвет после слова, какой он сейчас на листе */
  gap?: number;
  /** Слово набирают заново, поэтому его можно сделать чуть уже */
  typed?: boolean;
}

/** Строка, какой она стоит на листе */
export interface Place {
  from: number;
  to: number;
  /** Ширина её первого слова: по ней видно, могло ли оно поместиться строкой выше */
  first: number;
  /** Просветы между её словами */
  gaps: number[];
  /** Края набора: за них строка выходит, только когда иначе никак */
  edge: [number, number];
  /** Дальше нельзя совсем: там чужая краска или край листа */
  wall: [number, number];
  /** Строка кончается переносом: её последнее слово и первое слово следующей разлучать нельзя */
  torn?: boolean;
}

export interface Block {
  /** Размер букв */
  size: number;
  align: Align;
  rows: Place[];
  /** Сколько строк ещё поместится под последней */
  spare: number;
}

export interface Placed {
  row: number;
  x: number;
  width: number;
}

const sum = (list: number[]) => list.reduce((s, v) => s + v, 0);

/** Новое слово можно сузить до этой доли ширины. Дальше его уже не прочесть. */
export const LEAST = 0.4;
/** Сжатые сильнее буквы бросаются в глаза: лучше немного выйти за край набора или сделать их мельче */
const SNUG = 0.8;
/** Во сколько раз уменьшить буквы, чтобы слово стало уже во столько раз: остальное доберёт сжатие */
export const smaller = (narrow: number): number => Math.min(1, (narrow / SNUG) ** 0.7);

/**
 * Где правое поле у абзацев с рваным краем. Его не видно, но оно не левее самой длинной строки и не правее места, где
 * поместилось бы слово, которое всё-таки перенесли. guess — где оно было бы при одинаковых полях слева и справа.
 */
export function marginOf(blocks: Pick<Place, 'to' | 'first'>[][], guess: number, size: number): number {
  const far = Math.max(...blocks.flat().map((r) => r.to));
  const near = Math.min(...blocks.flatMap((rows) => rows.slice(1).map((r, i) => rows[i].to + size * 0.25 + r.first)).filter((x) => x > far));
  return Math.max(far, Math.min(Math.max(guess, far + size * 1.5), near - size * 0.1));
}

/** lines — слова каждой строки после замены. В ответе у каждого слова его новое место. */
export function flowed(b: Block, lines: Piece[][]): Placed[][] {
  const filled = b.align === 'justify';
  const known = b.rows.flatMap((p) => p.gaps).sort((x, y) => x - y);
  /** Обычный просвет. При выключке по ширине он растянут везде, кроме последней строки, поэтому берём из узких. */
  const usual = filled ? Math.min(known[Math.floor(known.length * 0.2)] ?? Infinity, b.size * 0.35) : known[known.length >> 1] ?? b.size * 0.3;
  const airOf = (list: Piece[]) => list.slice(0, -1).map((p) => p.gap ?? usual);
  /** Во сколько раз новые слова уже, чем набрались бы, и на сколько строкам можно выйти за край */
  let [by, over] = [1, 0];
  const wide = (p: Piece) => (p.typed ? p.width * by : p.width);
  const length = (list: Piece[], gaps: number[]) => sum(list.map(wide)) + sum(gaps);
  const natural = (list: Piece[]) => length(list, filled ? airOf(list).map(() => usual) : airOf(list));
  const tight = (list: Piece[]) => length(list, filled ? airOf(list).map(() => usual * 0.8) : airOf(list).map((g) => g * 0.85));
  const calm = (r: number) => Math.abs(length(lines[r], airOf(lines[r])) - (b.rows[r].to - b.rows[r].from)) < b.size * 0.02;

  const same = (list: Piece[], r: number) => list.length === lines[r]?.length && list.every((p, i) => p === lines[r][i]);

  /** Докуда строке можно дойти */
  const end = (p: Place) => Math.min(p.wall[1], Math.max(p.edge[1], p.to) + over);
  const room = (p: Place) => end(p) - p.from + b.size * 0.1;
  /** Какой длины строка была бы на листе с обычными просветами */
  const bare = (p: Place) => p.to - p.from - (filled ? sum(p.gaps) - usual * p.gaps.length : 0);
  /** Строка кончилась, потому что следующее слово на неё не поместилось. Иначе её оборвали нарочно, как в адресе. */
  const soft = (r: number) => (filled || b.align === 'left') && r + 1 < b.rows.length && !b.rows[r].torn && bare(b.rows[r]) + usual * 0.9 + b.rows[r + 1].first > room(b.rows[r]) - b.size * 0.2;
  /** Строка растянута до правого края */
  const flush = (r: number) => filled && (r >= b.rows.length || b.rows[r].edge[1] - b.rows[r].to < b.size * 0.8);

  /** Разложить слова по строкам. null — последней строке не хватило места, а под ней занято. */
  const broken = (): { rows: Piece[][]; places: Place[] } | null => {
    const rows = lines.map((l) => [...l]);
    const places = [...b.rows];
    for (let r = 0, pushed = false; r < rows.length; r++) {
      const row = rows[r];
      // Слова, пришедшие сверху, вытесняют лишние дальше вниз, даже если раньше строка кончалась где хотела
      const full = pushed;
      pushed = false;
      if (same(row, r) && calm(r)) continue;
      const last = r === rows.length - 1;
      if (tight(row) > room(places[r]) && row.length > 1 && (last || full || soft(r) || (flush(r) && !places[r].torn))) {
        if (last) {
          if (rows.length >= b.rows.length + b.spare) return null;
          rows.push([]);
          places.push({ ...places[r], from: r ? places[r].from : places[r].edge[0], to: places[r].from, first: 0 });
        }
        while (row.length > 1 && tight(row) > room(places[r])) rows[r + 1].unshift(row.pop()!);
        pushed = true;
      } else if (!last && soft(r)) while (rows[r + 1].length && natural([...row, rows[r + 1][0]]) <= room(places[r])) row.push(rows[r + 1].shift()!);
    }
    return { rows, places };
  };

  let made = broken();
  // Под абзацем занято: новые слова делаем уже, пока все строки не уместятся на прежних местах
  if (filled || b.align === 'left') for (let n = 1; !made && by > LEAST; n++) {
    by = Math.max(LEAST, 1 - n * 0.04);
    over = by < SNUG ? b.size * 1.5 : 0;
    made = broken();
  }
  if (!made) [by, over] = [1, 0];
  const { rows, places } = made ?? { rows: lines, places: b.rows };
  const spots = new Map<Piece, Placed>();
  rows.forEach((list, r) => {
    // Слова из растянутой строки приходят со своими просветами, а в новой строке все просветы одинаковые
    let gaps = filled && !same(list, r) ? list.slice(1).map(() => usual) : airOf(list);
    const { from, to, edge, wall } = places[r];
    const more = rows.slice(r + 1).some((l) => l.length);
    let [x, air, narrow] = [from, 1, 1];
    if (same(list, r) && calm(r)) [x, air] = [from, 1];
    else if (more && list.length > 1 && flush(r)) {
      const goal = edge[1] - to < b.size * 0.8 ? Math.max(to, from + 1) : edge[1];
      const each = (goal - from - sum(list.map(wide))) / gaps.length;
      if (each > usual * 0.55 && each < b.size * 3) air = (each * gaps.length) / sum(gaps);
      else {
        gaps = gaps.map(() => usual);
        if (each < usual) [air, narrow] = pressed(list, wide, gaps, goal - from, wall[1] - from);
      }
    } else {
      const mid = (from + to) / 2;
      const [near, far] = b.align === 'right' ? [to - edge[0], to - wall[0]]
        : b.align === 'center' ? [edge, wall].map(([l, n]) => 2 * Math.min(mid - l, n - mid))
        : [end(places[r]) - from, wall[1] - from];
      [air, narrow] = pressed(list, wide, gaps, near, far);
      const w = sum(list.map((p) => wide(p) * (p.typed ? narrow : 1))) + sum(gaps) * air;
      x = b.align === 'right' ? to - w : b.align === 'center' ? mid - w / 2 : from;
    }
    list.forEach((p, i) => {
      const width = p.typed ? wide(p) * narrow : p.width;
      spots.set(p, { row: r, x, width });
      x += width + (gaps[i] ?? 0) * air;
    });
  });
  return lines.map((l) => l.map((p) => spots.get(p)!));
}

/** Во сколько раз сжать просветы и новые слова. До near стараемся уложиться почти незаметно, до far — обязательно. */
function pressed(list: Piece[], wide: (p: Piece) => number, gaps: number[], near: number, far: number): [air: number, narrow: number] {
  const [air, typed] = [sum(gaps), sum(list.map((p) => (p.typed ? wide(p) : 0)))];
  const full = sum(list.map(wide)) + air;
  let [a, t] = [0, 0];
  const press = (to: number, gap: number, letters: number) => {
    a = Math.max(a, Math.min(air * gap, a + Math.max(0, full - a - t - to)));
    t = Math.max(t, Math.min(typed * letters, t + Math.max(0, full - a - t - to)));
  };
  press(Math.min(near, far), 0.25, 0.1);
  press(far, 0.45, 0.35);
  press(far, 0.6, 0.75);
  return [air ? 1 - a / air : 1, typed ? 1 - t / typed : 1];
}
