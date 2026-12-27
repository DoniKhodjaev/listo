// Записи для Instagram: каждая — плитка общей картинки. Номер в имени — в каком порядке их выкладывают.
import type { Still } from '../stills';
import { board, type Board } from './board';
import type { Lang, Name } from './path';
import { slides } from './slides';

/** Первой ложится правая нижняя, последней — левая верхняя */
export const POSTS: Name[] = ['sites', 'listo', 'mark', 'sign', 'typo', 'pages', 'scan', 'tongue', 'tools', 'offline', 'free', 'film'];
/** Сколько кадров в записи: первый — плитка профиля, дальше программа */
const MORE: Partial<Record<Name, number>> = { sites: 1, listo: 1, mark: 1, sign: 2, typo: 1, pages: 1, scan: 1, tongue: 1, tools: 3, offline: 1, free: 1 };
const SAMPLES = 160;

export function posts(lang: Lang): Record<string, Still> {
  const samples = Number(new URLSearchParams(location.search).get('samples') ?? SAMPLES);
  const made = new Map<string, Promise<Board>>();
  let more: ReturnType<typeof slides> | undefined;
  const slide = (name: string): Still => ({ size: [1080, 1440], async draw(root) { root.append(await (await (more ??= slides(lang, [1080, 1440], samples)))[name]()); } });
  const still = (name: Name, size: [number, number]): Still => ({
    size,
    async draw(root) {
      const key = size.join();
      if (!made.has(key)) made.set(key, board(lang, size, samples));
      const b = await made.get(key)!;
      b.only(name);
      b.world.frame(0, () => b.look(name));
      root.append(b.world.canvas);
    },
  });
  return Object.fromEntries(POSTS.flatMap((n, i) => {
    const file = `${String(i + 1).padStart(2, '0')}-${n}`;
    return [[file, still(n, n === 'film' ? [1080, 1920] : [1080, 1440])], ...Array.from({ length: MORE[n] ?? 0 }, (_, k) => [`${file}-${k + 2}`, slide(`${n}-${k + 2}`)] as [string, Still])] as [string, Still][];
  }));
}
