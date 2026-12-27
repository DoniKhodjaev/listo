/**
 * Чем система открывает PDF по двойному щелчку. Listo сам себя главным не назначает: в Windows это может сделать
 * только человек, в её настройках, а в Linux программа меняет выбор, когда он нажмёт кнопку.
 */
import { execFile } from 'node:child_process';

const run = (file, args) => new Promise((ok, no) => execFile(file, args, { windowsHide: true, encoding: 'utf8' }, (e, out) => (e ? no(e) : ok(out))));

const CHOICE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.pdf\\';
/** Имена, под которыми Windows знает Listo: первое пишет установщик, второе появляется после «Открыть с помощью» */
const OURS = /\s(Listo\.Document|Applications\\Listo\.exe)\s*$/im;

/** Имя, под которым Windows знает программу из Microsoft Store. Оно собирается из названия папки пакета: имя_версия_x64__издатель */
export function storeId(exe) {
  const m = /\\([\w.-]+)_[\d.]+_\w*_\w*_([a-z\d]{13})\\/i.exec(exe);
  return m ? `${m[1]}_${m[2]}!Listo` : '';
}

export class Opener {
  /** store: имя программы, если она из Microsoft Store */
  constructor(platform = process.platform, exec = run, store = '') {
    this.platform = platform;
    this.exec = exec;
    this.store = store;
  }

  ask(...args) {
    return this.exec(...args).catch(() => '');
  }

  /** Где в реестре записан Listo. У переносной программы записи нет, и настройки Windows о ней не знают. */
  async listed() {
    for (const [root, key] of [['HKCU', 'registeredAppUser'], ['HKLM', 'registeredAppMachine']]) {
      if (/\sListo\s/.test(await this.ask('reg.exe', ['query', `${root}\\Software\\RegisteredApplications`, '/v', 'Listo']))) return key;
    }
    return null;
  }

  /** Программам из магазина Windows сама придумывает имя вида AppX…, а чьё оно, записано рядом */
  async ours(choice) {
    if (!this.store) return OURS.test(choice);
    const id = /\sProgId\s+REG_SZ\s+(AppX[a-z\d]+)\s*$/im.exec(choice)?.[1];
    return !!id && (await this.ask('reg.exe', ['query', `HKCU\\Software\\Classes\\${id}\\Application`, '/v', 'AppUserModelID'])).split(/\s+/).includes(this.store);
  }

  /** can: кнопка в настройках есть, on: PDF уже открывает Listo */
  async state() {
    if (this.platform === 'win32') {
      if (!this.store && !(await this.listed())) return { can: false, on: false };
      // В новых Windows 11 выбор лежит в другой ветке, и смотреть надо сначала туда
      for (const name of ['UserChoiceLatest\\ProgId', 'UserChoice']) {
        const out = await this.ask('reg.exe', ['query', CHOICE + name, '/v', 'ProgId']);
        if (/\sProgId\s/i.test(out)) return { can: true, on: await this.ours(out) };
      }
      return { can: true, on: false };
    }
    if (this.platform === 'linux') {
      const now = await this.ask('xdg-mime', ['query', 'default', 'application/pdf']);
      const known = await this.ask('sh', ['-c', 'ls /usr/share/applications/listo.desktop']);
      return { can: !!known, on: now.trim() === 'listo.desktop' };
    }
    return { can: false, on: false };
  }

  /** Возвращает адрес страницы настроек, которую осталось открыть, или null, если всё уже сделано */
  async set() {
    if (this.platform === 'linux') {
      await this.exec('xdg-mime', ['default', 'listo.desktop', 'application/pdf']);
      return null;
    }
    if (this.store) return `ms-settings:defaultapps?registeredAUMID=${this.store}`;
    const key = await this.listed();
    return key && `ms-settings:defaultapps?${key}=Listo`;
  }
}
