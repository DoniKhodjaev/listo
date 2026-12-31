import { notLoaded, PasswordError, saysNotLoaded, UserError, type Raster } from '@/core/env';
import { lang, t } from '@/i18n';
import { system, touch } from '@/ui/system';
import type { FromWorker, OpArgs, OpName, OpResult, ToWorker } from './ops';
import { own } from './thread';
import { weight } from './weight';
import workerUrl from './worker.ts?worker&url';

export interface CallOptions {
  onProgress?: (done: number, label?: string) => void;
  signal?: AbortSignal;
}

interface Task {
  id: number;
  fn: OpName;
  args: unknown[];
  weight: number;
  opts: CallOptions;
  ok: (v: unknown) => void;
  no: (e: Error) => void;
}

const base = () => new URL('./', document.baseURI).href;
let seq = 0;

/** Память движка только растёт. Поток, который держит больше, закрываем, когда работа кончилась: она вернётся целиком */
const HEAVY = 128 * 1024 * 1024;
/** Движку доступно 2 ГБ, поэтому такой поток заменяем, даже если очередь не кончилась */
const FULL = 1024 * 1024 * 1024;
/** Столько мегабайтов файлов обрабатываем одновременно. Четыре тяжёлых скана сразу заняли бы всю память */
const ROOM = 400 * 1024 * 1024;

/** Одна очередь на несколько воркеров: файлы обрабатываются одновременно */
export class Pool {
  private idle: Worker[] = [];
  private busy = new Map<Worker, Task>();
  private queue: Task[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** linger — через сколько мс без работы закрыть все потоки. Без него они остаются: следующая работа начнётся сразу */
  constructor(private size: number, private linger = 0) {}

  call<K extends OpName>(fn: K, args: OpArgs<K>, opts: CallOptions = {}): Promise<OpResult<K>> {
    return new Promise((ok, no) => {
      const { signal } = opts;
      if (signal?.aborted) return no(new DOMException(t('Отменено'), 'AbortError'));
      const stop = () => this.cancel(task);
      // Сигнал один на всё задание: забытый слушатель до его конца держал бы в памяти снимки всех сделанных листов
      const end = <V,>(fn: (v: V) => void) => (v: V) => {
        signal?.removeEventListener('abort', stop);
        fn(v);
      };
      const task: Task = { id: ++seq, fn, args: args as unknown[], weight: weight(args), opts, ok: end(ok as (v: unknown) => void), no: end(no) };
      signal?.addEventListener('abort', stop, { once: true });
      this.queue.push(task);
      this.pump();
    });
  }

  resize(size: number): void {
    this.size = size;
    this.pump();
  }

  private cancel(task: Task): void {
    const i = this.queue.indexOf(task);
    if (i >= 0) this.queue.splice(i, 1);
    // Посреди работы движок остановить нельзя, поэтому воркер заменяем новым
    for (const [w, t] of this.busy) {
      if (t !== task) continue;
      w.terminate();
      this.busy.delete(w);
      this.pump();
    }
    task.no(new DOMException(t('Отменено'), 'AbortError'));
  }

  private pump(): void {
    this.feed();
    clearTimeout(this.timer);
    if (this.linger && !this.busy.size) this.timer = setTimeout(this.rest, this.linger);
  }

  /** Закрыть свободные потоки сейчас, не дожидаясь срока */
  rest = (): void => { for (const w of this.idle.splice(0)) w.terminate(); };

  private feed(): void {
    while (this.queue.length) {
      const load = [...this.busy.values()].reduce((s, t) => s + t.weight, 0);
      if (load && load + this.queue[0].weight > ROOM) return;
      const w = this.idle.pop() ?? (this.busy.size < this.size ? this.spawn() : null);
      if (!w) return;
      const task = this.queue.shift()!;
      this.busy.set(w, task);
      send(w, { t: 'call', id: task.id, fn: task.fn, args: task.args });
    }
  }

  private spawn(): Worker {
    const w = createWorker();
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.t === 'ask') return void answer(w, m.id, m.bytes);
      const task = this.busy.get(w);
      if (!task || task.id !== m.id) return;
      if (m.t === 'progress') return task.opts.onProgress?.(m.done, m.label);
      this.busy.delete(w);
      if (m.held > (this.queue.length ? FULL : HEAVY)) w.terminate();
      else this.idle.push(w);
      if (m.t === 'done') task.ok(m.result);
      else task.no(toError(m));
      this.pump();
    };
    w.onerror = (e) => {
      const task = this.busy.get(w);
      this.busy.delete(w);
      w.terminate();
      task?.no(stopped(e));
      this.pump();
    };
    return w;
  }
}

export function createWorker(): Worker {
  const w = new Worker(own(workerUrl), { type: 'module', name: 'listo' });
  send(w, { t: 'init', base: base() });
  return w;
}

/** Вместе с заданием уходит язык: сообщения об ошибках и подписи внутри файлов пишет сам движок */
export const send = (w: Worker, m: ToWorker) => w.postMessage(m.t === 'call' ? { ...m, lang: lang() } : m);

/** Без сообщения приходит одно: сам поток или что-то из того, с чего он начинается, не загрузилось */
export const stopped = (e: ErrorEvent) => (e.message ? new Error(e.message) : notLoaded());

export const noMemory = () => new UserError(t('Не хватило памяти. Закройте лишние файлы или уменьшите качество.'), 'memory');

export function toError(m: Extract<FromWorker, { t: 'fail' }>): Error {
  if (m.name === 'PasswordError') return new PasswordError(m.file ?? '', m.code === 'password-wrong');
  if (m.code) return new UserError(m.message, m.code);
  if (saysNotLoaded(m.message)) return notLoaded();
  if (/memory|allocation|out of bounds/i.test(m.message)) return noMemory();
  return new Error(m.message);
}

/** SVG рисует сама страница: воркерам браузер этого не даёт */
export async function answer(w: Worker, id: number, bytes: Uint8Array): Promise<void> {
  try {
    const raster = await rasterizeSvg(bytes);
    w.postMessage({ t: 'answer', id, raster } satisfies ToWorker, [raster.data.buffer as ArrayBuffer]);
  } catch (e) {
    send(w, { t: 'answer', id, error: (e as Error).message });
  }
}

export async function rasterizeSvg(bytes: Uint8Array, want = 2400): Promise<Raster> {
  let text = new TextDecoder().decode(bytes);
  const dom = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = dom.documentElement;
  if (svg.nodeName !== 'svg') throw new UserError(t('SVG повреждён и не открывается'));
  const box = svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  let w = parseFloat(svg.getAttribute('width') ?? '') || box?.[2] || 800;
  let h = parseFloat(svg.getAttribute('height') ?? '') || box?.[3] || 600;
  if (!box) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const k = Math.min(want / Math.max(w, h), 12);
  w = Math.max(1, Math.round(w * k));
  h = Math.max(1, Math.round(h * k));
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  text = new XMLSerializer().serializeToString(dom);
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [w, h];
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, w, h);
    return { width: w, height: h, data: g.getImageData(0, 0, w, h).data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const cores = typeof navigator === 'undefined' ? 4 : navigator.hardwareConcurrency || 4;
/** Сколько гигабайт памяти у компьютера. Браузер говорит примерно и не больше восьми */
const memory = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 8;
/** Телефон, планшет, хромбук или слабый компьютер. Страницу, которая берёт много памяти, браузер там закрывает, а Safari о памяти и не говорит */
export const tight = memory <= 4 || touch || system === 'other';
export const defaultWorkers = memory > 4 ? Math.min(4, Math.max(2, Math.floor(cores / 2))) : 2;
export const pool = new Pool(defaultWorkers);

export const call = <K extends OpName>(fn: K, args: OpArgs<K>, opts?: CallOptions) => pool.call(fn, args, opts);
