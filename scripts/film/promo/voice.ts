// Когда звучит каждое слово. Текст прочла открытая модель Qwen3-TTS (Apache-2.0): голос придуман, живого человека за ним нет.
// Рядом с записью лежит разметка: где начинается и кончается каждое слово. По ней идут и надписи, и субтитры.
export interface Phrase {
  id: string;
  /** Где фраза стоит в ролике, секунды */
  at: number;
  long: number;
  words: [text: string, from: number, to: number][];
}
/** Запись из папки sound */
export const sound = (file: string) => new URL(`/scripts/film/promo/sound/${file}`, location.href).href;
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export class Voice {
  private constructor(readonly phrases: Phrase[]) {}
  static of(phrases: Phrase[]): Voice { return new Voice(phrases); }
  static async open(name: string): Promise<Voice> {
    return new Voice(await (await fetch(sound(`${name}.json`))).json());
  }
  phrase(id: string): Phrase {
    const p = this.phrases.find((x) => x.id === id);
    if (!p) throw new Error(`В записи нет фразы ${id}`);
    return p;
  }
  /** Начало слова в ролике. nth — которое по счёту такое слово */
  at(id: string, word: string, nth = 0): number {
    const p = this.phrase(id);
    const w = p.words.filter((x) => plain(x[0]) === plain(word))[nth];
    if (!w) throw new Error(`Во фразе ${id} нет слова «${word}»`);
    return p.at + w[1];
  }
  /** Когда говорят: слова, между которыми меньше секунды, слиты в один отрезок */
  talks(): [from: number, to: number][] {
    const all: [number, number][] = [];
    for (const p of this.phrases) for (const [, from, to] of p.words) {
      const last = all.at(-1);
      if (last && p.at + from - last[1] < 0.95) last[1] = p.at + to;
      else all.push([p.at + from, p.at + to]);
    }
    return all;
  }
  /** Субтитры: строка не длиннее 42 знаков, длинная фраза делится у знака препинания ближе к середине */
  lines(): [from: number, to: number, text: string][] {
    const all: [number, number, string][] = [];
    const cut = (p: Phrase, a: number, b: number): void => {
      const said = (x: number, y: number) => p.words.slice(x, y).map((w) => w[0]).join(' ');
      const text = said(a, b);
      const stops = p.words.map((_, k) => k + 1).filter((k) => k > a && k < b && /[,.?!]$/.test(p.words[k - 1][0]));
      if (text.length > 42 && stops.length) {
        const off = (k: number) => Math.abs(said(a, k).length - text.length / 2);
        const at = stops.reduce((x, y) => (off(y) < off(x) ? y : x));
        cut(p, a, at);
        cut(p, at, b);
      } else all.push([p.at + p.words[a][1], p.at + p.words[b - 1][2], text]);
    };
    for (const p of this.phrases) cut(p, 0, p.words.length);
    // Строка остаётся, пока её дочитывают, но уходит до следующей
    return all.map(([from, to, text], k) => [from, Math.min(Math.max(to + 0.35, from + 1.2), (all[k + 1]?.[0] ?? Infinity) - 0.05), text]);
  }
  start(id: string): number { return this.phrase(id).at; }
  end(id: string): number { const p = this.phrase(id); return p.at + p.words.at(-1)![2]; }
  /** Времена слов надписи. Слова, которых нет в речи, встают между соседями */
  match(id: string, text: string | string[]): number[] {
    const p = this.phrase(id);
    const show = (Array.isArray(text) ? text.join(' ') : text).split(' ');
    const at: (number | null)[] = [];
    let i = 0;
    for (const s of show) {
      const n = p.words.findIndex((w, k) => k >= i && plain(w[0]) === plain(s));
      at.push(n < 0 ? null : p.at + p.words[n][1]);
      if (n >= 0) i = n + 1;
    }
    return at.map((t, k) => {
      if (t != null) return t;
      const before = at.slice(0, k).findLast((x) => x != null) ?? p.at;
      const next = at.slice(k + 1).findIndex((x) => x != null);
      if (next < 0) return before + 0.18 * (k - at.slice(0, k).findLastIndex((x) => x != null));
      const [a, b] = [before, at[k + 1 + next]!];
      const from = at.slice(0, k).findLastIndex((x) => x != null);
      return a + ((b - a) * (k - from)) / (k + 1 + next - from);
    });
  }
}
