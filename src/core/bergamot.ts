import create from '@anylang/bergamot-wasm';

/**
 * Движок перевода из Firefox. Здесь только он сам, без сети и потоков:
 * откуда взять словари и как разделить работу, решает services/translate.ts.
 */

type Engine = Awaited<ReturnType<typeof create>>;
type Model = InstanceType<Engine['TranslationModel']>;

export type ModelFiles = Record<string, Uint8Array>;

export class Bergamot {
  private models = new Map<string, Model>();
  private service: InstanceType<Engine['BlockingService']>;

  private constructor(private b: Engine) {
    this.service = new b.BlockingService({ cacheSize: 0 });
  }

  static async open(wasmBinary: ArrayBuffer | Uint8Array): Promise<Bergamot> {
    return new Bergamot(await create({ wasmBinary, print() {}, printErr() {} }));
  }

  load(pair: string, gemm: string, files: ModelFiles): void {
    const { b } = this;
    const put = (bytes: Uint8Array, align: number) => {
      const m = new b.AlignedMemory(bytes.length, align);
      m.getByteArrayView().set(bytes);
      return m;
    };
    const vocabs = new b.AlignedMemoryList();
    for (const k of ['vocab', 'srcvocab', 'trgvocab']) if (files[k]) vocabs.push_back(put(files[k], 64));
    // Настройки те же, с которыми словари работают в самом Firefox
    const config = [
      'beam-size: 1', 'normalize: 1.0', 'word-penalty: 0', 'cpu-threads: 0', `gemm-precision: ${gemm}`, 'skip-cost: true', 'alignment: soft',
      'quiet: true', 'quiet-translation: true', 'max-length-break: 128', 'mini-batch-words: 1024', 'workspace: 128', 'max-length-factor: 2.0', '',
    ].join('\n');
    this.models.set(pair, new b.TranslationModel(config, put(files.model, 256), put(files.lex, 64), vocabs, null));
  }

  /** Перевести куски разметки. Теги переводчик расставит вокруг тех же слов. */
  translate(pair: string, texts: string[]): string[] {
    const { b } = this;
    const list = new b.VectorString();
    const options = new b.VectorResponseOptions();
    for (const s of texts) {
      list.push_back(s);
      options.push_back({ alignment: true, html: true, qualityScores: false });
    }
    const r = this.service.translate(this.models.get(pair)!, list, options);
    const out = texts.map((_, i) => r.get(i).getTranslatedText());
    r.delete();
    options.delete();
    list.delete();
    return out;
  }
}
