import wasmUrl from '@anylang/bergamot-wasm/wasm?url';
import { Bergamot, type ModelFiles } from '@/core/bergamot';

/** Поток переводчика. Держит движок и открытые словари, а откуда их взять, решает services/translate.ts. */

export type MtAsk = { t: 'load'; pair: string; gemm: string; files: ModelFiles } | { t: 'go'; pair: string; texts: string[] };
export type MtReply = { id: number; ok: string[] | null } | { id: number; error: string };

const post = (m: MtReply) => (self as unknown as Worker).postMessage(m);
let engine: Promise<Bergamot> | undefined;

self.onmessage = async ({ data: m }: MessageEvent<MtAsk & { id: number }>) => {
  try {
    engine ??= fetch(wasmUrl).then(async (r) => {
      if (!r.ok) throw new Error(`${r.status} ${wasmUrl}`);
      return Bergamot.open(await r.arrayBuffer());
    });
    const b = await engine;
    if (m.t === 'load') b.load(m.pair, m.gemm, m.files);
    post({ id: m.id, ok: m.t === 'go' ? b.translate(m.pair, m.texts) : null });
  } catch (e) {
    post({ id: m.id, error: String((e as Error)?.message ?? e) });
  }
};
