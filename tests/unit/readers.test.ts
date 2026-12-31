import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Распознаватель понарошку: помнит, где он и закрыли ли его */
const made = vi.hoisted(() => [] as { at: string; gone: boolean }[]);
vi.mock('tesseract.js', () => ({
  PSM: {},
  createWorker: async (_langs: string[], _oem: number, { workerPath }: { workerPath: string }) => {
    const r = { at: workerPath, gone: false, setParameters: async () => {}, terminate: async () => { r.gone = true; } };
    made.push(r);
    return r;
  },
}));

let readers: typeof import('@/services/tesseract').readers;
beforeEach(async () => {
  made.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { baseURI: 'http://localhost/' });
  vi.resetModules();
  ({ readers } = await import('@/services/tesseract'));
  const { useSettings } = await import('@/app/settings');
  useSettings.setState({ workers: 2 });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Занять распознаватель. В ответе — чем его отпустить */
async function busy(): Promise<() => Promise<void>> {
  let free = () => {};
  const done = readers.use(['rus'], undefined, () => new Promise<void>((ok) => { free = ok; }));
  await vi.advanceTimersByTimeAsync(0);
  return async () => { free(); await done; };
}

describe('Распознаватели', () => {
  it('без работы уходят через минуту, а посреди работы их не закрывают', async () => {
    const [a, b] = [await busy(), await busy()];
    await a();
    await vi.advanceTimersByTimeAsync(1_000);
    await b();
    expect(made).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(30_000);
    // Началась новая работа: свободный распознаватель скоро понадобится следующей странице
    const c = await busy();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(made.filter((r) => r.gone)).toHaveLength(0);
    await c();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(made.filter((r) => r.gone)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(made.filter((r) => r.gone)).toHaveLength(2);
    expect(made).toHaveLength(2);
  });

  it('открытые разом стоят по разным адресам: в Safari второй с того же адреса не видит сохранённых файлов', async () => {
    vi.stubGlobal('navigator', { ...navigator, serviceWorker: { controller: {} } });
    for (const free of [await busy(), await busy()]) await free();
    expect(made.map((r) => new URL(r.at).pathname)).toEqual(['/ocr-worker.js', '/ocr-worker.js']);
    expect(made[0].at).not.toBe(made[1].at);
  });

  it('на телефоне уходят, как только дочитали: память нужна следующей части работы', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5, onLine: true });
    vi.resetModules();
    ({ readers } = await import('@/services/tesseract'));
    const [a, b] = [await busy(), await busy()];
    await a();
    await vi.advanceTimersByTimeAsync(5);
    expect(made.map((r) => r.gone)).toEqual([true, false]);
    await b();
    await vi.advanceTimersByTimeAsync(5);
    expect(made.map((r) => r.gone)).toEqual([true, true]);
  });

  it('если работы больше не будет, свободные уходят сразу, а занятый дочитывает', async () => {
    const [a, b] = [await busy(), await busy()];
    await a();
    readers.rest();
    expect(made.map((r) => r.gone)).toEqual([true, false]);
    await b();
    readers.rest();
    expect(made.map((r) => r.gone)).toEqual([true, true]);
  });

  it('прочитанную страницу сигнал больше не держит, даже если она ждала своей очереди', async () => {
    const { signal } = new AbortController();
    const free: (() => void)[] = [];
    const work = [0, 1, 2].map(() => readers.use(['rus'], signal, () => new Promise<void>((ok) => { free.push(ok); })));
    await vi.advanceTimersByTimeAsync(0);
    expect(free).toHaveLength(2);
    free[0]();
    await vi.advanceTimersByTimeAsync(0);
    free[1]();
    free[2]();
    await Promise.all(work);
    expect(made).toHaveLength(2);
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it('остановленная работа не ждёт, а её распознаватель закрывают', async () => {
    const stop = new AbortController();
    const work = readers.use(['rus'], stop.signal, () => new Promise<void>(() => {}));
    await vi.advanceTimersByTimeAsync(0);
    stop.abort(new Error('Остановлено'));
    await expect(work).rejects.toThrow('Остановлено');
    expect(made.map((r) => r.gone)).toEqual([true]);
    expect(getEventListeners(stop.signal, 'abort')).toHaveLength(0);
  });
});
