/**
 * Как изогнут лист. У корешка книги и на мятом листе наклон строки меняется от слова к слову. Соседние строки гнутся вместе
 * с ней, а распознаватель сбивает каждое слово по-своему: так изгиб и отличаем от его промахов.
 */

/** Место, где слово стоит на строке: середина слова и базовая линия под ней */
export interface Foot {
  x: number;
  y: number;
  size: number;
}

/** На сколько строка в этом месте опускается на каждую точку вправо. null — слов поблизости нет, и этого не видно. */
export type Bend = (x: number, y: number) => number | null;

/** Наклон между серединами соседних слов */
interface Step {
  row: number;
  x: number;
  y: number;
  slope: number;
  trust: number;
}

/** Докуда вокруг места смотрим, в кеглях: вдоль строки и поперёк */
const [ALONG, ACROSS] = [4.5, 8];

/** null — строки прямые, хотя бы и лежали криво */
export function bendOf(rows: Foot[][]): Bend | null {
  const sizes = rows.flat().map((f) => f.size).sort((a, b) => a - b);
  const size = sizes[sizes.length >> 1];
  const steps = rows.flatMap((r, row) => r.slice(1).flatMap((b, i): Step[] => {
    const a = r[i];
    const wide = b.x - a.x;
    return wide < size * 0.5 || wide > size * 12 ? [] : [{ row, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, slope: (b.y - a.y) / wide, trust: Math.min(4, wide / size) ** 2 }];
  }));

  /** Наклон, каким его видно вокруг: far — докуда смотрим поперёк строк. Строку except не спрашиваем. */
  const around = (x: number, y: number, except = -1, far = ACROSS): number | null => {
    // Через соседние наклоны проводим прямую: у края листа соседи есть только с одной стороны
    let [n, u1, s1, u2, us] = [0, 0, 0, 0, 0];
    for (const s of steps) {
      if (s.row === except) continue;
      const [u, v] = [(s.x - x) / (size * ALONG), (s.y - y) / (size * far)];
      if (v * v > 6) continue;
      const w = s.trust * Math.exp(-u * u - v * v);
      n += w;
      u1 += w * u;
      s1 += w * s.slope;
      u2 += w * u * u;
      us += w * u * s.slope;
    }
    if (n < 0.01) return null;
    u2 += n * 0.02;
    return (s1 * u2 - us * u1) / (n * u2 - u1 * u1);
  };

  let [straight, bent, all] = [0, 0, 0];
  // Чтобы убедиться, хватит и сорока строк листа
  const every = Math.ceil(rows.length / 40);
  rows.forEach((_, row) => {
    const own = row % every ? [] : steps.filter((s) => s.row === row);
    if (own.length < 3) return;
    const total = own.reduce((n, s) => n + s.trust, 0);
    const mean = own.reduce((n, s) => n + s.slope * s.trust, 0) / total;
    for (const { x, y, slope, trust } of own) {
      const other = around(x, y, row);
      if (other === null) continue;
      straight += trust * (slope - mean) ** 2;
      bent += trust * (slope - other) ** 2;
      all += trust;
    }
  });
  if (!all || Math.sqrt(straight / all) < 0.006 || bent > straight * 0.5) return null;
  // Над номером страницы и под ним соседних строк нет, но гнётся лист по всей высоте похоже
  return (x, y) => around(x, y) ?? around(x, y, -1, Infinity);
}
