/** Сканеры, которые знает Linux. С ними говорит программа scanimage из набора SANE: она есть почти в каждой системе. */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { say } from './words.mjs';

const USUAL = [150, 200, 300, 600];
/** Коды, с которыми scanimage выходит, это состояния SANE */
const WHY = { 3: 'busy', 6: 'jam', 7: 'empty', 8: 'open', 9: 'silent' };

/** Список устройств. Камеры не нужны, а сетевые сканеры eSCL программа находит сама */
export const devices = (text) => text.split('\n').map((l) => l.split('\t')).filter(([id, name]) => id && name && !/^(v4l|escl|airscan:e)/.test(id)).map(([id, name]) => ({ id, name: name.trim() }));

/** Что умеет устройство. Названия режимов и лотков каждый драйвер придумывает сам */
export function skills(text) {
  const option = (name) => new RegExp(`^\\s+--?${name}[ =](.*?)\\s*\\[[^\\]]*\\]\\s*$`, 'm').exec(text)?.[1] ?? '';
  const choice = (name) => option(name).split('|').filter(Boolean);
  const range = /^([\d.]+)\.\.([\d.]+)dpi/.exec(option('resolution'));
  const exact = choice('resolution').map((x) => parseInt(x, 10)).filter(Boolean);
  const usual = USUAL.filter((n) => (range ? n >= +range[1] && n <= +range[2] : exact.includes(n)));
  const far = (name, other) => +(/\.\.([\d.]+)mm/.exec(option(name))?.[1] ?? other);
  const size = { width: far('x', 210), height: far('y', 297), dpi: usual.length ? usual : exact.length && !range ? exact.sort((a, b) => a - b).slice(-3) : [300] };
  const places = choice('source');
  const pick = (test) => places.find(test);
  const both = pick((s) => /duplex|both/i.test(s));
  const tray = pick((s) => /adf|feed|automatic/i.test(s) && !/duplex|both|back/i.test(s));
  const glass = pick((s) => /flat|platen|table|glass|normal/i.test(s));
  const sources = [glass || !places.length ? { id: 'glass', as: glass ?? '', ...size } : null, tray && { id: 'tray', as: tray, ...size }, both && { id: 'both', as: both, ...size }].filter(Boolean);
  const modes = choice('mode');
  const mode = (...tests) => tests.map((t) => modes.find((m) => t.test(m))).find(Boolean) ?? '';
  return { sources: sources.length ? sources : [{ id: 'glass', as: '', ...size }], color: mode(/colou?r$/i, /colou?r/i), gray: mode(/^(true )?gr[ae]y(scale)?$/i, /gr[ae]y/i) };
}

export class Sane {
  /** jpeg сжимает снимок: scanimage отдаёт PNG в десятки мегабайт */
  constructor({ env = process.env, jpeg = (b) => b } = {}) {
    // Внутри AppImage лежат свои библиотеки, системной программе они чужие
    const { LD_LIBRARY_PATH: _own, ...rest } = env;
    this.env = rest;
    this.jpeg = jpeg;
    this.known = new Map();
  }

  /** Запустить scanimage. Каждую её строку сразу слышит hear, в конце вернётся весь ответ */
  async run(args, { hear, signal, ms } = {}) {
    signal?.throwIfAborted();
    const child = spawn('scanimage', args, { env: this.env, stdio: ['ignore', 'pipe', 'ignore'] });
    const over = new Promise((ok, no) => child.once('error', no).once('close', ok));
    over.catch(() => {});
    // По этому сигналу scanimage успевает отпустить сканер
    const stop = () => child.kill('SIGINT');
    const late = ms && setTimeout(stop, ms);
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const lines = [];
      for await (const line of createInterface({ input: child.stdout })) {
        lines.push(line);
        await hear?.(line);
      }
      const code = await over;
      signal?.throwIfAborted();
      if (code !== 0) throw new Error(WHY[code] ? say().scan[WHY[code]] : say().scan.failed(code ?? 'stop'));
      return lines.join('\n');
    } finally {
      clearTimeout(late);
      signal?.removeEventListener('abort', stop);
      if (child.exitCode === null) stop();
    }
  }

  async find() {
    return devices(await this.run(['-f', '%d\t%v %m%n'], { ms: 30_000 }).catch(() => ''));
  }

  async look(id) {
    const d = skills(await this.run(['-d', id, '-A'], { ms: 30_000 }));
    this.known.set(id, d);
    return d;
  }

  async scan(id, o, { page, signal }) {
    const d = this.known.get(id) ?? await this.look(id);
    const source = d.sources.find((s) => s.id === o.source) ?? d.sources[0];
    const mode = o.color === 'gray' ? d.gray : d.color;
    const [w, h] = [Math.min(o.width || source.width, source.width), Math.min(o.height || source.height, source.height)];
    const folder = await mkdtemp(path.join(os.tmpdir(), 'listo-scan-'));
    try {
      await this.run([
        '-d', id, ...(source.as ? ['--source', source.as] : []), ...(mode ? ['--mode', mode] : []), '--resolution', String(o.dpi),
        '-l', '0', '-t', '0', '-x', String(w), '-y', String(h),
        '--format=png', `--batch=${path.join(folder, '%d.png')}`, '--batch-print', ...(source.id === 'glass' ? ['--batch-count=1'] : []),
      ], {
        signal,
        hear: async (line) => {
          const file = path.join(folder, path.basename(line.trim()));
          if (!file.endsWith('.png')) return;
          const bytes = await readFile(file);
          void rm(file, { force: true }).catch(() => {});
          if (!signal?.aborted) page(new Uint8Array(this.jpeg(bytes)));
        },
      });
    } finally {
      void rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
  }
}
