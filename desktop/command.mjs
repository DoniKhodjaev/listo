/**
 * Команда listo в терминале. В Windows папку с ней прописывает в PATH помощник bin\listo.exe, но только когда человек
 * включит это в настройках. В macOS нужна ссылка, и создаёт её он сам: программе для этого понадобился бы его пароль.
 * В Linux команду ставит пакет, а Microsoft Store даёт её вместе с программой.
 */
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';

const run = (file, args) => new Promise((ok, no) => execFile(file, args, { windowsHide: true }, (e) => (e ? no(e) : ok())));
const LINK = { darwin: '/usr/local/bin/listo', linux: '/usr/bin/listo' };
const quoted = (s) => `'${s.replaceAll("'", "'\\''")}'`;

export class Command {
  /**
   * @param {{ platform?: string, exe: string, store?: boolean, image?: string }} o
   * exe: сама программа, store: она из Microsoft Store, image: файл AppImage, из которого она запущена
   */
  constructor({ platform = process.platform, exe, store = false, image = '', exec = run, real = realpath }) {
    Object.assign(this, { platform, store, image, exec, real });
    this.exe = exe;
    this.folder = path.win32.join(path.win32.dirname(exe), 'bin');
    this.helper = path.win32.join(this.folder, 'listo.exe');
    this.script = path.posix.join(path.posix.dirname(exe), platform === 'darwin' ? '../Resources/bin/listo' : 'resources/bin/listo');
  }

  /** can: её можно включить отсюда, on: она уже работает, how: строка, которую осталось выполнить в терминале самому */
  async state() {
    if (this.store) return { can: false, on: true };
    if (this.platform === 'win32') return { can: true, on: await this.exec(this.helper, ['--path', 'state']).then(() => true, () => false) };
    // Программу открыли прямо из образа или macOS запустила её временную копию: там её скоро не будет
    if (/^\/Volumes\/|\/AppTranslocation\//.test(this.exe)) return null;
    const [now, own] = await Promise.all([LINK[this.platform], this.script].map((p) => this.real(p).catch(() => '')));
    if (own && now === own) return { can: false, on: true };
    if (this.platform === 'darwin') return { can: false, on: false, how: `sudo mkdir -p ${path.posix.dirname(LINK.darwin)} && sudo ln -sf ${quoted(this.script)} ${LINK.darwin}` };
    return { can: false, on: false, how: this.image ? `${quoted(this.image)} -- help` : `${quoted(this.script)} help` };
  }

  /** Возвращает папку, которую записали в PATH: её надо помнить для follow */
  async set(on) {
    await this.exec(this.helper, ['--path', on ? 'add' : 'remove']);
    return on ? this.folder : undefined;
  }

  /** Программу перенесли или поставили в другое место: папка в PATH переезжает за ней. kept: что записали в прошлый раз */
  async follow(kept) {
    if (!kept || kept === this.folder || this.store || this.platform !== 'win32') return kept;
    await this.exec(this.helper, ['--path', 'add', kept]);
    return this.folder;
  }
}
