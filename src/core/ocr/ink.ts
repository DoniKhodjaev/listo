/** Что говорит о букве сама краска: рост, место над строкой, ширина. Чтецу эти мелочи не видны, а на полосе их легко измерить */
import { isDigit, isLower, isUpper } from './alike';
import type { Letter } from './letters';

/** Что видно на самой полосе, без чтецов */
export interface Sight {
  /** Просветы между буквами: от и до */
  gaps: [number, number][];
  /** Верх и низ краски в каждом столбце. Верх 255 — краски нет */
  top: Uint8Array;
  bottom: Uint8Array;
  /** Границы между ячейками таблицы: слово через них не идёт */
  walls: number[];
}

/** Есть ли под буквой краска вообще */
export function inked(l: Letter, { top }: Sight): boolean {
  for (let x = Math.max(0, Math.floor(l.x0) - 2); x <= Math.min(top.length - 1, l.x1 + 2); x++) if (top[x] !== 255) return true;
  return false;
}

/** Висит ли краска под верхним краем строки, не доставая до её середины */
export function hangs(l: Letter, look: Sight): boolean {
  const box = boxOf(l, look, true);
  return !!box && box.own && box.y1 - box.y0 >= 4 && box.y1 <= 44;
}

export interface Box {
  y0: number;
  y1: number;
  w: number;
  /** Буква стоит отдельно. Если она слиплась с соседней, рост может быть чужим */
  own: boolean;
  /** Насколько правый нижний угол опускается ниже левого: у «қ», «ң» и «щ» там хвостик */
  tail: number;
  /** Ширина мест, где краска не доходит до низа совсем немного: у «₽» там вторая палочка */
  short: number;
}
/** Краска под буквой. exact — место буквы измерено точно; если нет, по краям может зайти сосед */
export function boxOf(l: Letter, { top, bottom, gaps }: Sight, exact: boolean): Box | null {
  let [a, b] = [l.x0, l.x1];
  const x = (a + b) / 2;
  // Пятно краски, в котором стоит буква, если оно не шире самой буквы
  let [left, right] = [0, top.length];
  for (const [from, to] of gaps) {
    if (to <= x + 1) left = Math.max(left, to);
    else if (from >= x - 1) { right = from; break; }
  }
  const own = right - left <= (b - a) * 1.25 + 6;
  if (own) [a, b] = [left, right];
  else {
    const pad = (b - a) * (exact ? 0.12 : 0.22);
    [a, b] = [a + pad, b - pad];
  }
  let [y0, left0, right0] = [255, 0, 0];
  const cut = a + (b - a) * 0.6;
  for (let i = Math.max(0, Math.round(a)); i <= Math.min(top.length - 1, b); i++) {
    y0 = Math.min(y0, top[i]);
    if (i < cut) left0 = Math.max(left0, bottom[i]);
    else right0 = Math.max(right0, bottom[i]);
  }
  if (y0 === 255) return null;
  const y1 = Math.max(left0, right0);
  let short = 0;
  for (let i = Math.max(0, Math.round(a)); i <= Math.min(top.length - 1, b); i++) if (bottom[i] > y0 + (y1 - y0) * 0.7 && bottom[i] < y0 + (y1 - y0) * 0.93) short++;
  return { y0, y1, w: b - a, own, tail: right0 - left0, short };
}

/** Рост заглавных и цифр, рост строчных без выносных и строка, на которой они стоят */
export interface Heights {
  high: number;
  low: number;
  line: number;
  /** Насколько этому можно верить */
  sure: number;
}

/** Буквы без хвостов и чёрточек: по ним рост виден точно */
const LOW_FORM = /[асеоимнптшгвзжкхчъыьэюялөәacemnorsuvwxz]/u;
const HIGH_FORM = /[АБВГЕЖЗИКЛМНОПРСТУФХЧШЪЫЬЭЮЯABCDEFGHIKLMNOPRSTUVWXYZ0-9]/u;
/** Рост меряем по буквам, в которых никто не сомневается */
export function heightsOf(sure: { c: string; box: Box }[]): Heights | null {
  const list = sure.filter(({ c }) => LOW_FORM.test(c) || HIGH_FORM.test(c)).map(({ c, box }) => ({ high: HIGH_FORM.test(c), tall: box.y1 - box.y0, y1: box.y1 }));
  if (list.length < 4) return null;
  const usual = (from: number[]) => from.sort((a, b) => a - b)[from.length >> 1];
  const [caps, small] = [true, false].map((h) => list.filter((b) => b.high === h).map((b) => b.tall));
  let high = caps.length > 1 ? usual(caps) : 0;
  let low = small.length > 2 ? usual(small) : 0;
  const both = high && low;
  if (!high && !low) return null;
  // Есть только заглавные или только строчные: рост вторых обычно около трёх четвертей первых
  high ||= low / 0.73;
  low ||= high * 0.73;
  return high > low * 1.12 ? { high, low, line: usual(list.map((b) => b.y1)), sure: both ? 1 : 0.6 } : null;
}

const clip = (v: number) => Math.max(-1, Math.min(1, v));
/** У таких букв есть хвост, поэтому их рост меряем только по верху */
const TAIL = /[уцщджрpyjgqқңҳғұү]/iu;

/**
 * Насколько рост краски не подходит такой букве, от 0 до 1. Заглавной и цифре не подходит рост строчной, а строчной — рост
 * заглавной, если у неё самой нет палочки или точки наверху. Между двумя буквами одного роста он не выбирает
 */
export function misfit(c: string, b: Box, h: Heights): number {
  const size = TAIL.test(c) ? h.line - b.y0 : b.y1 - b.y0;
  // Латинская «k» с палочкой до верха, как и «K»
  if (/[kK]/.test(c) || size < h.low * 0.75 || size > h.high * 1.25) return 0;
  /** 1 — ростом с заглавную, −1 — со строчную */
  const tall = clip((size - (h.high + h.low) / 2) / ((h.high - h.low) / 2.6)) * h.sure;
  // Мелкая цифра под строкой — это индекс: «CO₂»
  if (tall < 0) return isUpper(c) || (isDigit(c) && Math.abs(b.y1 - h.line) < h.high * 0.08) ? -tall : 0;
  return LOW_FORM.test(c) || (isLower(c) && TAIL.test(c)) ? tall : 0;
}

/** Похожа ли краска на такой знак: от −1 до 1. О буквах и о знаках, у которых своей приметы нет, молчит */
export function looks(c: string, b: Box, h: Heights): number {
  const tall = (b.y1 - b.y0) / h.high;
  /** Насколько знак приподнят над строкой */
  const up = (h.line - b.y1) / h.high;
  const wide = b.w / h.high;
  const more = (v: number, edge: number, soft: number) => clip((v - edge) / soft);
  if (/[.,]/.test(c)) {
    if (tall > 0.5) return b.own ? -1 : 0;
    if (up > 0.2) return -1;
    const comma = (more(tall, 0.235, 0.05) + more(-up, 0.06, 0.05)) / 2;
    return c === ',' ? comma : -comma;
  }
  if (/[-–—−·•]/.test(c)) {
    if (tall > 0.5) return -1;
    if (up < 0.1) return -1;
    const long = more(wide / Math.max(0.04, tall), 1.65, 0.4);
    return /[·•]/.test(c) ? -long : long;
  }
  if (/['’‘`ʼʻ]/.test(c)) return tall > 0.55 ? 0 : more(up, 0.42, 0.12);
  if (/[²³¹ºª°]/.test(c)) return Math.min(more(up, 0.2, 0.08), more(0.85, tall, 0.1));
  if (/[қңҳҷщцкнхчши]/i.test(c)) {
    if (!b.own) return 0;
    // Хвостик короткий. Если угол ушёл совсем низко, это скорее буква слиплась с запятой
    const tail = b.tail / h.high;
    return (tail > 0.17 ? 0.3 : tail > 0.05 ? 0.85 : tail < 0.02 ? -0.35 : 0) * (/[қңҳҷщц]/i.test(c) ? 1 : -1);
  }
  // Буква «Р» под чашей пуста, а у рубля там палочка. Пятно под буквой опускает низ, и тогда о рубле лучше молчать
  if (c === '₽') return tall < 0.85 || tall > 1.15 || Math.abs(up) > 0.1 ? 0 : Math.max(0, more(b.short / h.high, 0.075, 0.02));
  // Ноль уже буквы «О»: ширины в три четверти роста у него не бывает
  if (c === '0' && tall > 0.8) return b.own ? -Math.max(0, more(wide, 0.745, 0.04)) : 0;
  // Цифра или буква, повисшая над строкой, — скорее степень или номер: «м²», «1.º»
  if (/[123oaоа0]/.test(c)) return tall > 0.8 || tall < 0.3 ? 0 : -Math.max(0, more(up, 0.24, 0.06));
  return 0;
}
