import { desktop } from '@/app/desktop';
import { useSettings } from '@/app/settings';
import type { Model } from '@/core/ocr/alphabets';
import type { Letter } from '@/core/ocr/letters';
import type { Gray, Strip } from '@/core/ocr/strips';
import { t } from '@/i18n';
import { Pool, tight } from '@/worker/client';
import { load } from '@/worker/load';

/** Без работы потоки с моделями закрываем, мс: память им нужна большая, а назад её отдаёт только конец потока. Где её мало, не ждём */
const LINGER = tight ? 1 : 20_000;
/** Поиск строк держит до 270 МБ, зато идёт быстро: один поток успевает за четырьмя, которые читают */
export const finder = new Pool(1, LINGER);
/** Чтение букв — около 60 МБ */
export const letters = new Pool(1, LINGER);
/** Столько точек по ширине полос отдаём одному потоку за раз: одну страницу тогда читают сразу несколько */
const PORTION = 6000;

/**
 * Модели для трудных сканов и движок к ним сайт отдаёт при первом распознавании, дальше они лежат в браузере. Качаем их здесь,
 * а не в воркерах: воркеров несколько, и каждый просил бы своё. Им остаётся взять готовое.
 */
const ENGINE = 'vendor/ort/ort-wasm-simd-threaded.wasm';
/** Байты. По ответу сервера размер не узнать: движок он по дороге сжимает */
const SIZES = {
  [ENGINE]: 14848852, 'vendor/ocr/lines.onnx': 1780590,
  'vendor/ocr/cyrillic.onnx': 8048799, 'vendor/ocr/latin.onnx': 8042023, 'vendor/ocr/han.onnx': 21159378,
  'vendor/ocr/cyrillic.txt': 2780, 'vendor/ocr/latin.txt': 2615, 'vendor/ocr/han.txt': 74946,
};

interface Coming {
  size: number;
  got: number;
  done: Promise<void>;
  hear: Set<() => void>;
}
const files = new Map<string, Coming>();

function take(path: keyof typeof SIZES): Coming {
  const known = files.get(path);
  if (known) return known;
  const f: Coming = { size: SIZES[path], got: 0, hear: new Set(), done: Promise.resolve() };
  f.done = load(new URL(path, document.baseURI).href, (got) => {
    f.got = Math.max(f.got, got);
    for (const heard of f.hear) heard();
  }).then(() => {});
  f.done.catch(() => files.delete(path));
  files.set(path, f);
  return f;
}

/** Дождаться модели. tell слышит, сколько процентов пришло. Остановка снимает с ожидания, а загрузка идёт дальше: она ещё пригодится */
export async function bring(model: 'lines' | Model, tell: (percent: number) => void, signal?: AbortSignal): Promise<void> {
  if (desktop) return;
  signal?.throwIfAborted();
  // К модели, которая читает, нужен ещё список её букв
  const need = [take(ENGINE), take(`vendor/ocr/${model}.onnx`), ...(model === 'lines' ? [] : [take(`vendor/ocr/${model}.txt`)])].filter((f) => f.got < f.size);
  const sum = (of: 'got' | 'size') => need.reduce((s, f) => s + f[of], 0);
  const heard = () => tell(Math.floor((sum('got') / sum('size')) * 100));
  for (const f of need) f.hear.add(heard);
  let stop = () => {};
  try {
    await new Promise<unknown>((ok, no) => {
      stop = () => no(signal!.reason);
      signal?.addEventListener('abort', stop, { once: true });
      Promise.all(need.map((f) => f.done)).then(ok, no);
    });
  } finally {
    signal?.removeEventListener('abort', stop);
    for (const f of need) f.hear.delete(heard);
  }
}

export interface Wait {
  signal?: AbortSignal;
  /** Что происходит, словами для человека */
  say?(label: string): void;
}

/** Из памяти браузера модели приходят быстрее, и говорить о загрузке не о чем, мс */
const SOON = 700;

async function ready(model: 'lines' | Model, { signal, say }: Wait): Promise<void> {
  const since = Date.now();
  let told = false;
  await bring(model, (percent) => {
    if (told ||= Date.now() - since > SOON) say?.(t`Загружаю модели распознавания: ${percent}%. Это нужно один раз`);
  }, signal);
  if (told) say?.(t('Готовлю распознавание'));
}

/** Найти на листе строки */
export async function findStrips(page: Gray, w: Wait): Promise<{ strips: Strip[]; side: boolean }> {
  await ready('lines', w);
  finder.resize(Math.ceil(useSettings.getState().workers / 4));
  return finder.call('findStrips', [page], { signal: w.signal });
}

/** Прочитать куски полос */
export async function readLetters(parts: Gray[], kind: Model, w: Wait): Promise<Letter[][]> {
  await ready(kind, w);
  letters.resize(useSettings.getState().workers);
  const lots: Gray[][] = [];
  let wide = Infinity;
  for (const p of parts) {
    if (wide > PORTION) {
      lots.push([]);
      wide = 0;
    }
    lots[lots.length - 1].push(p);
    wide += p.width;
  }
  return (await Promise.all(lots.map((lot) => letters.call('readLetters', [lot, kind], { signal: w.signal })))).flat();
}
