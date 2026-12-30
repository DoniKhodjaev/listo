// Работа без интернета. Список файлов вместо FILES подставляет сборщик, см. plugin offline в vite.config.ts.
// Ещё этот файл добавляет заголовки, без которых браузер не даёт LibreOffice общую память:
// на GitHub Pages своих заголовков задать нельзя.
/**
 * [путь, отпечаток, байты, группа]. Группы office и nets, LibreOffice и модели для трудных сканов, качаются только по просьбе.
 * Модель для китайского и японского, группа han, остаётся после первого распознавания этих языков
 */
const FILES = /*FILES*/ [];
const BOX = 'listo-files';
const SHARE = 'listo-share';
const OLD = 'listo-old';
const scope = new URL('./', self.location).href;
const known = new Map(FILES.map(([path, rev, size, group]) => [new URL(path, scope).href, { rev, size, group }]));
const key = (url, rev) => `${url}?rev=${rev}`;

// Из трёх сборок Tesseract браузеру нужна одна
const can = (bytes) => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...bytes]));
const simd = can([1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
const relaxed = can([1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);
const core = `tesseract-core-${relaxed ? 'relaxedsimd-' : simd ? 'simd-' : ''}lstm.wasm.js`;
const asked = (group) => group === 'office' || group === 'nets';
const needed = (url, group) => !group || (group === 'ocr-core' && url.endsWith('/' + core));

const isolate = (r) => {
  if (!r || r.status < 200 || [204, 205, 304].includes(r.status) || r.type === 'opaque') return r;
  const headers = new Headers(r.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers });
};

async function store(box, url) {
  const { rev } = known.get(url);
  if (await box.match(key(url, rev))) return;
  const r = await fetch(url, { cache: 'no-cache' });
  if (r.status !== 200) throw new Error(`${url}: ${r.status}`);
  await box.put(key(url, rev), r);
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(BOX).then((box) => store(box, new URL('app.html', scope).href)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    await self.clients.claim();
    // Прошлую версию держим ещё неделю: она может быть открыта в соседней вкладке
    const box = await caches.open(BOX);
    const notes = await caches.open(OLD);
    const seen = (await (await notes.match(scope + 'old'))?.json()) ?? {};
    const next = {};
    const live = new Set([...known].map(([url, f]) => key(url, f.rev)));
    for (const r of await box.keys()) {
      if (live.has(r.url)) continue;
      const since = seen[r.url] ?? Date.now();
      if (Date.now() - since > 7 * 86400e3) await box.delete(r);
      else next[r.url] = since;
    }
    await notes.put(scope + 'old', new Response(JSON.stringify(next)));
  })());
});

/** Сколько уже лежит и сколько всего нужно. have — имена сохранённого */
function state(have) {
  const s = { done: 0, total: 0, rest: { office: 0, nets: 0 } };
  for (const [url, f] of known) {
    const there = have.has(key(url, f.rev));
    if (asked(f.group)) s.rest[f.group] += there ? 0 : f.size;
    else if (needed(url, f.group)) { s.total += f.size; if (there) s.done += f.size; }
  }
  return s;
}

async function fill(all) {
  const box = await caches.open(BOX);
  // Спрашиваем один раз, дальше считаем сами: ради этого списка Safari читает с диска всё сохранённое целиком
  const have = new Set((await box.keys()).map((r) => r.url));
  let full = false;
  const tell = async (busy) => {
    const s = { offline: true, busy, full, ...state(have) };
    // Об этом спрашивает страница прежней версии, если она ещё открыта
    s.office = !s.rest.office;
    for (const c of await self.clients.matchAll()) c.postMessage(s);
  };
  const list = [...known].filter(([url, f]) => (needed(url, f.group) || (all && asked(f.group))) && !have.has(key(url, f.rev))).map(([url]) => url);
  await tell(true);
  const one = async () => {
    for (let url = list.shift(); url && !full; url = list.shift()) {
      await store(box, url).then(() => have.add(key(url, known.get(url).rev)), (e) => { full ||= e?.name === 'QuotaExceededError'; });
      await tell(true);
    }
  };
  await Promise.all([one(), one(), one()]);
  await tell(false);
}

/** Что качается сейчас и что стоит за ним. Такая же просьба посреди работы ничего не добавляет: её повторяет каждая вкладка */
const going = new Map();
function want(all) {
  if (!going.has(all)) {
    const before = going.get(!all) ?? Promise.resolve();
    going.set(all, before.then(() => fill(all)).catch(() => {}).then(() => { going.delete(all); }));
  }
  return going.get(all);
}

self.addEventListener('message', (e) => {
  if (e.data?.claim) return e.waitUntil(self.clients.claim());
  if (e.data?.fill !== undefined) e.waitUntil(want(e.data.fill !== 'main'));
});

/** Файлы, присланные через «Поделиться» на телефоне */
async function shared(request) {
  const form = await request.formData();
  const box = await caches.open(SHARE);
  let n = 0;
  for (const f of form.getAll('files')) if (f instanceof File) await box.put(`${scope}share/${Date.now()}-${n++}`, new Response(f, { headers: { 'X-Name': encodeURIComponent(f.name) } }));
  return Response.redirect(`${scope}app.html`, 303);
}

/** Связь моргает, и вместо файла приходит ошибка. Прежде чем отдать её странице, просим ещё раз. */
const twice = (request) => fetch(request).catch(async () => {
  await new Promise((ok) => setTimeout(ok, 700));
  return fetch(request);
});

async function answer(e, url) {
  const box = await caches.open(BOX);
  const info = known.get(url);
  if (e.request.mode === 'navigate') {
    // Страницу берём свежую, а без сети — сохранённую
    const net = fetch(e.request);
    net.catch(() => {});
    const fresh = await Promise.race([net.catch(() => null), new Promise((ok) => setTimeout(ok, 5000))]);
    if (fresh) return isolate(fresh);
    return isolate((info && (await box.match(key(url, info.rev)))) ?? (await box.match(url, { ignoreSearch: true })) ?? (await net));
  }
  const hit = info ? await box.match(key(url, info.rev)) : await box.match(url, { ignoreSearch: true });
  if (hit) return isolate(hit);
  const r = await twice(e.request);
  if (info && r.status === 200) e.waitUntil(box.put(key(url, info.rev), r.clone()).catch(() => {}));
  return isolate(r);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  url.search = url.hash = '';
  if (!url.href.startsWith(scope)) return;
  if (e.request.method === 'POST' && url.href === `${scope}share`) return e.respondWith(shared(e.request));
  if (e.request.method !== 'GET' || e.request.headers.has('range')) return;
  // У папки своего имени файла нет: это или английская страница, или русская в ru/
  e.respondWith(answer(e, url.href.endsWith('/') ? `${url.href}index.html` : url.href));
});
