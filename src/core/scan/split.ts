import { decodePDFRawStream, PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFContext, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { bitsStream } from '../ccitt';
import { operators } from '../content';
import { lossless, type Renewed } from './mend';

/**
 * Снимок с отдельной маской. В скане, сжатом слоями, буквы хранит маска, а снимок знает только их цвет. Закрашивая кусок листа, движок
 * меняет точки снимка, а такую маску теряет или огрубляет, и вместе с одним словом пропали бы все остальные. Поэтому он получает снимок
 * и маску порознь, обычными картинками на одном и том же месте, а потом они собираются обратно. Рядом с каждой лежит ровная серая
 * картинка того же размера: по ней видно, какие точки закрашены.
 */

const N = (s: string) => PDFName.of(s);
const MARK = 'ListoSplit';
/** Серый, которым заполнены следы: закраска бывает только чёрной или белой */
const GRAY = 0x80;

const sizeOf = ({ dict }: PDFStream): [number, number] => {
  const [w, h] = ['Width', 'Height'].map((k) => dict.lookup(N(k))).map((v) => (v instanceof PDFNumber ? v.asNumber() : 0));
  return [w, h];
};
const isImage = (x: PDFObject | undefined): x is PDFStream => x instanceof PDFStream && x.dict.lookup(N('Subtype')) === N('Image');
const contentOf = (x: PDFStream) => (x instanceof PDFRawStream ? decodePDFRawStream(x).decode() : x.getContents());

/** Сколько точек в картинке */
export const dotsIn = (x: PDFObject): number => (isImage(x) ? sizeOf(x)[0] * sizeOf(x)[1] : 0);

/** Другие варианты того же снимка: они показали бы прежние слова */
const OTHERS = ['Alternates', 'OPI'];

/** Тот же снимок с правкой: меняются байты и то, как они сжаты, а профиль цвета, маска и прочее остаются */
export function anew(context: PDFContext, old: PDFStream, { jpeg, dots }: Renewed): PDFStream {
  const dict = old.dict.clone(context);
  for (const k of ['Length', ...OTHERS]) dict.delete(N(k));
  if (jpeg) {
    const [filter, params] = ['Filter', 'DecodeParms'].map((k) => dict.lookup(N(k)));
    if (filter instanceof PDFArray) {
      dict.set(N('Filter'), N('DCTDecode'));
      const last = params instanceof PDFArray ? params.lookup(filter.size() - 1) : undefined;
      if (last instanceof PDFDict) dict.set(N('DecodeParms'), last);
      else dict.delete(N('DecodeParms'));
    }
    return PDFRawStream.of(dict, jpeg);
  }
  const { bytes, bits, colors, two } = lossless(dots!);
  dict.set(N('Filter'), N('FlateDecode'));
  dict.set(N('DecodeParms'), context.obj({ Predictor: 15, Colors: colors, BitsPerComponent: bits, Columns: dots!.width }));
  dict.set(N('BitsPerComponent'), PDFNumber.of(bits));
  if (!dots!.same) {
    dict.delete(N('Decode'));
    const plain = !two || (two[0].every((v) => v === 0) && two[1].every((v) => v === 255));
    const hex = (list: number[]) => list.map((v) => v.toString(16).padStart(2, '0')).join('');
    dict.set(N('ColorSpace'), plain ? N(colors === 3 ? 'DeviceRGB' : 'DeviceGray') : context.obj([N('Indexed'), N('DeviceRGB'), 1, PDFHexString.of(hex(two.flat()))]));
  }
  return PDFRawStream.of(dict, bytes);
}

/** Маска, которую движок при закраске не сохранит: вырезанная без полутонов или другого размера, чем сам снимок */
export function veilOf(x: PDFObject): PDFStream | null {
  if (!isImage(x)) return null;
  const [soft, hard] = ['SMask', 'Mask'].map((k) => x.dict.lookup(N(k)));
  if (soft instanceof PDFStream) return String(sizeOf(soft)) === String(sizeOf(x)) ? null : soft;
  return hard instanceof PDFStream ? hard : null;
}

/** Положить вместо снимка форму, в которой он и его маска лежат порознь. Вернёт номера новых картинок. */
export function split(context: PDFContext, ref: PDFRef, was: PDFStream, veil: PDFStream, next: () => PDFRef): PDFRef[] {
  const put = (x: PDFStream): PDFRef => {
    const own = next();
    context.assign(own, x);
    return own;
  };
  const bare = (x: PDFStream): PDFRef => {
    const dict = x.dict.clone(context);
    if (String(dict.lookup(N('ImageMask'))) === 'true') {
      dict.set(N('ColorSpace'), N('DeviceGray'));
      dict.set(N('BitsPerComponent'), PDFNumber.of(1));
    }
    for (const k of ['Mask', 'SMask', 'ImageMask', 'Matte', 'OC']) dict.delete(N(k));
    return put(PDFRawStream.of(dict, x.getContents()));
  };
  const trace = ([w, h]: [number, number]): PDFRef => put(context.flateStream(new Uint8Array(Math.ceil(w / 8) * h), {
    Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 1, ColorSpace: ['Indexed', 'DeviceGray', 1, PDFHexString.of('8080')],
  } as never));
  const parts = [bare(was), trace(sizeOf(was)), bare(veil), trace(sizeOf(veil))];
  const names = parts.map((_, i) => `P${i}`);
  context.assign(ref, context.stream(names.map((n) => `q /${n} Do Q`).join(' '), {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], [MARK]: ref.objectNumber, Resources: { XObject: Object.fromEntries(parts.map((p, i) => [names[i], p])) },
  } as never));
  return parts;
}

/** Номер снимка, вместо которого стоит эта форма */
export function splitFrom(x: PDFObject): number | undefined {
  const v = x instanceof PDFStream ? x.dict.lookup(N(MARK)) : undefined;
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

/** Точки картинки, какими их записал движок: по числу на серую и по три на цветную */
interface Points {
  width: number;
  height: number;
  step: number;
  data: Uint8Array;
}
const pointsOf = (x: PDFStream): Points => {
  const [width, height] = sizeOf(x);
  const data = contentOf(x);
  return { width, height, step: Math.floor(data.length / (width * height)), data };
};

/** Какие точки закрашены. null — ни одной: следа движок не касался, и в нём по-прежнему бит на точку. */
function painted(trace: PDFStream): Uint8Array | null {
  const { width, height, step, data } = pointsOf(trace);
  if (!step) return null;
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = +(data[i * step] !== GRAY);
  return out;
}

/** Под закраской остаются цвета соседних точек: крупная точка чёрного или белого размылась бы на буквы рядом */
function spread({ width, height, step, data }: Points, hit: Uint8Array): void {
  const near = (i: number): number[] => {
    const x = i % width;
    return [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width < width * height ? i + width : -1].filter((j) => j >= 0);
  };
  const queue: number[] = [];
  hit.forEach((v, i) => {
    if (!v && near(i).some((j) => hit[j])) queue.push(i);
  });
  for (let q = 0; q < queue.length; q++) for (const j of near(queue[q])) {
    if (!hit[j]) continue;
    hit[j] = 0;
    data.copyWithin(j * step, queue[q] * step, (queue[q] + 1) * step);
    queue.push(j);
  }
}

/** Собрать снимок из закрашенных частей. Под закраской он прозрачный: там видно то, что закрашено под ним или поставлено сверху. */
export function joined(doc: PDFDocument, form: PDFStream, was: PDFStream): PDFStream | null {
  const { context } = doc;
  const list = form.dict.lookup(N('Resources'), PDFDict).lookup(N('XObject'));
  const code = contentOf(form);
  const parts = [...operators(code)].flatMap(({ name, args: [at] }) => {
    const x = name === 'Do' && list instanceof PDFDict ? list.lookup(N(String.fromCharCode(...code.subarray(at[0] + 1, at[1])))) : undefined;
    return x instanceof PDFStream ? [x] : [];
  });
  // Закраска накрыла снимок целиком, и движок его убрал
  if (parts.length < 4) return null;
  const [color, shape] = [painted(parts[1]), painted(parts[3])];
  if (!color && !shape) return was;
  const veil = veilOf(was)!;
  const soft = was.dict.lookup(N('SMask')) === veil;
  let out: PDFStream = PDFRawStream.of(was.dict.clone(context), was.getContents());
  if (color) {
    const p = pointsOf(parts[0]);
    if (p.width * 2 < sizeOf(veil)[0]) spread(p, color);
    out = anew(context, was, { dots: { width: p.width, height: p.height, gray: p.step < 3, data: p.data } });
  }
  // Прежние слова остались бы и в другом варианте снимка, и во второй маске: там, где есть первая, её не показывают
  for (const k of [...OTHERS, ...(soft ? ['Mask'] : [])]) out.dict.delete(N(k));
  if (!shape) return out;
  const { width, height, step, data } = pointsOf(parts[2]);
  const now = new Uint8Array(width * height);
  for (let i = 0; i < now.length; i++) if (!shape[i]) now[i] = soft ? data[i * step] : +(data[i * step] < GRAY);
  if (!soft) out.dict.set(N('Mask'), bitsStream(doc, now, width, height, true));
  else {
    const mask = anew(context, veil, { dots: { width, height, gray: true, data: now, same: true } });
    mask.dict.delete(N('Decode'));
    mask.dict.set(N('ColorSpace'), N('DeviceGray'));
    out.dict.set(N('SMask'), context.register(mask));
  }
  return out;
}
