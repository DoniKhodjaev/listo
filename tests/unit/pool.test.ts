import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromWorker, ToWorker } from '@/worker/ops';

type Call = Extract<ToWorker, { t: 'call' }>;

/** Поток понарошку: помнит, о чём его просили, и отвечает, когда скажут */
class Engine {
  static all: Engine[] = [];
  asked: Call[] = [];
  gone = false;
  onmessage: (e: { data: FromWorker }) => void = () => {};
  constructor(readonly at: string | URL) { Engine.all.push(this); }
  postMessage(m: ToWorker) { if (m.t === 'call') this.asked.push(m); }
  terminate() { this.gone = true; }
  done(held = 0) { this.onmessage({ data: { t: 'done', id: this.asked.at(-1)!.id, result: undefined, held } }); }
  fail(message: string) { this.onmessage({ data: { t: 'fail', id: this.asked.at(-1)!.id, name: 'Error', message, held: 0 } }); }
}
const live = () => Engine.all.filter((e) => !e.gone);

let Pool: typeof import('@/worker/client').Pool;
beforeEach(async () => {
  Engine.all = [];
  vi.useFakeTimers();
  vi.stubGlobal('Worker', Engine);
  vi.stubGlobal('location', { href: 'http://localhost/' });
  vi.stubGlobal('document', { baseURI: 'http://localhost/' });
  vi.resetModules();
  ({ Pool } = await import('@/worker/client'));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const ask = (p: InstanceType<typeof Pool>, signal?: AbortSignal) => p.call('viewClose', ['a'], { signal });

describe('Потоки', () => {
  // Safari даёт двум потокам, открытым разом по одному адресу, один ответ на двоих, и сохранённые файлы видит только первый
  it('открытые разом стоят по разным адресам, но код у них один', () => {
    vi.stubGlobal('navigator', { serviceWorker: { controller: {} } });
    const p = new Pool(3);
    for (let i = 0; i < 3; i++) void ask(p);
    const at = Engine.all.map((e) => new URL(e.at));
    expect(new Set(at.map(String)).size).toBe(3);
    expect(new Set(at.map((u) => u.pathname)).size).toBe(1);
  });

  it('пока файлы не сохранены, адрес у потоков общий: иначе каждый скачивал бы код заново', () => {
    const p = new Pool(3);
    for (let i = 0; i < 3; i++) void ask(p);
    expect(new Set(Engine.all.map((e) => String(e.at))).size).toBe(1);
  });

  it('без срока живут, сколько живёт программа: следующая работа начнётся сразу', async () => {
    const p = new Pool(2);
    void ask(p);
    Engine.all[0].done();
    vi.advanceTimersByTime(3_600_000);
    void ask(p);
    expect(Engine.all).toHaveLength(1);
  });

  it('со сроком закрываются, когда работы нет, и память возвращается', async () => {
    const p = new Pool(2, 20_000);
    void ask(p);
    void ask(p);
    for (const e of Engine.all) e.done();
    vi.advanceTimersByTime(19_000);
    expect(live()).toHaveLength(2);
    vi.advanceTimersByTime(2_000);
    expect(live()).toHaveLength(0);
    void ask(p);
    expect(live()).toHaveLength(1);
  });

  it('конец работы отвязывает её от сигнала: иначе снимки всех сделанных листов лежали бы в памяти до конца задания', async () => {
    const p = new Pool(1);
    const { signal } = new AbortController();
    const [good, bad] = [ask(p, signal), ask(p, signal)];
    expect(getEventListeners(signal, 'abort')).toHaveLength(2);
    Engine.all[0].done();
    await good;
    expect(getEventListeners(signal, 'abort')).toHaveLength(1);
    Engine.all[0].fail('Файл повреждён');
    await expect(bad).rejects.toThrow('Файл повреждён');
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it('срок считают от последней работы, а занятых не трогают', async () => {
    const p = new Pool(2, 20_000);
    void ask(p);
    void ask(p);
    Engine.all[0].done();
    // Второй ещё занят: пока идёт работа, никто никуда не уходит
    vi.advanceTimersByTime(60_000);
    expect(live()).toHaveLength(2);
    Engine.all[1].done();
    vi.advanceTimersByTime(10_000);
    void ask(p);
    vi.advanceTimersByTime(60_000);
    expect(live()).toHaveLength(2);
    Engine.all.find((e) => e.asked.length === 2)!.done();
    vi.advanceTimersByTime(20_000);
    expect(live()).toHaveLength(0);
  });

  it('если работы больше не будет, свободные уходят сразу, а занятый доделывает своё', () => {
    const p = new Pool(2, 20_000);
    void ask(p);
    void ask(p);
    Engine.all[0].done();
    p.rest();
    expect(Engine.all.map((e) => e.gone)).toEqual([true, false]);
    Engine.all[1].done();
    vi.advanceTimersByTime(20_000);
    expect(live()).toHaveLength(0);
  });

  it('после остановки срок считают тоже', async () => {
    const p = new Pool(2, 20_000);
    const stop = new AbortController();
    void ask(p);
    const stopped = ask(p, stop.signal);
    Engine.all[0].done();
    stop.abort();
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    expect(live()).toHaveLength(1);
    vi.advanceTimersByTime(20_000);
    expect(live()).toHaveLength(0);
  });
});
