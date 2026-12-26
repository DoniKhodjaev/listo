import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { say } from './words.mjs';

/**
 * Окно программы может читать и писать только то, что выбрал человек: открыл, перетащил,
 * указал в диалоге. Список переживает перезапуск, чтобы работали слежение за папкой и Ctrl+S.
 */
export class Access {
  /** @param {boolean} strict «Акт» и «акт» это разные файлы: так в Linux, но не в Windows и macOS */
  constructor(file, strict = process.platform === 'linux') {
    this.file = file;
    this.strict = strict;
    let old = {};
    try { old = JSON.parse(readFileSync(file, 'utf8')); } catch { /* первый запуск */ }
    const known = (list) => new Map((list ?? []).map(([p, at]) => [this.key(p), at]));
    this.files = known(old.files);
    this.folders = known(old.folders);
  }

  key(p) {
    const at = path.resolve(p);
    // macOS отдаёт «й» то одним знаком, то двумя
    return this.strict ? at : at.normalize('NFC').toLowerCase();
  }

  allow(kind, p) {
    const map = this[kind];
    map.delete(this.key(p));
    map.set(this.key(p), Date.now());
    while (map.size > 2000) map.delete(map.keys().next().value);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 300);
  }

  save() { return writeFile(this.file, JSON.stringify({ files: [...this.files], folders: [...this.folders] })).catch(() => {}); }

  /** Путь, если к нему есть доступ, иначе ошибка */
  check(p) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error(say().badPath);
    if (this.files.has(this.key(p)) || this.folders.has(this.key(path.dirname(path.resolve(p))))) return path.resolve(p);
    throw new Error(say().noFile(path.basename(p)));
  }

  checkFolder(p) {
    if (typeof p === 'string' && path.isAbsolute(p) && this.folders.has(this.key(p))) return path.resolve(p);
    throw new Error(say().noFolder);
  }
}
