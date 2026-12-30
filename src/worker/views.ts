import type { PdfFile } from '@/core/env';
import type { Box, ImageRef, PageInfo } from '@/core/pdfium';
import type { Block, Line, Word } from '@/core/layout';
import type { Ask } from '@/core/scan/retype';
import type { Seen } from '@/core/scanned';
import { t } from '@/i18n';
import { answer, createWorker, noMemory, send, stopped, toError } from './client';
import type { FromWorker, OpArgs, OpName, OpResult } from './ops';
import type { RenderOptions } from './session';

/**
 * Показ документов. Отдельные воркеры, чтобы листать страницы было плавно,
 * даже когда рядом сжимается большой файл.
 */

/** Насколько срочно: больше — раньше. Можно поднять, пока дело ждёт очереди. */
export interface Haste {
  rank: number;
}

interface Job {
  id: number;
  fn: OpName;
  args: unknown[];
  signal?: AbortSignal;
  haste: Haste;
  /** Чем открыть документ заново, если движок его выгрузил. У закрытого пусто: ответа уже никто не ждёт */
  doc?: () => OpArgs<'viewOpen'> | undefined;
  ok: (v: unknown) => void;
  no: (e: Error) => void;
}

/** Память движка только растёт. Если он занял больше, а документов не осталось, берём новый */
const HEAVY = 192 * 1024 * 1024;

class Lane {
  private worker: Worker | null = null;
  private queue: Job[] = [];
  private current: Job | null = null;
  private held = 0;
  /** Сколько документов здесь открыто */
  views = 0;

  run<K extends OpName>(fn: K, args: OpArgs<K>, rank: number | Haste = 0, signal?: AbortSignal, doc?: Job['doc']): Promise<OpResult<K>> {
    const haste = typeof rank === 'number' ? { rank } : rank;
    return new Promise((ok, no) => {
      this.queue.push({ id: ++seq, fn, args: args as unknown[], haste, signal, doc, ok: ok as (v: unknown) => void, no });
      this.next();
    });
  }

  leave(): void {
    if (--this.views || this.current || this.held < HEAVY) return;
    this.worker?.terminate();
    this.worker = null;
    this.held = 0;
  }

  private next(): void {
    if (this.current) return;
    this.queue = this.queue.filter((j) => {
      const off = j.signal?.aborted || (j.doc && !j.doc());
      if (off) j.no(new DOMException(t('Отменено'), 'AbortError'));
      return !off;
    });
    if (!this.queue.length) return;
    let best = 0;
    // Среди равных берём последний запрос: он про то, что человек видит сейчас
    this.queue.forEach((j, i) => {
      if (j.haste.rank >= this.queue[best].haste.rank) best = i;
    });
    const [job] = this.queue.splice(best, 1);
    this.current = job;
    this.worker ??= this.start();
    send(this.worker, { t: 'call', id: job.id, fn: job.fn, args: job.args });
  }

  private start(): Worker {
    const w = createWorker();
    let reopening = false;
    const finish = (fn: (j: Job) => void) => {
      const j = this.current;
      this.current = null;
      if (j) fn(j);
      this.next();
    };
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      const j = this.current;
      if (m.t === 'ask') return void answer(w, m.id, m.bytes);
      if (m.t === 'progress') return;
      this.held = m.held;
      const doc = m.t === 'fail' && m.message === 'view-closed' && !reopening ? j?.doc?.() : undefined;
      if (j && doc) {
        // Давно забытый документ выгружен. Открываем снова и сразу продолжаем, не пуская других вперёд: иначе его опять вытеснят
        reopening = true;
        return send(w, { t: 'call', id: j.id, fn: 'viewOpen', args: doc });
      }
      if (j && reopening && m.t === 'done') {
        reopening = false;
        return send(w, { t: 'call', id: j.id, fn: j.fn, args: j.args });
      }
      reopening = false;
      finish((x) => (m.t === 'done' ? x.ok(m.result) : x.no(toError(m))));
    };
    w.onerror = (e) => {
      w.terminate();
      this.worker = null;
      this.held = 0;
      finish((j) => j.no(stopped(e)));
    };
    return w;
  }
}

let seq = 0;
const lanes = [new Lane(), new Lane()];

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Открытый для показа документ. Содержимое неизменно: правка создаёт новый. */
export class View {
  readonly key = `v${++seq}`;
  private lane = lanes[hash(this.key) % lanes.length];
  private text = new Map<number, Promise<Line[]>>();
  private parts = new Map<number, Promise<Block[]>>();
  private pics = new Map<number, Promise<ImageRef[]>>();
  private closed = false;
  pages: PageInfo[] = [];
  hasForm = false;

  private constructor(private file: PdfFile) {}

  static async open(file: PdfFile, haste: Haste = { rank: 5 }): Promise<View> {
    const v = new View(file);
    v.lane.views++;
    try {
      const info = await v.lane.run('viewOpen', [v.key, file], haste);
      v.pages = info.pages;
      v.hasForm = info.hasForm;
    } catch (e) {
      v.lane.leave();
      throw e;
    }
    return v;
  }

  private ask<K extends OpName>(fn: K, args: OpArgs<K>, rank: number, signal?: AbortSignal): Promise<OpResult<K>> {
    return this.lane.run(fn, args, rank, signal, () => (this.closed ? undefined : [this.key, this.file]));
  }

  /**
   * Картинка едет из воркера через процесс графики. Когда телефону не хватает памяти, Safari его перезапускает,
   * и вместо картинки приходит пустое место: null или картинка нулевого размера. Просим ещё раз, с каждым разом выжидая дольше.
   */
  private async picture<T>(ask: () => Promise<T>, came: (r: T) => boolean): Promise<T> {
    for (const pause of [300, 600, 1200, 0]) {
      const r = await ask();
      if (came(r)) return r;
      if (pause) await new Promise((ok) => setTimeout(ok, pause));
    }
    throw noMemory();
  }

  async render(page: number, scale: number, o: RenderOptions = {}, rank = 1, signal?: AbortSignal): Promise<ImageBitmap> {
    return (await this.picture(() => this.ask('viewRender', [this.key, page, scale, o], rank, signal), (r) => !!r?.width))!;
  }

  /** Прочитанное помним по страницам, а неудачу нет: в следующий раз может получиться */
  private kept<T>(map: Map<number, Promise<T>>, page: number, ask: () => Promise<T>): Promise<T> {
    let p = map.get(page);
    if (!p) {
      map.set(page, (p = ask()));
      p.catch(() => map.delete(page));
    }
    return p;
  }

  lines = (page: number): Promise<Line[]> => this.kept(this.text, page, () => this.ask('viewText', [this.key, page], 2));
  blocks = (page: number): Promise<Block[]> => this.kept(this.parts, page, () => this.ask('viewBlocks', [this.key, page], 2));
  images = (page: number): Promise<ImageRef[]> => this.kept(this.pics, page, () => this.ask('viewImages', [this.key, page], 2));
  /** Слова распознанного скана такими, как они видны на снимке */
  see = (page: number, words: Word[], rank = 5): Promise<Seen> => this.ask('viewSeen', [this.key, page, words], rank);
  /** Вписать исправленные слова в снимок. Сам лист рисуем раньше: пока правка готовится, она лежит поверх него. */
  rewrite = (page: number, ask: Ask): Promise<OpResult<'viewRewrite'>> => this.ask('viewRewrite', [this.key, page, ask], 1);
  /** Рассмотреть место, где сейчас набирают. Этого никто не ждёт, поэтому и ошибка никому не нужна: она вернётся, когда слова будут вписывать. */
  ready = (page: number, ask: Ask): Promise<void> => this.ask('viewReady', [this.key, page, ask], 0).catch(() => {});
  /** Линии чертежа. Копию не держим: из них сразу строят сетку. */
  strokes = (page: number): Promise<Float32Array> => this.ask('viewStrokes', [this.key, page], 2);

  scan(page: number, dpi: number, clean: boolean, signal?: AbortSignal, o: OpArgs<'viewScan'>[4] = {}): Promise<OpResult<'viewScan'>> {
    // Кусок вырезали ножницами: его ждут, а целые листы читаются впрок
    return this.picture(() => this.ask('viewScan', [this.key, page, dpi, clean, o], o.region ? 4 : 0, signal), (r) => !!r.bitmap?.width || !!r.gray || !!r.blank);
  }

  find(query: string, o: { matchCase?: boolean; wholeWord?: boolean } = {}): Promise<{ page: number; boxes: Box[] }[]> {
    return this.ask('viewFind', [this.key, query, o], 3);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    void this.lane.run('viewClose', [this.key], 9).catch(() => {}).then(() => this.lane.leave());
  }
}
