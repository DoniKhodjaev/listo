import { desktop } from '@/app/desktop';
import { UserError, type PdfFile } from '@/core/env';
import { parseCsv, decodeText, writeXlsx } from '@/core/table';
import { gone, type OfficeFile } from '@/core/mend-office';
import { t, texts } from '@/i18n';
import { call } from '@/worker/client';
import type { Ctx } from './ocr';

/**
 * Word, Excel и PowerPoint превращает в PDF настоящий LibreOffice, собранный для браузера.
 * Он тяжёлый (74 МБ, скачивается один раз), поэтому берёт файлы по одному.
 * Если он встал, сам уже не очнётся: тогда запускаем его заново.
 */
const ATTEMPTS = 3;
/**
 * LibreOffice упал, а не отказался читать файл: так об этом говорят Safari, Chrome и Firefox.
 * Safari на iOS 26.0–26.2 исполняет его код с ошибкой: таблицам и презентациям обычно хватает повтора, а Word падает каждый раз.
 */
const FELL = /call_indirect|indirect call|unreachable|out of bounds|null function/i;
/** Так о своей ошибке говорит один Safari. Файл тут ни при чём, даже если другие файлы открываются */
const SAFARI = /call_indirect/;
const BASE = () => new URL('./vendor/libreoffice/', document.baseURI).href;

interface Reply {
  type: string;
  id?: number;
  error?: string;
  data?: Uint8Array;
  result?: Uint8Array | { data: Uint8Array };
  outputData?: Uint8Array;
}

/** Некоторые хостинги распаковывают .gz по дороге: смотрим на первые байты, а не на имя */
async function unzip(stream: ReadableStream<Uint8Array>): Promise<ReadableStream<Uint8Array>> {
  const reader = stream.getReader();
  const { value: head } = await reader.read();
  const all = new ReadableStream<Uint8Array>({
    start: (c) => { if (head) c.enqueue(head); },
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) c.close();
      else c.enqueue(value);
    },
    cancel: (why) => reader.cancel(why),
  });
  return head?.[0] === 0x1f && head[1] === 0x8b ? all.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : all;
}

interface Parts {
  code: WebAssembly.Module;
  data: string;
}

let parts: Promise<Parts> | null = null;

/** Код браузер готовит один раз. На медленном компьютере это десятки секунд, и повторный запуск не должен тратить их снова */
function unpack(ctx: Ctx): Promise<Parts> {
  parts ??= (async () => {
    const sizes = [0, 0];
    const got = [0, 0];
    const one = async (name: string, type: string, i: number) => {
      const r = await fetch(BASE() + name, { signal: ctx.signal });
      if (!r.ok || !r.body) throw new Error(`${name}: ${r.status}`);
      sizes[i] = +(r.headers.get('content-length') ?? 0) || [48.8e6, 28.6e6][i];
      const count = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, c) {
          got[i] += chunk.length;
          ctx.progress(Math.min(0.5, ((got[0] + got[1]) / (sizes[0] + sizes[1])) * 0.5), desktop ? t('Открываю LibreOffice') : t`Загружаю LibreOffice: ${Math.round((got[0] + got[1]) / 1048576)} из 74 МБ`);
          c.enqueue(chunk);
        },
      });
      return new Response(await unzip(r.body.pipeThrough(count)), { headers: { 'Content-Type': type } });
    };
    try {
      const [code, data] = await Promise.all([
        WebAssembly.compileStreaming(one('soffice.wasm.gz', 'application/wasm', 0)),
        one('soffice.data.gz', 'application/octet-stream', 1).then((r) => r.blob()),
      ]);
      return { code, data: URL.createObjectURL(data) };
    } catch (e) {
      ctx.signal?.throwIfAborted();
      console.warn('LibreOffice:', (e as Error).message);
      throw new UserError(desktop ? t('Файлы LibreOffice не читаются. Установите Listo заново.') : t('Не удалось загрузить LibreOffice. Проверьте интернет и попробуйте ещё раз.'));
    }
  })();
  parts.catch(() => (parts = null));
  return parts;
}

const WHY: Record<string, string> = texts({
  timeout: 'LibreOffice не справился с этим файлом за отведённое время. Разделите документ на части или сохраните его в PDF в самом Word.',
  start: 'LibreOffice не запустился. Откройте Listo заново и повторите.',
  memory: 'LibreOffice не хватило памяти этого устройства. Закройте другие вкладки и повторите или откройте файл на компьютере.',
  engine: 'Эта версия браузера не справляется с LibreOffice. Обновите систему или браузер и повторите или откройте файл на компьютере.',
});

class Office {
  private worker: Worker | null = null;
  private seq = 0;
  /** Сколько секунд занял последний запуск. Быстрому компьютеру хватает одной, медленному и занятому на всё нужно больше */
  private pace = 1;
  /** Один файл уже переведён, значит, браузер с LibreOffice справляется */
  private proved = false;
  private wait = new Map<number, { ok: (r: Reply) => void; no: (e: Error) => void }>();

  stop(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const w of this.wait.values()) w.no(new Error(t('LibreOffice остановлен')));
    this.wait.clear();
  }

  private ask(m: object, ms: number, signal?: AbortSignal): Promise<Reply> {
    signal?.throwIfAborted();
    const id = ++this.seq;
    return new Promise((ok, no) => {
      // Своё обещание забираем первым: stop() отвечает остальным, что LibreOffice остановлен
      const give = (e: Error) => {
        if (!this.wait.delete(id)) return;
        clearTimeout(timer);
        this.stop();
        no(e);
      };
      const timer = setTimeout(() => give(new Error('timeout')), ms);
      const end = <T,>(fn: (v: T) => void) => (v: T) => {
        clearTimeout(timer);
        this.wait.delete(id);
        fn(v);
      };
      this.wait.set(id, { ok: end(ok), no: end(no) });
      signal?.addEventListener('abort', () => give(signal.reason as Error), { once: true });
      this.worker!.postMessage({ ...m, id });
    });
  }

  private async start(ctx: Ctx, patience: number): Promise<void> {
    if (this.worker) return;
    const { code, data } = await unpack(ctx);
    ctx.signal?.throwIfAborted();
    ctx.progress(0.55, t('Запускаю LibreOffice'));
    const began = performance.now();
    const w = new Worker(new URL('./office-worker.js', document.baseURI));
    this.worker = w;
    w.onmessage = (e: MessageEvent<Reply>) => {
      const m = e.data;
      if (m.id == null || m.type === 'progress') return;
      const p = this.wait.get(m.id);
      if (m.type === 'error') p?.no(new Error(m.error ?? t('ошибка')));
      else p?.ok(m);
    };
    w.onerror = () => this.stop();
    // Не запустился сам: файл тут ни при чём, и человеку об этом нужно сказать иначе
    const failed = (e: Error) => { throw e.name === 'AbortError' || e.message === 'timeout' ? e : new Error(/memory/i.test(e.message) ? 'memory' : 'start'); };
    await this.ask({ type: 'init', code, sofficeJs: `${BASE()}soffice.js`, sofficeWasm: `${BASE()}soffice.wasm`, sofficeData: data, sofficeWorkerJs: `${BASE()}soffice.worker.js` }, 20_000 * patience, ctx.signal).catch(failed);
    this.pace = Math.min(10, Math.max(1, (performance.now() - began) / 1000));
  }

  private async toPdf(m: object, wait: number, ctx: Ctx): Promise<Uint8Array> {
    const r = await this.ask({ type: 'convert', outputFormat: 'pdf', ...m }, wait, ctx.signal);
    const res = r.data ?? r.outputData ?? (r.result instanceof Uint8Array ? r.result : r.result?.data);
    if (!res?.length) throw new Error(t('пустой результат'));
    this.proved = true;
    return new Uint8Array(res);
  }

  /** Не прочитался файл или с LibreOffice не справился сам браузер? Отвечает заведомо целая таблица из одной клетки */
  private async works(ctx: Ctx): Promise<boolean> {
    for (let i = 0; i < ATTEMPTS && !this.proved; i++) {
      try {
        await this.start(ctx, 1);
        await this.toPdf({ inputData: writeXlsx([{ name: '1', rows: [['1']] }]), inputExt: 'xlsx' }, 20_000 * this.pace, ctx);
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        this.stop();
        if (!FELL.test((e as Error).message)) break;
      }
    }
    return this.proved;
  }

  async convert({ bytes, spare, warn: hurt }: OfficeFile, ext: string, filter: string | undefined, ctx: Ctx): Promise<Uint8Array> {
    let why = '';
    // Повреждённый файл остановит его и в третий раз, долго пробовать незачем
    const attempts = hurt ? 2 : ATTEMPTS;
    const read = async (attempt: number): Promise<Uint8Array | null> => {
      ctx.signal?.throwIfAborted();
      // Тяжёлому документу с каждым разом даём вдвое больше времени
      const patience = 2 ** attempt;
      try {
        await this.start(ctx, patience);
        ctx.progress(0.65 + attempt * 0.05, attempt ? t`Пробую ещё раз (${attempt + 1} из ${attempts})` : t('Превращаю в PDF'));
        // На повреждённом файле LibreOffice скорее встал, чем думает, и держать человека долго незачем
        const wait = ((hurt ? 8_000 : 20_000) + (bytes.length / 1e6) * 5_000) * this.pace * patience;
        return await this.toPdf({ inputData: ((attempt && spare) || bytes).slice(), inputExt: ext, filterOptions: filter }, wait, ctx);
      } catch (e) {
        if (e instanceof UserError || (e as Error).name === 'AbortError') throw e;
        why = (e as Error).message;
        console.warn('LibreOffice:', why);
        this.stop();
        return null;
      }
    };
    for (let attempt = 0; attempt < attempts; attempt++) {
      const pdf = await read(attempt);
      if (pdf) return pdf;
      // Если LibreOffice сам сказал, что файл не читается, одного повтора хватит
      if (attempt && why !== 'timeout' && !FELL.test(why)) break;
    }
    if (!/^(start|memory|timeout)$/.test(why)) {
      const cold = !this.proved;
      if (!(await this.works(ctx))) throw new UserError(WHY.engine);
      // На пробной таблице LibreOffice только что ожил, и теперь ему по силам и сам файл
      const pdf = cold && (await read(0));
      if (pdf) return pdf;
    }
    if (hurt && !/^(start|memory)$/.test(why)) throw new UserError(t('Файл повреждён, и LibreOffice не смог его прочитать. Откройте его в Word или Excel: они предложат восстановить содержимое. Потом сохраните копию и повторите.'));
    throw new UserError(WHY[SAFARI.test(why) ? 'engine' : why] ?? t('LibreOffice не смог прочитать этот файл. Проверьте, что он открывается в Word или Excel без пароля, сохраните его заново и повторите.'));
  }
}

const office = new Office();
let line: Promise<unknown> = Promise.resolve();
let sleeper = 0;

export interface OfficeOptions {
  /** Таблицы: уместить каждый лист на одну страницу */
  oneSheet?: boolean;
}

export function officeToPdf(file: PdfFile, o: OfficeOptions, ctx: Ctx): Promise<{ bytes: Uint8Array; warn?: string }> {
  const run = async () => {
    ctx.signal?.throwIfAborted();
    if (!globalThis.crossOriginIsolated) {
      throw new UserError(t('Браузер не дал LibreOffice общую память. Обновите страницу; если не поможет, откройте файл в программе для компьютера.'));
    }
    clearTimeout(sleeper);
    let ext = (/\.([^.]+)$/.exec(file.name)?.[1] ?? 'docx').toLowerCase();
    let input = await call('officeInput', [file], { signal: ctx.signal });
    // CSV читаем сами: так не важно, в какой он кодировке и с каким разделителем
    if (ext === 'csv' || ext === 'tsv') {
      input = { bytes: writeXlsx([{ name: t('Лист 1'), rows: parseCsv(decodeText(input.bytes), ext === 'tsv' ? '\t' : undefined) }], { numbers: true }) };
      ext = 'xlsx';
    }
    const filter = o.oneSheet ? JSON.stringify({ SinglePageSheets: { type: 'boolean', value: 'true' } }) : undefined;
    try {
      const bytes = await office.convert(input, ext, filter, ctx);
      if (!(await call('isEmpty', [{ name: file.name, bytes }]))) return { bytes, warn: input.warn };
      // Пустой лист вместо документа хуже честного отказа. Но бланк мог быть пустым и сам по себе.
      if (input.warn) throw gone(file.name);
      return { bytes, warn: t('вышли только пустые листы, проверьте исходный файл') };
    } finally {
      // Память большая: через две минуты без работы отдаём её обратно
      sleeper = window.setTimeout(() => office.stop(), 120_000);
    }
  };
  const next = line.then(run, run);
  line = next.catch(() => {});
  return next;
}
