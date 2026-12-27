/** Сделать один раз и помнить готовое. Неудача забывается: связь вернётся, и со второго раза получится. */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | null = null;
  return () => (kept ??= make().catch((e) => {
    kept = null;
    throw e;
  }));
}
