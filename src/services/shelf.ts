/**
 * Полка со скачанными словарями. На сайте это хранилище браузера, а в программе папка на диске: desktop/shelf.mjs.
 * Ею пользуются и окно, и команда в терминале, а словарь служит ключом под тем адресом, с которого его скачали.
 */
export type Kind = 'ocr' | 'mt';
export interface Shelf {
  match(url: string): Promise<Response | undefined>;
  put(url: string, bytes: BodyInit): Promise<void>;
  urls(): Promise<string[]>;
  delete(url: string): Promise<unknown>;
}

const CDN = 'https://cdn.jsdelivr.net/';
/** Страница собранной программы. В режиме разработки её отдаёт Vite, и там всё как на сайте */
const inProgram = () => typeof location !== 'undefined' && location.protocol === 'app:';

const door = (kind: Kind, name = '') => new URL(`./dictionaries/${kind}/${name}`, document.baseURI);
async function ask(kind: Kind, name: string, o?: RequestInit): Promise<Response> {
  const r = await fetch(door(kind, name), o);
  if (!r.ok && r.status !== 404) throw new Error(`${r.status} ${o?.method ?? 'GET'} ${name}`);
  return r;
}
const files = async (kind: Kind) => (await (await ask(kind, '')).json()) as { name: string; size: number }[];

const onDisk = (kind: Kind): Shelf => ({
  async match(url) {
    const r = await ask(kind, url.slice(CDN.length));
    return r.ok ? r : undefined;
  },
  put: async (url, bytes) => void await ask(kind, url.slice(CDN.length), { method: 'PUT', body: bytes }),
  urls: async () => (await files(kind)).map((f) => CDN + f.name),
  delete: (url) => ask(kind, url.slice(CDN.length), { method: 'DELETE' }),
});

async function inBrowser(kind: Kind): Promise<Shelf> {
  const box = await caches.open(`listo-${kind}`);
  return {
    match: (url) => box.match(url),
    // Заголовки сервера не переносим: иначе браузер сам распакует архив, и Tesseract его не узнает
    put: (url, bytes) => box.put(url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } })),
    urls: async () => (await box.keys()).map((r) => r.url),
    delete: (url) => box.delete(url),
  };
}

/** До версии 1.6 программа держала словари там же, где и сайт. Что не поместилось на диск, переедет в другой раз */
async function move(kind: Kind, to: Shelf): Promise<void> {
  if (typeof caches === 'undefined' || !(await caches.has(`listo-${kind}`))) return;
  const from = await inBrowser(kind);
  for (const url of await from.urls()) {
    await to.put(url, await (await from.match(url))!.arrayBuffer());
    await from.delete(url);
  }
  await caches.delete(`listo-${kind}`);
}
const moving = new Map<Kind, Promise<void>>();

/** Ошибка здесь значит, что браузер закрыл хранилище */
export async function openShelf(kind: Kind): Promise<Shelf> {
  if (!inProgram()) return inBrowser(kind);
  const shelf = onDisk(kind);
  if (!moving.has(kind)) moving.set(kind, move(kind, shelf).catch(console.warn).finally(() => moving.delete(kind)));
  await moving.get(kind);
  return shelf;
}

export async function dropShelf(kind: Kind): Promise<void> {
  if (inProgram()) await ask(kind, '', { method: 'DELETE' });
  if (typeof caches !== 'undefined') await caches.delete(`listo-${kind}`);
}

/** Сколько словари занимают на диске сверх того, что считает сам браузер */
export async function shelfSize(): Promise<number> {
  if (!inProgram()) return 0;
  return [...await files('ocr'), ...await files('mt')].reduce((sum, f) => sum + f.size, 0);
}
