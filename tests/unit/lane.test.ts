import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PdfFile } from '@/core/env';
import type { FromWorker, ToWorker } from '@/worker/ops';

type Call = Extract<ToWorker, { t: 'call' }>;

/** Движок понарошку: помнит, о чём его просили, и отвечает, когда скажут */
class Engine {
  static all: Engine[] = [];
  asked: Call[] = [];
  onmessage: (e: { data: FromWorker }) => void = () => {};
  constructor() { Engine.all.push(this); }
  postMessage(m: ToWorker) { if (m.t === 'call') this.asked.push(m); }
  terminate() {}
  /** Ответ на последнюю просьбу */
  done(result: unknown) { this.onmessage({ data: { t: 'done', id: this.asked.at(-1)!.id, result, held: 0 } }); }
  get names() { return this.asked.map((m) => m.fn); }
}

let View: typeof import('@/worker/views').View;
beforeEach(async () => {
  Engine.all = [];
  vi.stubGlobal('Worker', Engine);
  vi.stubGlobal('location', { href: 'http://localhost/' });
  vi.stubGlobal('document', { baseURI: 'http://localhost/' });
  vi.resetModules();
  ({ View } = await import('@/worker/views'));
});

const file = { name: 'Договор.pdf', bytes: new Uint8Array(4) } as PdfFile;
async function open() {
  const asked = View.open(file);
  const engine = Engine.all.at(-1)!;
  engine.done({ pages: [{ width: 595, height: 842 }], hasForm: false });
  return { view: await asked, engine };
}

describe('закрытый документ', () => {
  it('не спрашивают о том, что ещё ждало своей очереди', async () => {
    const { view, engine } = await open();
    const now = view.lines(0);
    const later = [view.lines(1), view.render(0, 1, {}, -1)];
    view.close();
    engine.done([]);
    expect(await now).toEqual([]);
    engine.done(undefined);
    expect(engine.names).toEqual(['viewOpen', 'viewText', 'viewClose']);
    for (const p of later) await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('не спрашивают и потом', async () => {
    const { view, engine } = await open();
    view.close();
    engine.done(undefined);
    const late = view.blocks(0);
    expect(engine.names).toEqual(['viewOpen', 'viewClose']);
    await expect(late).rejects.toMatchObject({ name: 'AbortError' });
  });
});
