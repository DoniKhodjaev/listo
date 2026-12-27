/** Файлы, которые человек назвал в команде терминала. */
import { closeSync, openSync, rmSync, writeFile } from 'node:fs';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { put, safeName } from './disk.mjs';
import { say } from './words.mjs';

const windows = process.platform === 'win32';
/** По порядку номеров: «скан 2» раньше, чем «скан 10» */
const byNumber = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const look = (p) => stat(p).catch(() => null);
/** Папку с пробелом в Windows пишут в кавычках, и последняя косая черта превращает закрывающую кавычку в часть имени */
const clean = (word) => (windows ? word.replace(/"$/, '') : word);

const write = promisify(writeFile);

/** Файлы, которые ещё пишутся. Когда команду прервали, новых больше не заводим: дописать их она уже не успеет */
class Unfinished extends Set {
  #over = false;

  check() {
    if (this.#over) throw new Error(say().noAccess);
  }

  add(p) {
    this.check();
    return super.add(p);
  }

  drop() {
    this.#over = true;
    for (const p of this) try { rmSync(p, { force: true }); } catch { /* не вышло, и ладно */ }
  }
}

/** Завести новый файл. Занятое имя получает номер, даже если его в это же мгновение занял кто-то другой */
async function fresh(folder, name, bytes, unfinished) {
  const { name: stem, ext } = path.parse(safeName(name));
  for (let n = 1; ; n++) {
    const p = path.join(folder, n === 1 ? stem + ext : `${stem} (${n})${ext}`);
    unfinished.check();
    let file;
    try {
      // Завести файл и запомнить, что он не дописан, надо одним движением: команду могут прервать в любое мгновение
      file = openSync(p, 'wx');
      unfinished.add(p);
    } catch (e) {
      if (e.code === 'EEXIST') continue;
      throw e;
    }
    let done = false;
    try {
      await write(file, bytes);
      done = true;
      return p;
    } finally {
      closeSync(file);
      if (!done) rmSync(p, { force: true });
      unfinished.delete(p);
    }
  }
}

/**
 * Странице, которая выполняет команду, видно только то, что назвал человек: она читает эти файлы
 * и пишет рядом с ними или туда, куда велено. Остальной диск для неё закрыт, как и для окна программы.
 */
export class Named {
  /** @param {string[]} words слова команды @param {string} cwd папка, из которой её запустили */
  constructor(words, cwd) {
    this.words = new Set(words.flatMap((w) => (/^--[^=]+=/.test(w) ? [w, w.slice(w.indexOf('=') + 1)] : [w])));
    this.cwd = cwd;
    /** Найденные файлы */
    this.files = new Set();
    /** Что команда уже записала и что ещё пишет */
    this.written = new Set();
    this.unfinished = new Unfinished();
  }

  at(word) {
    if (typeof word !== 'string' || !this.words.has(word)) throw new Error(say().noAccess);
    return path.resolve(this.cwd, clean(word));
  }

  /** Файл, папка или маска → файлы. chosen: назван сам, а не попал под маску */
  async find(word) {
    const p = this.at(word);
    const s = await look(p);
    let list = s?.isFile() ? [p] : [];
    if (s?.isDirectory()) list = await inside(p);
    else if (!s && /[*?]/.test(word)) list = await masked(p);
    list.sort(byNumber);
    for (const f of list) this.files.add(f);
    return list.map((f) => ({ path: f, name: path.basename(f), chosen: !!s?.isFile() }));
  }

  async read(p) {
    if (!this.files.has(p)) throw new Error(say().noAccess);
    return new Uint8Array(await readFile(p));
  }

  /** Место для результата: папка, если она есть, оканчивается косой чертой или в имени нет расширения */
  async target(word) {
    const p = this.at(word);
    const s = await look(p);
    return { folder: s ? s.isDirectory() : /[\\/"]$/.test(word) || !path.extname(p), path: p, exists: !!s };
  }

  /** @param {{ beside?: string, out?: string, name: string, overwrite?: boolean }} o рядом с каким файлом или куда велено */
  async save({ beside, out, name, overwrite }, bytes) {
    if (beside && !this.files.has(beside)) throw new Error(say().noAccess);
    const to = out ? await this.target(out) : null;
    const folder = to ? (to.folder ? to.path : path.dirname(to.path)) : beside ? path.dirname(beside) : this.cwd;
    await mkdir(folder, { recursive: true });
    let p = path.join(folder, safeName(name));
    // Заменить велели старое, а не то, что эта же команда только что сделала из другого файла
    const replace = overwrite && !this.written.has(p);
    if (replace) {
      this.written.add(p);
      await put(p, bytes, this.unfinished);
    } else this.written.add(p = await fresh(folder, name, bytes, this.unfinished));
    return p;
  }

  /** Команду прервали: половины файла после неё оставаться не должно */
  drop() {
    this.unfinished.drop();
  }
}

/** Файлы папки без вложенных и скрытых */
async function inside(folder, fits = () => true) {
  const list = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const out = await Promise.all(list.filter((e) => !e.name.startsWith('.') && fits(e.name)).map(async (e) => {
    const p = path.join(folder, e.name);
    // Ссылка может вести и на файл, и на папку
    return e.isFile() || (e.isSymbolicLink() && (await look(p))?.isFile()) ? p : null;
  }));
  return out.filter(Boolean);
}

/** Раскрыть звёздочку и знак вопроса, в том числе в имени папки */
async function masked(p) {
  const { root } = path.parse(p);
  const parts = p.slice(root.length).split(path.sep);
  const last = parts.pop();
  const rule = (mask) => {
    const r = new RegExp(`^${mask.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, windows ? 'isu' : 'su');
    return (name) => r.test(name);
  };
  let folders = [root];
  for (const part of parts) {
    folders = /[*?]/.test(part) ? (await Promise.all(folders.map(async (f) => {
      const list = await readdir(f, { withFileTypes: true }).catch(() => []);
      return list.filter((e) => e.isDirectory() && !e.name.startsWith('.') && rule(part)(e.name)).map((e) => path.join(f, e.name));
    }))).flat() : folders.map((f) => path.join(f, part));
  }
  return (await Promise.all(folders.map((f) => inside(f, rule(last))))).flat();
}
