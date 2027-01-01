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

/** Рисунок маски, которую включают эти настройки */
function maskOf(state: PDFObject | undefined): PDFStream | undefined {
  const x = dictOf(dictOf(state)?.lookup(N('SMask')))?.lookup(N('G'));
  return x instanceof PDFStream ? x : undefined;
}

/**
 * Маска ложится по осям, которые стоят в миг её включения. Записывая лист заново, PDFium сначала включает маску и лишь потом ставит оси,
 * и мягкая тень карточки превращалась в серую плашку. Поэтому он получает команды, где маски уже включены в осях самого листа,
 * а разница перенесена в матрицу маски. Выглядит такой лист точно так же.
 *
 * base — в каких осях начинаются эти команды, add — куда положить новую маску. Если менять нечего, вернёт null.
 */
export function levelled(
  context: PDFContext, res: PDFDict | undefined, read: () => Uint8Array, base: Mat, add: (mask: PDFStream) => PDFRef,
): { content: Uint8Array; res: PDFDict } | null {
  const list = dictOf(res?.lookup(N('ExtGState')));
  if (!list?.keys().some((name) => maskOf(list.lookup(name)))) return null;
  const next = list.clone(context);
  const ready = new Map<string, string>();
  const above: Mat[] = [];
  let at = base;
  let inText = false;
  let content: Uint8Array | null = null;
  try {
    content = rewrite(read(), ({ name }, arg) => {
      if (name === 'q') above.push(at);
      else if (name === 'Q') at = above.pop() ?? at;
      else if (name === 'cm') at = mul([0, 1, 2, 3, 4, 5].map((i) => Number(arg(i))) as Mat, at);
      else if (name === 'BT' || name === 'ET') inText = name === 'BT';
      if (name !== 'gs' || inText || at.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9)) return null;
      const state = list.lookup(N(arg(0).slice(1)));
      const mask = maskOf(state);
      const back = inverse(at);
      if (!mask || !back.every(Number.isFinite)) return null;
      const key = `${arg(0)} ${at}`;
      if (!ready.has(key)) {
        const own = (state as PDFDict).clone(context);
        const soft = own.lookup(N('SMask'), PDFDict).clone(context);
        const dict = mask.dict.clone(context);
        dict.set(N('Matrix'), context.obj(mul(matrixOf(mask), at)));
        soft.set(N('G'), add(PDFRawStream.of(dict, mask.getContents())));
        own.set(N('SMask'), soft);
        let n = ready.size;
        while (next.has(N(`Mask${n}`))) n++;
        next.set(N(`Mask${n}`), own);
        ready.set(key, `Mask${n}`);
      }
      return `${axes(back)} /${ready.get(key)} gs ${axes(at)}`;
    });
  } catch {
    // Команды не прочитались: пусть остаются как есть
  }
  if (!content) return null;
  const out = res!.clone(context);
  out.set(N('ExtGState'), next);
  return { content, res: out };
}
