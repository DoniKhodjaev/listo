import { Inflate, strFromU8, unzipSync } from 'fflate';
import { t } from '@/i18n';
import { UserError } from './env';

/** DOCX, XLSX, EPUB и CBZ внутри обычные архивы. Из недокачанного или побитого архива достаём всё, что уцелело. */

export interface Unzipped {
  files: Record<string, Uint8Array>;
  /** Архив цел. Иначе он собран по частям, и как раньше его не открыть. */
  whole: boolean;
  /** Прочитаны не до конца или с ошибкой */
  torn: string[];
  /** Осталось только имя */
  lost: string[];
}

interface Entry {
  /** Ключ, под которым часть отдаёт fflate */
  key: string;
  name: string;
  /** Имя записано дважды: в оглавлении и перед самими данными. Если они разошлись, верное одно из двух. */
  alias: string;
  method: number;
  locked: boolean;
  crc: number;
  size: number;
  /** Где могут начинаться данные: у побитого заголовка точное место неизвестно */
  at: number[];
}

const PART = 0x04034b50;
const LISTED = 0x02014b50;
const LIST_END = 0x06054b50;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
export function crc32(b: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/** Проводник Windows пишет русские имена в кодировке DOS и нигде этого не отмечает */
function nameOf(raw: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return new TextDecoder('ibm866').decode(raw);
  }
}

/** Части по оглавлению архива, оно записано в самом конце */
function listed(b: Uint8Array, v: DataView): Entry[] | null {
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== LIST_END) if (--end < b.length - 66_000) return null;
  if (end < 0) return null;
  const out: Entry[] = [];
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (p + 46 > b.length || v.getUint32(p, true) !== LISTED) return out.length ? out : null;
    const flags = v.getUint16(p + 8, true);
    const [name, extra, note] = [28, 30, 32].map((k) => v.getUint16(p + k, true));
    const from = v.getUint32(p + 42, true);
    const whole = from + 30 <= b.length && v.getUint32(from, true) === PART;
    const raw = b.subarray(p + 46, p + 46 + name);
    out.push({
      key: strFromU8(raw, !(flags & 2048)), name: nameOf(raw), alias: nameOf(whole ? b.subarray(from + 30, from + 30 + v.getUint16(from + 26, true)) : raw),
      method: v.getUint16(p + 10, true), locked: !!(flags & 1), crc: v.getUint32(p + 16, true), size: v.getUint32(p + 20, true),
      at: whole ? [from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true)] : [from + 30 + name, from + 30 + name + extra],
    });
    p += 46 + name + extra + note;
  }
  return out;
}

/** Части по их собственным заголовкам: так читается архив, от которого осталось только начало */
function found(b: Uint8Array, v: DataView): Entry[] {
  const next = (from: number, ...marks: number[]) => {
    for (let i = b.indexOf(0x50, from); i >= 0 && i + 30 <= b.length; i = b.indexOf(0x50, i + 1)) if (marks.includes(v.getUint32(i, true))) return i;
    return -1;
  };
  const out: Entry[] = [];
  for (let i = next(0, PART); i >= 0;) {
    const flags = v.getUint16(i + 6, true);
    const at = i + 30 + v.getUint16(i + 26, true) + v.getUint16(i + 28, true);
    const name = nameOf(b.subarray(i + 30, i + 30 + v.getUint16(i + 26, true)));
    let [crc, size] = [v.getUint32(i + 14, true), v.getUint32(i + 18, true)];
    if (flags & 8 && !size) {
      // Размер и сумма записаны после самих данных
      const stop = next(at, PART, LISTED);
      const tail = stop > at + 12 ? stop - 12 : -1;
      crc = tail > 0 ? v.getUint32(tail, true) : 0;
      size = tail > 0 ? v.getUint32(tail + 4, true) : b.length - at;
    }
    out.push({ key: name, name, alias: name, method: v.getUint16(i + 8, true), locked: !!(flags & 1), crc, size, at: [at] });
    i = next(Math.max(i + 4, Math.min(at + size, b.length)), PART);
  }
  return out;
}

/** Распаковать до места поломки */
export function inflate(raw: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  const s = new Inflate((c) => void parts.push(c));
  try {
    // Понемногу: порция, на которой случилась ошибка, пропадает целиком
    for (let i = 0; i < raw.length; i += 128) s.push(raw.subarray(i, i + 128), i + 128 >= raw.length);
  } catch { /* дальше данные испорчены */ }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Архив ли это. У повреждённого начало могло и пропасть, тогда его выдаёт оглавление. */
export const isZip = (b: Uint8Array): boolean => (b[0] === 0x50 && b[1] === 0x4b) || !!listed(b, view(b));

/** Открыть архив и сверить контрольную сумму каждой части. Из повреждённого достаём всё, что читается. */
export function openZip(b: Uint8Array, wanted: (name: string) => boolean = () => true): Unzipped {
  const want = (e: Entry) => [e.name, e.alias].some((n) => !n.endsWith('/') && wanted(n));
  const v = view(b);
  const list = listed(b, v)?.filter(want);
  if (list?.some((e) => e.locked)) throw new UserError(t('Архив закрыт паролем. Распакуйте его в Проводнике и положите сюда сами файлы.'));
  if (list) {
    try {
      const keys = new Set(list.map((e) => e.key));
      const got = unzipSync(b, { filter: (f) => keys.has(f.name) });
      if (list.every((e) => e.name === e.alias && got[e.key] && crc32(got[e.key]) === e.crc)) {
        return { files: Object.fromEntries(list.map((e) => [e.name, got[e.key]])), whole: true, torn: [], lost: [] };
      }
    } catch { /* собираем по частям */ }
  }
  const r: Unzipped = { files: {}, whole: false, torn: [], lost: [] };
  for (const e of list ?? found(b, v).filter(want)) {
    let best = new Uint8Array(0);
    let whole = false;
    for (const at of e.at) {
      const raw = b.subarray(at, at + e.size);
      const data = e.method === 8 ? inflate(raw) : e.method === 0 ? raw : best;
      whole = crc32(data) === e.crc;
      if (whole || data.length > best.length) best = data as Uint8Array<ArrayBuffer>;
      if (whole) break;
    }
    // Из двух разошедшихся имён берём то, где нет посторонних знаков, а если хороши оба, то оба
    const names = [...new Set([e.name, e.alias])].filter((n, _, l) => l.length === 1 || /^[\wа-яё[\]./ (),-]+$/i.test(n));
    if (whole || best.length) for (const n of names) r.files[n] = best;
    if (!whole) (best.length ? r.torn : r.lost).push(...(names.length ? names : [e.name]));
  }
  return r;
}

/** Содержимое по порядку имён. У повреждённого архива одна часть может числиться под двумя именами, берём её один раз. */
export function partsOf(z: Unzipped): [string, Uint8Array][] {
  const once = new Map(Object.entries(z.files).map(([name, bytes]) => [bytes, name]));
  return [...once].map(([bytes, name]): [string, Uint8Array] => [name, bytes]).sort(([a], [b]) => a.localeCompare(b, 'ru', { numeric: true }));
}
