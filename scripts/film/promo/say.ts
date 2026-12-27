// Надписи ролика: слово загорается синим в тот миг, когда его произносят, и остывает до чернил.
import { clamp, el, into, mix, out, seg } from '../kit';

export interface Line {
  /** Строки. Слово в фигурных скобках — пустое место под вещь: {pdf} */
  text: string[];
  /** Когда появляется каждое слово, секунды сцены */
  at: number[];
  /** Когда уходит вся надпись */
  to: number;
  size: number;
  x?: number;
  y?: number;
  align?: 'left' | 'center' | 'right';
  /** Цвет остывшего слова */
  ink?: string;
  /** Чем горит новое слово */
  hot?: string;
  weight?: number;
  /** Куда уходит: растворяется, поднимается, улетает на зрителя или пропадает сразу */
  gone?: 'melt' | 'up' | 'near' | 'cut';
  /** Ширина пустых мест, в долях размера букв */
  slot?: number;
  leading?: number;
}
export interface Said {
  box: HTMLElement;
  words: HTMLElement[];
  slots: HTMLElement[];
  (t: number): void;
}

const HOT = 'linear-gradient(100deg, #0058e0 0%, #1f8dff 55%, #6cc4ff 100%)';

/** Поставить надпись. Возвращает, как она выглядит в секунду t */
export function say(root: HTMLElement, line: Line): Said {
  const { x = 0, y = 0, align = 'center', ink = '#0c1526', hot = HOT, weight = 620, gone = 'melt', slot = 1.2, leading = 1.12 } = line;
  const box = el(root, 'div.ps');
  Object.assign(box.style, { fontSize: `${line.size}px`, fontWeight: String(weight), textAlign: align, lineHeight: String(leading), color: ink });
  const words: HTMLElement[] = [];
  const slots: HTMLElement[] = [];
  for (const text of line.text) {
    const row = el(box, 'div.ps-row');
    text.split(' ').forEach((w, i) => {
      if (i) row.append(' ');
      const hole = /^\{(.*)\}(.*)$/.exec(w);
      const word = el(row, 'span.ps-word');
      if (hole) {
        const s = el(word, 'span.ps-slot');
        s.style.width = `${slot}em`;
        slots.push(s);
        if (hole[2]) word.append(hole[2]);
      } else {
        el(word, 'span.ps-cold', w);
        const h = el(word, 'span.ps-hot', w);
        h.style.backgroundImage = hot;
      }
      words.push(word);
    });
  }
  const shift = align === 'left' ? '0%' : align === 'right' ? '-100%' : '-50%';
  const said = ((t: number) => {
    const long = gone === 'cut' ? 0 : 0.34;
    const on = t >= line.at[0] - 0.02 && t < line.to + long;
    box.hidden = !on;
    if (!on) return;
    const away = long ? into(seg(t, line.to, line.to + long)) : 0;
    const z = gone === 'near' ? 1 + away * 0.5 : gone === 'melt' ? 1 - away * 0.06 : 1;
    box.style.transform = `translate(${x}px, ${y - (gone === 'up' ? away * line.size * 0.6 : 0)}px) translate(${shift}, -50%) scale(${z})`;
    box.style.opacity = String(1 - away);
    box.style.filter = away > 0.002 ? `blur(${(away * line.size * 0.12).toFixed(2)}px)` : '';
    words.forEach((w, i) => {
      const since = t - (line.at[i] ?? line.at.at(-1)!);
      const k = out(clamp(since / 0.5));
      w.style.opacity = String(clamp(since / 0.16));
      w.style.transform = `translateY(${((1 - k) * 0.34).toFixed(4)}em) scale(${mix(0.94, 1, k).toFixed(4)})`;
      const fog = (1 - out(clamp(since / 0.36))) * 0.13;
      w.style.filter = fog > 0.001 ? `blur(${fog.toFixed(4)}em)` : '';
      const [cold, glow] = w.children as unknown as HTMLElement[];
      if (!glow || !w.contains(glow) || cold.className !== 'ps-cold') return;
      const warm = 1 - seg(since, 0.34, 1.05);
      glow.style.opacity = String(warm);
      cold.style.opacity = String(1 - warm * 0.999);
    });
  }) as Said;
  return Object.assign(said, { box, words, slots });
}
