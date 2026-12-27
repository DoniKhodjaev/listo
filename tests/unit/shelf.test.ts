import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropShelf, openShelf, shelfSize } from '@/services/shelf';
// @ts-expect-error модуль главного процесса без типов
import { Shelf } from '../../desktop/shelf.mjs';

const GERMAN = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz';
const MODEL = 'https://cdn.jsdelivr.net/gh/DoniKhodjaev/listo@0123456789abcdef0123456789abcdef01234567/model.1.bin.gz';
const bytes = (s: string) => new TextEncoder().encode(s);

/** Хранилище браузера, каким его видит страница */
function browser(...boxes: [string, [string, string][]][]) {
  const all = new Map<string, Map<string, Uint8Array>>(boxes.map(([name, list]) => [name, new Map(list.map(([url, text]) => [url, bytes(text)]))]));
  vi.stubGlobal('caches', {
    has: async (name: string) => all.has(name),
    delete: async (name: string) => all.delete(name),
    async open(name: string) {
      const box = all.get(name) ?? new Map<string, Uint8Array>();
      all.set(name, box);
      const key = (r: string | { url: string }) => (typeof r === 'string' ? r : r.url);
      return {
        keys: async () => [...box.keys()].map((url) => ({ url })),
        match: async (r: string | { url: string }) => (box.has(key(r)) ? new Response(box.get(key(r)) as BodyInit) : undefined),
        put: async (r: string, v: Response) => void box.set(r, new Uint8Array(await v.arrayBuffer())),
        delete: async (r: string | { url: string }) => box.delete(key(r)),
      };
    },
  });
  return all;
}

let dir = '';
/** Страница внутри программы: её запросы к app:// отвечает desktop/shelf.mjs */
function program() {
  const disk = new Shelf(path.join(dir, 'dictionaries'));
  vi.stubGlobal('location', { protocol: 'app:' });
  vi.stubGlobal('document', { baseURI: 'app://ottisk/app.html' });
  vi.stubGlobal('fetch', (url: string | URL, o?: RequestInit) => disk.answer(new Request(url, o)));
  return disk;
}

beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'listo полка ')); });
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('полка со словарями', () => {
  it('в программе словарь лежит файлом, и его видит другой процесс', async () => {
    program();
    const shelf = await openShelf('ocr');
    expect(await shelf.match(GERMAN)).toBeUndefined();
    await shelf.put(GERMAN, bytes('немецкий'));
    program();
    const other = await openShelf('ocr');
    expect(await (await other.match(GERMAN))!.text()).toBe('немецкий');
    expect(await other.urls()).toEqual([GERMAN]);
    expect(readdirSync(path.join(dir, 'dictionaries', 'ocr'))).toEqual(['npm+@tesseract.js-data+deu+4.0.0_best_int+deu.traineddata.gz']);
  });

  it('распознавание и перевод лежат отдельно, и стирают их отдельно', async () => {
    program();
    await (await openShelf('ocr')).put(GERMAN, bytes('1234'));
    const mt = await openShelf('mt');
    await mt.put(MODEL, bytes('123456'));
    expect(await shelfSize()).toBe(10);
    await mt.delete(MODEL);
    expect(await mt.urls()).toEqual([]);
    await dropShelf('ocr');
    expect(await (await openShelf('ocr')).urls()).toEqual([]);
    expect(await shelfSize()).toBe(0);
  });

  it('из хранилища браузера словари переезжают на диск, и там их больше нет', async () => {
    const boxes = browser(['listo-ocr', [[GERMAN, 'немецкий']]], ['listo-mt', [[MODEL, 'модель']]]);
    program();
    const shelf = await openShelf('ocr');
    expect(await (await shelf.match(GERMAN))!.text()).toBe('немецкий');
    expect([...boxes.keys()]).toEqual(['listo-mt']);
  });

  it('на сайте остаётся хранилище браузера', async () => {
    const boxes = browser();
    vi.stubGlobal('location', { protocol: 'https:' });
    const shelf = await openShelf('mt');
    await shelf.put(MODEL, bytes('модель'));
    expect(await (await shelf.match(MODEL))!.text()).toBe('модель');
    expect(await shelf.urls()).toEqual([MODEL]);
    // Его размер браузер считает сам
    expect(await shelfSize()).toBe(0);
    await dropShelf('mt');
    expect(boxes.size).toBe(0);
  });

  it('недописанное прерванной командой никто не принимает за словарь, а старое убирается', async () => {
    program();
    const shelf = await openShelf('mt');
    await shelf.put(MODEL, bytes('модель'));
    const folder = path.join(dir, 'dictionaries', 'mt');
    for (const [name, hours] of [['a.bin.12-1.tmp', 0], ['b.bin.13-1.tmp', 5]] as const) {
      writeFileSync(path.join(folder, name), 'половина');
      const at = new Date(Date.now() - hours * 3_600_000);
      utimesSync(path.join(folder, name), at, at);
    }
    expect(await shelf.urls()).toEqual([MODEL]);
    expect(readdirSync(folder).filter((n) => n.endsWith('.tmp'))).toEqual(['a.bin.12-1.tmp']);
  });

  it('за пределы своей папки страница не выйдет', async () => {
    const disk = program();
    writeFileSync(path.join(dir, 'access.json'), '{}');
    for (const bad of ['ocr/..%2f..%2faccess.json', 'ocr/%2e%2e', 'ocr/..%5c..%5caccess.json', 'ocr/a:b', 'other/x', 'ocr/%00', 'ocr/%E0%A4', '']) {
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const r = await disk.answer(new Request(`app://ottisk/dictionaries/${bad}`, { method, body: method === 'PUT' ? 'x' : undefined }));
        expect(r.status, `${method} ${bad}`).toBeGreaterThanOrEqual(400);
      }
    }
    expect(readFileSync(path.join(dir, 'access.json'), 'utf8')).toBe('{}');
    expect(readdirSync(dir)).toEqual(['access.json']);
    expect((await disk.answer(new Request('app://ottisk/dictionaries/ocr/x', { method: 'POST', body: 'x' }))).status).toBe(405);
  });
});
