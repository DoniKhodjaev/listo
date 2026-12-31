import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hands } from '@/core/ocr/sheet';
import type * as Ocr from '@/services/ocr';

/** Что происходило, по порядку: шаги листов и закрытие потоков, которые их делают */
const log = vi.hoisted(() => [] as string[]);
/** Сколько страниц в файле с таким именем */
const sizes = vi.hoisted(() => ({}) as Record<string, number>);
/** Чем продолжить шаг, который ждёт */
const held = vi.hoisted(() => new Map<string, () => void>());

const step = vi.hoisted(() => async (name: string) => {
  log.push(name);
  await new Promise<void>((ok) => held.set(name, ok));
});
vi.mock('@/worker/client', () => ({
  tight: false,
  defaultWorkers: 4,
  call: async (fn: string, [file]: [{ name: string }]) => (fn === 'ocrPlan' ? { pages: Array.from({ length: sizes[file.name] }, (_, index) => ({ index, width: 595 })) } : { bytes: new Uint8Array(1), redrawn: 0 }),
}));
vi.mock('@/worker/views', () => ({ View: { open: async ({ name }: { name: string }) => ({ scan: async (page: number) => ({ gray: { data: `${name}${page + 1}`, width: 595, height: 842 }, leaders: [] }), close() {} }) } }));
vi.mock('@/services/nets', () => ({
  findStrips: (page: { data: string }) => step(`строки ${page.data}`),
  readLetters: ([page]: string[]) => step(`нейросеть ${page}`),
  finder: { rest: () => log.push('искать некого') },
  letters: { rest: () => log.push('нейросеть свободна') },
}));
vi.mock('@/services/tesseract', () => ({ readersCount: () => 4, readStrips: ([page]: string[]) => step(`Tesseract ${page}`), readers: { rest: () => log.push('Tesseract свободен') } }));
vi.mock('@/services/whole-page', () => ({ readWhole: async () => { log.push('лист целиком'); return { words: [], trust: 80, turn: 0 }; } }));
// Лист проходит три шага, а какие места читает каждый, здесь неважно
vi.mock('@/core/ocr/sheet', () => ({
  readSheet: async (page: { data: string }, langs: string[], _scale: number, by: Hands) => {
    await by.find(page as never);
    await by.hear([page.data] as never, langs);
    await by.see([page.data] as never, 'cyrillic');
    return { words: [], trust: 90, turn: 0 };
  },
}));

let ocr: typeof Ocr.ocr;
const read = (name: string, pages: number, signal?: AbortSignal) => {
  sizes[name] = pages;
  return ocr({ name, bytes: new Uint8Array(1) }, { langs: ['rus'], force: false, dpi: 300, clean: true, turn: true, deskew: false, output: 'pdf' }, { signal, progress: () => {} });
};
const settle = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
/** Закончить эти шаги, по одному */
const finish = async (...names: string[]) => {
  for (const name of names) {
    await settle();
    held.get(name)!();
    held.delete(name);
    await settle();
  }
};

beforeEach(async () => {
  log.length = 0;
  held.clear();
  vi.resetModules();
  ({ ocr } = await import('@/services/ocr'));
});

describe('Память на шагах распознавания', () => {
  it('один лист: каждый шаг отдаёт память до того, как начнётся следующий', async () => {
    const work = read('а', 1);
    await finish('строки а1', 'Tesseract а1', 'нейросеть а1');
    await work;
    expect(log).toEqual(['строки а1', 'искать некого', 'Tesseract а1', 'Tesseract свободен', 'нейросеть а1', 'нейросеть свободна']);
  });

  it('пока листы впереди, потоки ждут их, а за последним закрываются', async () => {
    const work = read('а', 2);
    await finish('строки а1', 'Tesseract а1', 'нейросеть а1');
    expect(log.filter((s) => /некого|свобод/.test(s))).toEqual([]);
    await finish('строки а2');
    expect(log.at(-2)).toBe('искать некого');
    await finish('Tesseract а2', 'нейросеть а2');
    await work;
    expect(log.slice(-4)).toEqual(['Tesseract а2', 'Tesseract свободен', 'нейросеть а2', 'нейросеть свободна']);
  });

  it('листы считаются по всем файлам сразу, даже если файл ещё ждёт своей очереди', async () => {
    const work = Promise.all(['а', 'б', 'в', 'г', 'д'].map((name) => read(name, 1)));
    await finish('строки а1', 'строки б1', 'строки в1', 'строки г1');
    expect(log).not.toContain('строки д1');
    expect(log).not.toContain('искать некого');
    await finish('Tesseract а1', 'нейросеть а1', 'строки д1');
    expect(log).toContain('искать некого');
    await finish(...['б', 'в', 'г', 'д'].flatMap((f) => [`Tesseract ${f}1`, `нейросеть ${f}1`]));
    await work;
    expect(log.filter((s) => /некого|свобод/.test(s))).toEqual(['искать некого', 'Tesseract свободен', 'нейросеть свободна']);
  });

  it('остановленные листы больше никого не держат', async () => {
    const stop = new AbortController();
    const work = read('а', 9, stop.signal).catch((e: Error) => e.message);
    await finish('строки а1', 'Tesseract а1');
    stop.abort(new Error('Остановлено'));
    await finish('нейросеть а1');
    expect(await work).toBe('Остановлено');
    expect(log.slice(-3)).toEqual(['искать некого', 'Tesseract свободен', 'нейросеть свободна']);
    // Начатые листы доделывают своё уже после этого
    await finish(...[2, 3, 4, 5].flatMap((i) => [`строки а${i}`, `Tesseract а${i}`, `нейросеть а${i}`]));
    log.length = 0;
    const next = read('б', 1);
    await finish('строки б1', 'Tesseract б1', 'нейросеть б1');
    await next;
    expect(log).toEqual(['строки б1', 'искать некого', 'Tesseract б1', 'Tesseract свободен', 'нейросеть б1', 'нейросеть свободна']);
  });
});
