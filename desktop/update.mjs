/** Обновление одной кнопкой: скачать файл новой версии, сверить его с выпуском и поставить на место прежней. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { say } from './words.mjs';

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Программа, которая переживёт нашу: мы сейчас закроемся */
const away = (exe, args) => new Promise((ok, no) => {
  const p = spawn(exe, args, { detached: true, stdio: 'ignore', cwd: path.dirname(exe) });
  p.once('error', no);
  p.once('spawn', () => { p.unref(); ok(); });
});
// Сценарий ждёт, пока закроется прежняя программа: пока она открыта, новая отдала бы ей свои файлы и вышла
const AFTER = 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; exec "$0"';
const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;

/** Тот ли это файл, что лежит в выпуске */
async function same(file, size, sum) {
  if ((await stat(file).catch(() => null))?.size !== size) return false;
  const hash = createHash('sha256');
  for await (const part of createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(part);
  return hash.digest('hex') === sum;
}

export class Update {
  #stop = null;
  #got = null;

  /**
   * folder: куда качать. appImage: файл самой программы, если это AppImage.
   * silence: сколько молчания терпеть, pause: через сколько после обрыва пробовать снова, с каждым разом вдвое дольше
   */
  constructor({ get, folder, appImage, start = away, silence = 30_000, pause = 1000 }) {
    Object.assign(this, { get, folder, appImage, start, silence, pause });
  }

  /** Скачать. Недокачанное остаётся на диске, и следующая попытка продолжает с того же места. */
  async load({ version, file, size, sum }, on) {
    this.stop();
    const own = (this.#stop = new AbortController());
    await mkdir(this.folder, { recursive: true });
    // AppImage качаем рядом с программой, чтобы потом просто переименовать. Человеку этот файл видеть незачем
    const to = path.join(this.folder, `${this.appImage ? '.' : ''}${version}-${path.basename(new URL(file).pathname)}`);
    if (!(await same(to, size, sum))) {
      const part = `${to}.part`;
      await this.#fetch(file, part, size, own.signal, on);
      if (!(await same(part, size, sum))) {
        await rm(part, { force: true });
        throw new Error(say().badUpdate);
      }
      await rename(part, to);
    }
    this.#got = { to, size, sum };
    on(1);
  }

  async #fetch(url, part, size, signal, on) {
    for (let tries = 0; ; tries++) {
      const quiet = new AbortController();
      const timer = setTimeout(() => quiet.abort(), this.silence);
      let to;
      try {
        let have = (await stat(part).catch(() => null))?.size ?? 0;
        if (have >= size) return;
        const r = await this.get(url, { signal: AbortSignal.any([signal, quiet.signal]), credentials: 'omit', cache: 'no-store', headers: have ? { Range: `bytes=${have}-` } : {} });
        if (!r.ok) throw Object.assign(new Error(say().fileFailed(r.status)), { last: r.status < 500 });
        // Сервер мог не понять, что просят только остаток, и отдать всё сначала
        if (r.status !== 206) have = 0;
        to = await open(part, have ? 'a' : 'w');
        for await (const piece of r.body) {
          timer.refresh();
          await to.write(piece);
          have += piece.length;
          tries = 0;
          on(Math.min(1, have / size));
        }
        if (have >= size) return;
        throw new Error('ERR_CONNECTION_CLOSED');
      } catch (e) {
        if (signal.aborted) throw new Error('stopped');
        if (e.last || e.code === 'ENOSPC') throw e;
        if (tries >= 4) {
          const code = /ERR_\w+/.exec(e.message)?.[0];
          throw new Error(/DISCONNECTED|NOT_RESOLVED/.test(code) ? say().offline : say().fileFailed(code ?? e.message));
        }
        await wait(this.pause * 2 ** tries);
      } finally {
        clearTimeout(timer);
        await to?.close();
      }
    }
  }

  stop() {
    this.#stop?.abort();
  }

  /** Прямо перед запуском: на месте ли файл и не подменили ли его */
  async check() {
    const { to, size, sum } = this.#got ?? {};
    if (!to || !(await same(to, size, sum))) throw new Error(say().badUpdate);
  }

  /** Окно программы уже закрыто. Дальше работает установщик, он же откроет её снова. */
  async run() {
    const { to } = this.#got;
    if (!this.appImage) return this.start(to, ['--update']);
    await chmod(to, 0o755);
    await rename(to, this.appImage);
    return this.start('/bin/sh', ['-c', AFTER, this.appImage, String(process.pid)]);
  }

  /** Убрать то, что уже установлено */
  async clean(version) {
    for (const name of await readdir(this.folder).catch(() => [])) {
      const of = /^\.?(\d+\.\d+\.\d+)-Listo-/.exec(name)?.[1];
      // Установщик ещё закрывается и держит свой файл: уберём в следующий раз
      if (of && !newer(of, version)) await rm(path.join(this.folder, name), { force: true }).catch(() => {});
    }
  }
}
