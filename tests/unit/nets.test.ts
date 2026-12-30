import { getEventListeners } from 'node:events';
import { statSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({ desktop: undefined as object | undefined }));
vi.mock('@/app/desktop', () => bridge);

const ENGINE = 'vendor/ort/ort-wasm-simd-threaded.wasm';
const site = 'https://example.com/listo/';
let asked: string[] = [];
let broken = false;
/** Куски, которые сервер ещё не отдал */
let held: (() => void)[] = [];

/** Файл приходит четырьмя кусками, второй и дальше — по команде */
const serve = async (url: string) => {
  asked.push(url.slice(site.length));
  if (broken) throw new TypeError('Failed to fetch');
  const size = statSync(`public/${url.slice(site.length)}`).size;
  const part = Math.ceil(size / 4);
  let sent = 0;
  return new Response(new ReadableStream<Uint8Array>({
    async pull(c) {
      if (sent) await new Promise<void>((ok) => held.push(ok));
      const n = Math.min(part, size - sent);
      if (n) c.enqueue(new Uint8Array(n));
      sent += n;
      if (sent === size) c.close();
    },
  }, { highWaterMark: 0 }));
};
/** Отдать всё, что просят, до конца */
const flow = async () => {
  for (let i = 0; i < 40; i++) {
    held.splice(0).forEach((ok) => ok());
    await new Promise((ok) => setTimeout(ok, 0));
  }
};

let bring: typeof import('@/services/nets').bring;
beforeEach(async () => {
  [asked, held, broken, bridge.desktop] = [[], [], false, undefined];
  vi.stubGlobal('document', { baseURI: `${site}app.html` });
  vi.stubGlobal('fetch', serve);
  vi.resetModules();
  ({ bring } = await import('@/services/nets'));
});

describe('Модели распознавания с сайта', () => {
  it('скачивает один раз, сколько бы страниц их ни ждало', async () => {
    const work = Promise.all([bring('lines', () => {}), bring('lines', () => {}), bring('cyrillic', () => {})]);
    await flow();
    await work;
    expect(asked.sort()).toEqual(['vendor/ocr/cyrillic.onnx', 'vendor/ocr/cyrillic.txt', 'vendor/ocr/lines.onnx', ENGINE]);
    await bring('cyrillic', () => {});
    expect(asked).toHaveLength(4);
  });

  it.each(['lines', 'cyrillic', 'latin', 'han'] as const)('говорит, сколько процентов уже пришло, и доходит до ста: %s', async (model) => {
    const seen: number[] = [];
    const work = bring(model, (percent) => seen.push(percent));
    await flow();
    await work;
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen[0]).toBeLessThan(30);
    expect(seen.at(-1)).toBe(100);
  });

  it('то, что уже лежит, во второй раз не считает', async () => {
    const first = bring('lines', () => {});
    await flow();
    await first;
    const seen: number[] = [];
    const work = bring('latin', (percent) => seen.push(percent));
    await new Promise((ok) => setTimeout(ok, 0));
    expect(seen.at(-1)).toBe(25);
    await flow();
    await work;
  });

  it('связь пропала: говорит об ошибке, а в следующий раз пробует снова', async () => {
    broken = true;
    await expect(bring('lines', () => {})).rejects.toThrow('Failed to fetch');
    broken = false;
    const work = bring('lines', () => {});
    await flow();
    await expect(work).resolves.toBeUndefined();
  });

  it('остановленное задание не ждёт, а остальным загрузку не портит', async () => {
    const stop = new AbortController();
    const mine = bring('lines', () => {}, stop.signal);
    const other = bring('lines', () => {});
    stop.abort(new Error('Остановлено'));
    await expect(mine).rejects.toThrow('Остановлено');
    await flow();
    await other;
    expect(asked).toHaveLength(2);
  });

  it('дождавшись, отвязывается от сигнала: за одно задание моделей просят на каждой странице', async () => {
    const { signal } = new AbortController();
    const work = bring('lines', () => {}, signal);
    await flow();
    await work;
    await bring('lines', () => {}, signal);
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it('в программе для компьютера файлы свои, качать нечего', async () => {
    bridge.desktop = {};
    await bring('lines', () => { throw new Error('Проценты не нужны'); });
    expect(asked).toEqual([]);
  });
});
