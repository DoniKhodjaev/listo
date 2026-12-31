import { createWorker, PSM, type Worker as Reader } from 'tesseract.js';
import { UserError } from '@/core/env';
import type { Heard } from '@/core/ocr/sheet';
import { TALL, type Strip } from '@/core/ocr/strips';
import { useSettings } from '@/app/settings';
import { t } from '@/i18n';
import { tight } from '@/worker/client';
import { own } from '@/worker/thread';
import { OCR_LANGS } from './langs';
import { openShelf } from './shelf';

/**
 * Tesseract: словари языков и сами распознаватели, по одному на каждую страницу или полосу, которые читаются сейчас.
 */

const LOCAL = new Set(['rus', 'eng']);

const base = () => new URL('./vendor/tesseract/', document.baseURI).href;
/** Адрес словаря служит ему и именем на полке: по нему же его ищет public/ocr-worker.js */
const remote = (code: string) => `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`;

const title = (code: string) => OCR_LANGS.find(([c]) => c === code)?.[1] ?? code;

/** Словари, которые скачиваются прямо сейчас: распознавателей несколько, а словарь нужен им один */
const coming = new Map<string, Promise<void>>();
function ensureLang(code: string): Promise<void> {
  if (!coming.has(code)) coming.set(code, download(code).finally(() => coming.delete(code)));
  return coming.get(code)!;
}

/** Скачать язык. Дальше он работает и без интернета. */
async function download(code: string): Promise<void> {
  if (LOCAL.has(code)) return;
  const shelf = await openShelf('ocr').catch(() => {
    throw new UserError(t`Язык «${title(code)}» некуда сохранить: браузер закрыл хранилище. Откройте приложение в обычном окне, не в режиме инкогнито.`);
  });
  if ((await shelf.urls()).includes(remote(code))) return;
  let r: Response;
  try {
    r = await fetch(remote(code));
  } catch {
    throw new UserError(navigator.onLine ? t('Сервер со словарями не отвечает. Проверьте интернет или попробуйте позже.') : t`Язык «${title(code)}» нужно скачать один раз, а интернета нет`);
  }
  if (!r.ok) throw new UserError(t`Не удалось загрузить язык «${title(code)}»`);
  const bytes = await r.arrayBuffer();
  await shelf.put(remote(code), bytes).catch(() => { throw new UserError(t('На диске не хватает места. Освободите его и повторите.')); });
}

/* ---------- Распознаватели: несколько страниц сразу ---------- */

export const readersCount = () => Math.max(1, useSettings.getState().workers);

class Readers {
  private free: Reader[] = [];
  /** Каждый распознаватель помнит свои языки: рядом могут идти два задания с разными словарями */
  private all = new Map<Reader, string>();
  private making = 0;
  private wait: (() => void)[] = [];
  private idle = 0;

  async use<T>(langs: string[], signal: AbortSignal | undefined, fn: (r: Reader) => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    clearTimeout(this.idle);
    const key = langs.join('+');
    const limit = readersCount();
    let r = this.pick(key, limit);
    while (!r && this.all.size + this.making >= limit) {
      await this.turn(signal);
      r = this.pick(key, limit);
    }
    if (!r) {
      this.making++;
      try {
        r = await this.make(langs);
        this.all.set(r, key);
      } finally {
        this.making--;
        if (!r) this.next();
      }
    }
    const reader = r;
    let stop = () => {};
    try {
      signal?.throwIfAborted();
      return await new Promise<T>((ok, no) => {
        stop = () => {
          this.drop(reader);
          no(signal!.reason);
        };
        signal?.addEventListener('abort', stop, { once: true });
        fn(reader).then(ok, no);
      });
    } finally {
      // Сигнал один на всё задание: забытый слушатель до его конца держал бы в памяти полосы всех прочитанных страниц
      signal?.removeEventListener('abort', stop);
      // Остановить могли, пока распознаватель запускался: тогда ему ещё нечего бросать, но и ждать здесь незачем
      if (signal?.aborted) this.drop(reader);
      if (this.all.has(reader)) this.free.push(reader);
      this.next();
      clearTimeout(this.idle);
      this.idle = window.setTimeout(this.rest, tight ? 1 : 60_000);
    }
  }

  /** Каждый распознаватель держит сотню мегабайт: без работы отпускаем через минуту, а где памяти мало, сразу */
  private rest = () => this.free.splice(0).forEach((r) => this.drop(r));

  /** Сколько распознавателей заняты или запускаются */
  busy = (): number => this.all.size - this.free.length + this.making;

  /** Свободный распознаватель с нужными языками. Чужой свободный закрываем, если он занимает последнее место */
  private pick(key: string, limit: number): Reader | undefined {
    const i = this.free.findIndex((r) => this.all.get(r) === key);
    if (i >= 0) return this.free.splice(i, 1)[0];
    const other = this.all.size + this.making >= limit ? this.free.shift() : undefined;
    if (other) this.drop(other);
    return undefined;
  }

  /** Подождать своей очереди. Остановленное задание сразу уступает её следующему */
  private async turn(signal?: AbortSignal): Promise<void> {
    let mine = () => {};
    await new Promise<void>((ok) => {
      mine = ok;
      this.wait.push(ok);
      signal?.addEventListener('abort', mine, { once: true });
    });
    signal?.removeEventListener('abort', mine);
    if (!signal?.aborted) return;
    const i = this.wait.indexOf(mine);
    if (i >= 0) this.wait.splice(i, 1);
    else this.next();
    signal.throwIfAborted();
  }

  private next(): void {
    this.wait.shift()?.();
  }

  private drop(r: Reader): void {
    if (!this.all.delete(r)) return;
    void r.terminate();
    this.next();
  }

  private async make(langs: string[]): Promise<Reader> {
    await Promise.all(langs.map(ensureLang));
    // О сбое при запуске tesseract.js сообщает только обработчику ошибок, а обещание оставляет висеть
    const r = await new Promise<Reader>((ok, no) => {
      createWorker(langs, 1, {
        workerPath: own('./ocr-worker.js'),
        corePath: base().replace(/\/$/, ''),
        langPath: `${base()}lang`,
        workerBlobURL: false,
        cacheMethod: 'none',
        gzip: true,
        errorHandler: (e: unknown) => no(new UserError(t`Распознавание не запустилось: ${String((e as Error)?.message ?? e)}`)),
      }).then(ok, no);
    });
    await r.setParameters({ preserve_interword_spaces: '1' });
    return r;
  }
}

export const readers = new Readers();
export const busyReaders = readers.busy;

/** Поля вокруг строки: без них Tesseract теряет буквы у самого края */
const EDGE = 10;

/** Полоса сырыми точками. Картинку Tesseract пришлось бы сначала сжать, а потом разобрать */
function toPgm({ lum, w, h }: Strip): Uint8Array {
  const [W, H] = [w + EDGE * 2, TALL + EDGE * 2];
  const head = new TextEncoder().encode(`P5\n${W} ${H}\n255\n`);
  const out = new Uint8Array(head.length + W * H).fill(255);
  out.set(head);
  const top = (h - TALL) / 2;
  for (let y = 0; y < TALL; y++) out.set(lum.subarray((y + top) * w, (y + top + 1) * w), head.length + (y + EDGE) * W + EDGE);
  return out;
}

/** Прочитать полосы: каждая — одна строка, чёрная на белом */
export async function readStrips(strips: Strip[], langs: string[], signal?: AbortSignal): Promise<Heard[][]> {
  const out: Heard[][] = new Array(strips.length);
  // Сначала длинные: иначе последний распознаватель дочитывал бы самую длинную полосу один
  const queue = strips.map((_, i) => i).sort((a, b) => strips[b].w - strips[a].w);
  await Promise.all(Array.from({ length: Math.min(readersCount(), queue.length) }, () => readers.use(langs, signal, async (r) => {
    if (!queue.length) return;
    await r.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, user_defined_dpi: '300', tessedit_do_invert: '0' });
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      signal?.throwIfAborted();
      const { data } = await r.recognize(toPgm(strips[i]) as never, {}, { blocks: true, text: false });
      const words = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)));
      out[i] = words.map((w) => ({ text: w.text, letters: w.symbols.map((s) => ({ c: s.text, p: Math.min(s.confidence, w.confidence) / 100, x0: s.bbox.x0 - EDGE, x1: s.bbox.x1 - EDGE })) }));
    }
  })));
  return out;
}
