/** Сколько байтов файлов внутри значения: аргументов или результата */
export function weight(v: unknown, depth = 3): number {
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (!v || typeof v !== 'object' || !depth) return 0;
  return Object.values(v).reduce<number>((s, x) => s + weight(x, depth - 1), 0);
}
