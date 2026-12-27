import wasmUrl from '@anylang/bergamot-wasm/wasm?url';
import { Bergamot, type ModelFiles } from '@/core/bergamot';
import { once } from '@/core/once';
import { load } from './load';

/** Поток переводчика. Держит движок и открытые словари, а откуда их взять, решает services/translate.ts. */

export type MtAsk = { t: 'load'; pair: string; gemm: string; files: ModelFiles } | { t: 'go'; pair: string; texts: string[] };
export type MtReply = { id: number; ok: string[] | null } | { id: number; error: string };

const post = (m: MtReply) => (self as unknown as Worker).postMessage(m);
const engine = once(async () => Bergamot.open(await load(wasmUrl)));

self.onmessage = async ({ data: m }: MessageEvent<MtAsk & { id: number }>) => {
  try {
    const b = await engine();
    if (m.t === 'load') b.load(m.pair, m.gemm, m.files);
    post({ id: m.id, ok: m.t === 'go' ? b.translate(m.pair, m.texts) : null });
  } catch (e) {
    post({ id: m.id, error: String((e as Error)?.message ?? e) });
  }
};
