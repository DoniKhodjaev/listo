/** Контейнер OLE: в нём Office хранит старые DOC, XLS и PPT, а ещё новые форматы, если они под паролем */

/** Номера секторов от этого и выше служебные: конец цепочки или пустое место */
const END = 0xfffffffa;
const FREE = 0xffffffff;

export const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const words = (b: Uint8Array) => { const v = view(b); return Array.from({ length: b.length >> 2 }, (_, i) => v.getUint32(i * 4, true)); };

export function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Короче не бывает: заголовок, карта секторов и каталог */
const LEAST = 1536;

export const isOle = (b: Uint8Array): boolean => b.length > 4 && view(b).getUint32(0) === 0xd0cf11e0;

function open(b: Uint8Array) {
  const v = view(b);
  const size = 1 << v.getUint16(30, true);
  const sector = (n: number) => b.subarray((n + 1) * size, (n + 2) * size);
  const tables = words(b.subarray(76, 512));
  for (let n = v.getUint32(68, true), left = b.length / size; n < END && left > 0; left--) {
    const more = words(sector(n));
    n = more.pop() ?? END;
    tables.push(...more);
  }
  // Сколько из этих номеров настоящие, записано рядом: дальше в исправных файлах пусто, а в побитых бывает мусор
  const maps = tables.filter((n) => n < END).slice(0, v.getUint32(44, true));
  return { v, size, sector, maps, fat: maps.flatMap((n) => words(sector(n))) };
}

/** Нужные потоки из контейнера */
export function streams(b: Uint8Array, names: string[]): Map<string, Uint8Array> {
  if (b.length < LEAST) return new Map();
  const { v, sector, fat } = open(b);
  const small = 1 << v.getUint16(32, true);
  const chain = (from: number, next: number[], part: (n: number) => Uint8Array) => {
    const parts: Uint8Array[] = [];
    for (let n = from; n < END && parts.length <= next.length; n = next[n] ?? END) parts.push(part(n));
    return concat(parts);
  };
  const list = chain(v.getUint32(48, true), fat, sector);
  const at = view(list);
  const entries = Array.from({ length: list.length >> 7 }, (_, i) => i * 128).map((o) => ({
    name: new TextDecoder('utf-16le').decode(list.subarray(o, o + Math.max(0, Math.min(64, at.getUint16(o + 64, true)) - 2))),
    type: list[o + 66], start: at.getUint32(o + 116, true), length: at.getUint32(o + 120, true),
  }));
  const root = entries.find((e) => e.type === 5);
  const found = new Map<string, Uint8Array>();
  for (const e of entries.filter((x) => x.type === 2 && names.includes(x.name))) {
    let data: Uint8Array;
    if (e.length < v.getUint32(56, true)) {
      const mini = chain(root?.start ?? END, fat, sector);
      data = chain(e.start, words(chain(v.getUint32(60, true), fat, sector)), (n) => mini.subarray(n * small, (n + 1) * small));
    } else data = chain(e.start, fat, sector);
    found.set(e.name, data.subarray(0, e.length));
  }
  return found;
}

/**
 * Оборванный файл дополнить пустыми секторами до прежней длины: тогда всё, что было до обрыва, снова на своих местах.
 * Целый возвращается как был, а null значит, что пропало само оглавление и читать нечего.
 */
export function mendOle(b: Uint8Array): Uint8Array | null {
  if (b.length < LEAST) return null;
  const { v, size, maps, fat } = open(b);
  const whole = (n: number) => (n + 2) * size <= b.length;
  if (!maps.length || !maps.every(whole) || !whole(v.getUint32(48, true))) return null;
  const length = (fat.findLastIndex((x) => x !== FREE) + 2) * size;
  // Последний сектор иногда не дописывают и в исправных файлах
  if (length - b.length < size) return b;
  const out = new Uint8Array(length);
  out.set(b);
  return out;
}
