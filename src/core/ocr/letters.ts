/** Прочитанные буквы. Место — от и до по ширине полосы */
export interface Letter {
  c: string;
  /** Уверенность чтеца, 0..1 */
  p: number;
  x0: number;
  x1: number;
  /** Что ещё могло здесь стоять */
  also?: [string, number][];
}

/**
 * Ответ нейросети — столбцы вероятностей: сначала «пусто», потом буквы словаря, последним пробел. Одна буква занимает
 * несколько столбцов подряд, а две одинаковые разделяет пустота.
 */
export function decode(out: ArrayLike<number>, columns: number, signs: number, chars: string[], step: number): Letter[] {
  const list: Letter[] = [];
  const name = (i: number) => chars[i - 1] ?? ' ';
  let last = 0;
  let top = 0;
  for (let t = 0; t < columns; t++) {
    const from = t * signs;
    let best = 0;
    for (let i = 1; i < signs; i++) if (out[from + i] > out[from + best]) best = i;
    const p = out[from + best];
    if (best && best === last) list[list.length - 1].x1 = (t + 1) * step;
    else if (best) list.push({ c: name(best), p: 0, x0: t * step, x1: (t + 1) * step });
    if (best && (best !== last || p > top)) {
      const also: [string, number][] = [];
      for (let i = 1; i < signs; i++) if (i !== best && out[from + i] > 0.02) also.push([name(i), out[from + i]]);
      Object.assign(list[list.length - 1], { p, also: also.sort((a, b) => b[1] - a[1]).slice(0, 3) });
      top = p;
    }
    last = best;
  }
  return list;
}
