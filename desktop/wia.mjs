/** Сканеры, у которых есть драйвер Windows. Говорит с ними помощник desktop/win/Scan.cs, а здесь его слушают. */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { say } from './words.mjs';

export class Wia {
  constructor(exe, env = process.env) {
    this.exe = exe;
    this.env = env;
  }

  /** Запустить помощника и отдавать его строки по одной. Драйвер выключенного сканера может думать вечно, поэтому ms */
  async run(args, hear, { signal, ms } = {}) {
    signal?.throwIfAborted();
    const child = spawn(this.exe, args, { env: this.env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const over = new Promise((ok, no) => child.once('error', no).once('close', ok));
    over.catch(() => {});
    const stop = () => child.kill();
    const late = ms && setTimeout(stop, ms);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      let error = '';
      for await (const line of createInterface({ input: child.stdout })) {
        signal?.throwIfAborted();
        const [what, ...rest] = line.split('\t');
        if (what === 'error') [error] = rest;
        else await hear(what, rest);
      }
      const code = await over;
      signal?.throwIfAborted();
      if (error || code !== 0) throw new Error(!error ? say().scan.silent : say().scan[error] ?? say().scan.failed(error));
    } finally {
      clearTimeout(late);
      signal?.removeEventListener('abort', stop);
      stop();
    }
  }

  async find() {
    const list = [];
    await this.run(['list'], (_what, [id, name]) => { list.push({ id, name }); }, { ms: 20_000 }).catch(() => {});
    return list;
  }

  async look(id) {
    const sources = [];
    await this.run(['can', id], (_what, [from, width, height, dpi]) => { sources.push({ id: from, width: +width, height: +height, dpi: dpi.split(',').map(Number) }); }, { ms: 30_000 });
    return { sources };
  }

  async scan(id, o, { page, signal }) {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'listo-scan-'));
    try {
      await this.run(['scan', id, o.source, o.color, o.dpi, o.width, o.height, folder].map(String), async (_what, [file]) => {
        const bytes = await readFile(file);
        void rm(file, { force: true }).catch(() => {});
        if (!signal?.aborted) page(new Uint8Array(bytes));
      }, { signal });
    } finally {
      // Закрытый на полпути помощник отпускает файлы не сразу
      void rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
    }
  }
}
