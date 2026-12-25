import { setEnv, type Raster } from '@/core/env';
import { heapSize } from '@/core/pdfium';
import { setLang } from '@/i18n';
import { browserEnv } from './browser-env';
import { ops, type FromWorker, type ToWorker } from './ops';
import { weight } from './weight';

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const waiting = new Map<number, { ok: (r: Raster) => void; no: (e: Error) => void }>();
let asks = 0;

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.t === 'init') {
    setEnv(browserEnv(m.base, (what, bytes) => new Promise((ok, no) => {
      const id = ++asks;
      waiting.set(id, { ok, no });
      post({ t: 'ask', id, what, bytes });
    })));
    return;
  }
  if (m.t === 'answer') {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) w?.no(new Error(m.error));
    else w?.ok(m.raster as Raster);
    return;
  }
  let last = 0;
  const progress = (done: number, label?: string) => {
    const now = performance.now();
    if (now - last < 60) return;
    last = now;
    post({ t: 'progress', id: m.id, done: Math.min(1, Math.max(0, done)), label });
  };
  try {
    if (m.lang) await setLang(m.lang);
    const fn = ops[m.fn] as (...a: unknown[]) => unknown;
    const result = await fn(...m.args, { progress });
    post({ t: 'done', id: m.id, result, held: heapSize() + weight(m.args) + weight(result) }, buffers(result));
  } catch (err) {
    const x = err as Error & { code?: string; file?: string };
    if (!x.code) console.error(x);
    post({ t: 'fail', id: m.id, name: x.name, message: x.message ?? String(err), code: x.code, file: x.file, held: heapSize() + weight(m.args) });
  }
};

/** Большие куски памяти передаём страницу без копирования */
function buffers(v: unknown, found = new Set<Transferable>(), depth = 0): Transferable[] {
  if (depth < 5 && v && typeof v === 'object') {
    if (v instanceof ImageBitmap) found.add(v);
    else if (ArrayBuffer.isView(v)) {
      if (v.buffer instanceof ArrayBuffer && v.byteLength === v.buffer.byteLength) found.add(v.buffer);
    } else for (const x of Array.isArray(v) ? v : Object.values(v)) buffers(x, found, depth + 1);
  }
  return [...found];
}
