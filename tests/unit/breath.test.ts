import { afterEach, expect, it, vi } from 'vitest';
import { breather } from '@/core/breath';

afterEach(() => vi.restoreAllMocks());

/** Часы, которые идут только по команде */
function clock() {
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  return (ms: number) => { now += ms; };
}

it('длинная работа отдаёт управление, когда заняла свою долю времени, а раньше идёт без остановок', async () => {
  const pass = clock();
  const rest = breather(20);
  let others = 0;
  setImmediate(() => { others++; });
  pass(10);
  await rest();
  expect(others).toBe(0);
  pass(11);
  await rest();
  expect(others).toBe(1);
  // Отсчёт начался заново
  setImmediate(() => { others++; });
  pass(5);
  await rest();
  expect(others).toBe(1);
});

it('таймером не пользуется: в спрятанной вкладке браузер исполняет их раз в минуту', async () => {
  const pass = clock();
  const timer = vi.spyOn(globalThis, 'setTimeout');
  const rest = breather(20);
  pass(50);
  await rest();
  expect(timer).not.toHaveBeenCalled();
});
