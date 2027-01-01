import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFContext, type PDFObject } from '@cantoo/pdf-lib';
import { rewrite } from './content';
import { IDENTITY, inverse, mul, type Mat } from './matrix';

const N = (s: string) => PDFName.of(s);
const dictOf = (o: PDFObject | undefined): PDFDict | undefined => (o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : undefined);

/** Матрица рисунка. Если она не записана, оси у него те же, что и снаружи. */
export function matrixOf(x: PDFStream): Mat {
  const mat = x.dict.lookup(N('Matrix'));
  if (!(mat instanceof PDFArray) || mat.size() !== 6) return IDENTITY;
  return mat.asArray().map((_, i) => mat.lookup(i)).map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) as Mat;
}

export const axes = (mat: Mat): string => `${mat.map((v) => PDFNumber.of(v)).join(' ')} cm`;

const SMASK = N('SMask');
/** Настройки, от которых зависит вид листа */
const LOOK = [N('ca'), N('CA'), N('BM'), SMASK];
/** С такими лист начинается: всё видно целиком */
const START = ['1', '/Normal', '/None'];
/** Меняет ли эта настройка вид, с которого лист начинается */
const changed = (v: PDFObject | undefined): v is PDFObject => !!v && !START.includes(String(v));

/** Рисунок маски, которую включают эти настройки */
function maskOf(state: PDFDict): PDFStream | undefined {
  const x = dictOf(state.lookup(SMASK))?.lookup(N('G'));
  return x instanceof PDFStream ? x : undefined;
}

/**
 * Записывая лист заново, PDFium ошибается дважды. Маска ложится по осям, которые стоят в миг её включения, а он сначала включает маску
 * и лишь потом ставит оси: мягкая тень карточки превращалась в серую плашку. И после каждой фигуры он забывает, что включили до неё:
 * вторая тень той же силы становилась чёрной. Поэтому он получает команды, где каждое включение называет всё, что сейчас действует,
 * а маски стоят в осях самого листа: разница перенесена в матрицу маски. Выглядит такой лист точно так же.
 *
 * base — в каких осях начинаются эти команды, add — куда положить новую маску. Если менять нечего, вернёт null.
 */
export function levelled(
  context: PDFContext, res: PDFDict | undefined, read: () => Uint8Array, base: Mat, add: (mask: PDFStream) => PDFRef,
): { content: Uint8Array; res: PDFDict } | null {
  const list = dictOf(res?.lookup(N('ExtGState')));
  if (!list?.keys().some((name) => LOOK.some((k) => changed(dictOf(list.lookup(name))?.lookup(k))))) return null;
  const next = list.clone(context);
  const ready = new Map<string, string>();
  const masks = new Map<string, PDFDict>();
  /** on — что сейчас включено. По key одинаковые значения узнают друг друга. */
  interface Now { at: Mat; on: Map<PDFName, { value: PDFObject; key: string }> }
  const above: Now[] = [];
  let now: Now = { at: base, on: new Map() };
  let inText = false;
  let content: Uint8Array | null = null;
  try {
    content = rewrite(read(), ({ name }, arg) => {
      if (name === 'q') above.push(now);
      else if (name === 'Q') now = above.pop() ?? now;
      else if (name === 'cm') now = { ...now, at: mul([0, 1, 2, 3, 4, 5].map((i) => Number(arg(i))) as Mat, now.at) };
      else if (name === 'BT' || name === 'ET') inText = name === 'BT';
      const state = name === 'gs' ? dictOf(list.lookup(N(arg(0).slice(1)))) : undefined;
      if (!state) return null;
      const { at } = now;
      const back = inverse(at);
      const still = at.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9);
      // Внутри текста оси менять нельзя, и маска там остаётся как была
      const free = still || (!inText && back.every(Number.isFinite));
      const on = new Map(now.on);
      for (const k of LOOK) {
        const value = state.lookup(k);
        if (changed(value)) on.set(k, { value, key: String(value) });
        else if (value) on.delete(k);
      }
      const mask = maskOf(state);
      if (mask && free) {
        const key = `${arg(0)} ${at}`;
        if (!still && !masks.has(key)) {
          const soft = state.lookup(SMASK, PDFDict).clone(context);
          const dict = mask.dict.clone(context);
          dict.set(N('Matrix'), context.obj(mul(matrixOf(mask), at)));
          soft.set(N('G'), add(PDFRawStream.of(dict, mask.getContents())));
          masks.set(key, soft);
        }
        on.set(SMASK, { value: masks.get(key) ?? state.lookup(SMASK)!, key });
      } else if (mask || !free) on.delete(SMASK);
      now = { at, on };
      if (![...on.keys()].some((k) => !state.has(k)) && (still || !on.has(SMASK))) return null;
      const key = `${arg(0)} ${[...on].map(([k, x]) => `${k} ${x.key}`)}`;
      if (!ready.has(key)) {
        const own = state.clone(context);
        for (const [k, { value }] of on) own.set(k, value);
        let n = ready.size;
        while (next.has(N(`Look${n}`))) n++;
        next.set(N(`Look${n}`), own);
        ready.set(key, `Look${n}`);
      }
      const call = `/${ready.get(key)} gs`;
      return on.has(SMASK) && !still ? `${axes(back)} ${call} ${axes(at)}` : call;
    });
  } catch {
    // Команды не прочитались: пусть остаются как есть
  }
  if (!content) return null;
  const out = res!.clone(context);
  out.set(N('ExtGState'), next);
  return { content, res: out };
}
