/**
 * Две нейросети PP-OCR: одна находит на снимке строки, другая их читает. Обе запускает onnxruntime, всё происходит
 * на этом же устройстве. Файлы движка и моделей кладёт в public/vendor сценарий scripts/vendor.mjs.
 */
import type { InferenceSession } from 'onnxruntime-web/wasm';
import { env } from '../env';
import { once } from '../once';
import type { Model } from './alphabets';
import { decode, type Letter } from './letters';
import { linesOf, type TextLine, type TextMap } from './lines';
import { shrink, stripsOf, type Gray, type Strip } from './strips';

const engine = once(async () => {
  const ort = await import('onnxruntime-web/wasm');
  ort.env.logLevel = 'error';
  // Рядом работают несколько таких же воркеров, а чтение одной строки потоки почти не ускоряют
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await env().asset('vendor/ort/ort-wasm-simd-threaded.wasm');
  return ort;
});

async function open(name: string): Promise<InferenceSession> {
  const [ort, model] = await Promise.all([engine(), env().asset(`vendor/ocr/${name}.onnx`)]);
  // Листы и строки разного размера: без этих двух запретов движок запасал бы память под каждый новый
  return ort.InferenceSession.create(model, { executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false, logSeverityLevel: 3 });
}

const finder = once(() => open('lines'));
/** Читающих моделей три: одна знает кириллицу вместе с латиницей, другая одну латиницу, зато со всеми её значками, третья иероглифы */
const kept = new Map<Model, () => Promise<{ net: InferenceSession; chars: string[] }>>();
function reader(kind: Model) {
  if (!kept.has(kind)) kept.set(kind, once(async () => {
    const [net, list] = await Promise.all([open(kind), env().asset(`vendor/ocr/${kind}.txt`)]);
    return { net, chars: new TextDecoder().decode(list).split('\n') };
  }));
  return kept.get(kind)!();
}

async function run(net: InferenceSession, data: Float32Array, dims: number[]) {
  const ort = await engine();
  const input = new ort.Tensor('float32', data, dims);
  const out = (await net.run({ [net.inputNames[0]]: input }))[net.outputNames[0]];
  return { data: out.data as Float32Array, dims: out.dims };
}

/** Строка обычного письма на листе A4 занимает на такой карте точек десять по высоте: этого модели хватает */
const LONG = 1600;

async function textMap(page: Gray): Promise<TextMap> {
  const k = Math.min(1, LONG / Math.max(page.width, page.height));
  const side = (v: number) => Math.max(32, Math.round((v * k) / 32) * 32);
  const [w, h] = [side(page.width), side(page.height)];
  const small = shrink(page, w, h);
  const n = w * h;
  const x = new Float32Array(n * 3);
  // Модель ждёт три цвета, каждый со своим средним. Цвет ей не нужен, поэтому все три одинаковые
  for (const [c, mean, spread] of [[0, 0.485, 0.229], [1, 0.456, 0.224], [2, 0.406, 0.225]]) {
    const at = c * n;
    for (let i = 0; i < n; i++) x[at + i] = (small[i] / 255 - mean) / spread;
  }
  const { data, dims } = await run(await finder(), x, [1, 3, h, w]);
  const [height, width] = dims.slice(-2);
  return { data, width, height, kx: page.width / width, ky: page.height / height };
}

/**
 * Лежит ли лист на боку. На плане вертикальных размеров бывает больше, чем надписей, а на обложке вдоль поля тянется
 * приписка. Поэтому строки сравниваем по площади, а не по длине, и перевес нужен явный: на лежачем листе он десятикратный
 */
const onSide = (lines: TextLine[]) => {
  const [steep, flat] = [true, false].map((s) => lines.filter((l) => Math.abs(l.uy) > Math.abs(l.ux) === s).reduce((n, l) => n + (l.to - l.from) * l.tall, 0));
  return steep > flat * 3;
};

/** Найти на листе строки и вырезать их ровными полосами. side — лист лежит на боку: строки идут сверху вниз */
export async function findStrips(page: Gray): Promise<{ strips: Strip[]; side: boolean }> {
  const lines = linesOf(await textMap(page));
  return { strips: stripsOf(page, lines), side: onSide(lines) };
}

/** Читающая модель смотрит на строку высотой 48 точек и отвечает на каждые восемь по ширине */
const HIGH = 48;

export async function readLetters(parts: Gray[], kind: Model): Promise<Letter[][]> {
  const { net, chars } = await reader(kind);
  const out: Letter[][] = [];
  for (const part of parts) {
    const w = Math.max(HIGH, Math.round((part.width * HIGH) / part.height));
    const small = shrink(part, w, HIGH);
    const n = w * HIGH;
    const x = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) x[i] = x[n + i] = x[2 * n + i] = small[i] / 127.5 - 1;
    const { data, dims: [, columns, signs] } = await run(net, x, [1, 3, HIGH, w]);
    out.push(decode(data, columns, signs, chars, part.width / columns));
  }
  return out;
}
