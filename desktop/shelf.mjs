/**
 * Скачанные словари распознавания и перевода. Лежат обычными файлами: у окна и у команды в терминале разные
 * хранилища Chromium, а словари общие. Страница ходит за ними по адресу app://ottisk/dictionaries/…, см. src/services/shelf.ts
 */
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { put } from './disk.mjs';

/** Через час временный файл уже никто не допишет: команду прервали */
const HOUR = 3_600_000;
const answer = (status, body = null, type = 'application/octet-stream') => new Response(body, { status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } });

export class Shelf {
  constructor(folder) {
    this.folder = folder;
  }

  async answer(request) {
    let parts;
    try {
      parts = decodeURIComponent(new URL(request.url).pathname).split('/').slice(2);
    } catch {
      return answer(400);
    }
    const [kind, ...words] = parts;
    // Папок внутри не заводим: черта из адреса становится плюсом, и стирать потом проще
    const name = words.join('+');
    if (!['ocr', 'mt'].includes(kind) || words.some((w) => !/^[\w@.-]*$/.test(w) || /^\.+$/.test(w))) return answer(400);
    const folder = path.join(this.folder, kind);
    const file = path.join(folder, name);
    try {
      switch (request.method) {
        case 'GET':
          return name ? answer(200, await readFile(file)) : answer(200, JSON.stringify(await list(folder)), 'application/json');
        case 'PUT':
          if (!name) return answer(400);
          await mkdir(folder, { recursive: true });
          await put(file, Buffer.from(await request.arrayBuffer()));
          return answer(204);
        case 'DELETE':
          await rm(name ? file : folder, { recursive: true, force: true, maxRetries: 3 });
          return answer(204);
        default:
          return answer(405);
      }
    } catch (e) {
      return answer(e.code === 'ENOENT' ? 404 : e.code === 'ENOSPC' ? 507 : 500);
    }
  }
}

/** Что есть в папке: имена, какими они были в адресе, и размеры */
async function list(folder) {
  const out = [];
  for (const name of await readdir(folder).catch(() => [])) {
    const file = path.join(folder, name);
    const about = await stat(file).catch(() => null);
    if (!about) continue;
    if (!name.endsWith('.tmp')) out.push({ name: name.replaceAll('+', '/'), size: about.size });
    else if (Date.now() - about.mtimeMs > HOUR) await rm(file, { force: true }).catch(() => {});
  }
  return out;
}
