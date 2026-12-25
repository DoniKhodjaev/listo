/** Пускает в работу не больше нескольких сразу, остальные ждут своей очереди */
export class Gate {
  private busy = 0;
  private wait: (() => void)[] = [];

  constructor(private size: () => number) {}

  async pass<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    while (this.busy >= this.size()) await new Promise<void>((ok) => this.wait.push(ok));
    this.busy++;
    try {
      signal?.throwIfAborted();
      return await fn();
    } finally {
      this.busy--;
      this.wait.shift()?.();
    }
  }
}

/** Обойти список, держа в работе не больше n за раз. После первой ошибки новое не начинаем. */
export async function inTurns<T, R>(list: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      try {
        out[i] = await fn(list[i]);
      } catch (e) {
        next = list.length;
        throw e;
      }
    }
  }));
  return out;
}
