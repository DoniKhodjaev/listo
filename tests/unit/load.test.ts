import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { saysNotLoaded } from '@/core/env';
import { once } from '@/core/once';
import { load } from '@/worker/load';

const good = () => new Response(new Uint8Array([1, 2, 3]));
const lost = () => Promise.reject(new TypeError('Load failed'));
/** Ответ пришёл, а посреди файла связь оборвалась */
const torn = () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); c.error(new TypeError('network error')); } }));

/** Что ответит сеть на каждую следующую просьбу */
function net(...answers: (() => Response | Promise<Response>)[]) {
  const ask = vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0])());
  vi.stubGlobal('fetch', ask);
  return ask;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Дождаться ответа, проматывая паузы */
async function got(url = '/engine.wasm') {
  const r = load(url).then((b) => [...new Uint8Array(b)], (e: Error) => e.message);
  await vi.runAllTimersAsync();
  return r;
}

test('связь моргнула: файл программы приходит со второго или третьего раза', async () => {
  for (const [answers, asked] of [[[good], 1], [[lost, good], 2], [[torn, good], 2], [[() => new Response('', { status: 503 }), lost, good], 3]] as const) {
    const ask = net(...answers);
    expect(await got()).toEqual([1, 2, 3]);
    expect(ask).toHaveBeenCalledTimes(asked);
  }
});

test('связи нет совсем: сдаёмся с третьего раза, а чего на сайте нет, второй раз не просим', async () => {
  let ask = net(lost);
  expect(saysNotLoaded(await got() as string)).toBe(true);
  expect(ask).toHaveBeenCalledTimes(3);
  ask = net(() => new Response('', { status: 404 }));
  expect(saysNotLoaded(await got() as string)).toBe(true);
  expect(ask).toHaveBeenCalledTimes(1);
});

test('говорит, сколько байт уже пришло, а после обрыва считает заново', async () => {
  net(torn, good);
  const seen: number[] = [];
  const r = load('/engine.wasm', (n) => seen.push(n));
  await vi.runAllTimersAsync();
  expect([...new Uint8Array(await r)]).toEqual([1, 2, 3]);
  expect(seen.at(-1)).toBe(3);
  expect(Math.max(...seen)).toBe(3);
});

test('готовое делается один раз, а неудача не запоминается', async () => {
  let n = 0;
  const make = once(async () => { if (!n++) throw new Error('нет связи'); return n; });
  const two = [make(), make()];
  await expect(two[0]).rejects.toThrow('нет связи');
  await expect(two[1]).rejects.toThrow('нет связи');
  expect([await make(), await make()]).toEqual([2, 2]);
});

test('что связь пропала, понятно на языке любого браузера', () => {
  for (const said of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'Failed to fetch dynamically imported module: https://x/a.js', 'error loading dynamically imported module: https://x/a.js', 'Importing a module script failed.']) expect(saysNotLoaded(said), said).toBe(true);
  for (const said of ['Invalid PDF', 'Out of memory', 'view-closed', '']) expect(saysNotLoaded(said), said).toBe(false);
});
