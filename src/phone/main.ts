import { gcm } from '@noble/ciphers/aes.js';
import camera from '@phosphor-icons/core/regular/camera.svg?raw';
import check from '@phosphor-icons/core/bold/check-bold.svg?raw';
import download from '@phosphor-icons/core/regular/download-simple.svg?raw';
import file from '@phosphor-icons/core/regular/file.svg?raw';
import folder from '@phosphor-icons/core/regular/folder-open.svg?raw';
import '@/ui/tokens.css';
import '@/ui/kit.css';
import './phone.css';
import { apple } from '@/ui/system';
import { words } from './words';

/** Страница на телефоне: снимает документ и отправляет на компьютер, а оттуда забирает файлы. Сервер: desktop/phone.mjs */
const LIMIT = 300 * 2 ** 20;
const [secret = '', lang = ''] = location.hash.slice(1).split('.');
const w = words(lang);
const key = Uint8Array.from(atob(secret.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const utf8 = new TextEncoder();

const night = matchMedia('(prefers-color-scheme: dark)');
const wear = () => { document.documentElement.dataset.theme = night.matches ? 'dark' : 'light'; };
wear();
night.addEventListener('change', wear);
document.documentElement.lang = lang === 'ru' ? 'ru' : 'en';
document.title = w.brand;

/* ---------- Запечатать и распечатать ---------- */

function seal(name: string, bytes: Uint8Array): Uint8Array {
  const title = utf8.encode(name).slice(0, 2000);
  const all = new Uint8Array(2 + title.length + bytes.length);
  all.set([title.length >> 8, title.length & 255]);
  all.set(title, 2);
  all.set(bytes, 2 + title.length);
  const salt = crypto.getRandomValues(new Uint8Array(12));
  const shut = gcm(key, salt, utf8.encode('in')).encrypt(all);
  const out = new Uint8Array(12 + shut.length);
  out.set(salt);
  out.set(shut, 12);
  return out;
}
const unseal = (pack: Uint8Array, way: string) => gcm(key, pack.subarray(0, 12), utf8.encode(way)).decrypt(pack.subarray(12));

function size(n: number): string {
  let i = 0;
  while (n >= 1000 && i < 2) { n /= 1024; i++; }
  return `${n.toLocaleString(w.locale, { maximumFractionDigits: n < 10 && i ? 1 : 0 })} ${w.units[i]}`;
}

/* ---------- Экран ---------- */

const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
const clean = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (svg: string, px = 21) => svg.replace('<svg', `<svg class="icon" width="${px}" height="${px}" fill="currentColor" aria-hidden="true"`);
const pick = (id: string, cls: string, svg: string, text: string, more: string) => `<label class="btn big wide ${cls}">${icon(svg)}${text}<input id="${id}" type="file" ${more} /></label>`;

$('#phone').innerHTML = `
  <header><img src="./favicon.svg" alt="" width="34" height="34" /><b>${w.brand}</b></header>
  <h1>${w.title}</h1>
  <p class="lead">${w.lead}</p>
  <p class="note bad" id="trouble" role="alert" hidden></p>
  <div class="do">
    ${pick('shoot', 'main', camera, w.shoot, 'accept="image/*" capture="environment"')}
    ${pick('choose', '', folder, w.choose, 'multiple')}
  </div>
  <section id="get" hidden><h2>${w.fromHere}</h2><ul></ul></section>
  <section id="put" hidden><h2>${w.sent}</h2><ul aria-live="polite"></ul></section>`;

const trouble = (text = '') => {
  const p = $('#trouble');
  p.textContent = text;
  p.hidden = !text;
};
if (key.length !== 32) {
  trouble(w.noKey);
  $('.do').hidden = true;
}

function row(name: string, note: string, picture = ''): { li: HTMLElement; say: (note: string, state?: string) => void } {
  const li = document.createElement('li');
  li.innerHTML = `<span class="pic">${picture ? `<img src="${picture}" alt="" />` : icon(file)}</span><span class="name"><b>${clean(name)}</b><small>${clean(note)}</small></span><span class="end"></span>`;
  const say = (text: string, state = '') => {
    li.querySelector('small')!.textContent = text;
    li.dataset.state = state;
  };
  return { li, say };
}

/* ---------- На компьютер ---------- */

function post(pack: Uint8Array, on: (share: number) => void): Promise<void> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('POST', './in');
    x.upload.onprogress = (e) => on(e.loaded / e.total);
    x.onload = () => (x.status === 204 ? ok() : no(new Error(x.status === 403 ? x.responseText : w.lost)));
    x.onerror = x.onabort = () => no(new Error(w.lost));
    x.send(new Blob([pack as BlobPart]));
  });
}

let line = Promise.resolve();
let shots = 0;
function send(list: FileList, taken: boolean) {
  for (const f of list) {
    // Камера называет все снимки одинаково
    const name = taken ? w.page(++shots) : f.name;
    const picture = f.type.startsWith('image/') ? URL.createObjectURL(f) : '';
    const { li, say } = row(name, w.wait, picture);
    $('#put').hidden = false;
    $('#put ul').prepend(li);
    if (f.size > LIMIT) {
      say(w.big, 'bad');
      continue;
    }
    const work = async () => {
      li.querySelector('.end')!.innerHTML = '';
      try {
        const pack = seal(name, new Uint8Array(await f.arrayBuffer()));
        await post(pack, (share) => say(`${Math.round(share * 100)} %`));
        say(w.there, 'good');
        li.querySelector('.end')!.innerHTML = icon(check);
        trouble();
      } catch (e) {
        say(w.failed, 'bad');
        trouble((e as Error).message);
        const again = document.createElement('button');
        again.className = 'btn small';
        again.textContent = w.retry;
        again.onclick = () => { line = line.then(work); };
        li.querySelector('.end')!.replaceChildren(again);
      }
    };
    // По одному: телефон не держит в памяти сразу все снимки, а на компьютере они лежат по порядку
    line = line.then(work);
  }
}
for (const id of ['shoot', 'choose']) {
  const input = $<HTMLInputElement>(`#${id}`);
  input.addEventListener('change', () => {
    if (input.files) send(input.files, id === 'shoot');
    input.value = '';
  });
}

/* ---------- С компьютера ---------- */

async function get(path: string, on?: (share: number) => void): Promise<Uint8Array> {
  const r = await fetch(`./${path}`).catch(() => { throw new Error(w.lost); });
  if (!r.ok) throw new Error(w.lost);
  const total = +(r.headers.get('Content-Length') ?? 0);
  const all = new Uint8Array(total);
  let n = 0;
  const from = r.body!.getReader();
  for (;;) {
    const { done, value } = await from.read().catch(() => { throw new Error(w.lost); });
    if (done) break;
    all.set(value, n);
    n += value.length;
    on?.(n / total);
  }
  return all;
}

async function offers() {
  const list = JSON.parse(new TextDecoder().decode(unseal(await get('list'), 'list'))) as { name: string; size: number }[];
  if (!list.length) return;
  $('#get').hidden = false;
  list.forEach((f, i) => {
    const { li, say } = row(f.name, size(f.size));
    const b = document.createElement('button');
    b.className = 'btn small';
    b.innerHTML = `${icon(download, 16)}${w.save}`;
    b.onclick = async () => {
      b.disabled = true;
      try {
        const bytes = unseal(await get(`file/${i}`, (share) => say(`${w.saving} ${Math.round(share * 100)} %`)), `file ${i}`);
        const a = document.createElement('a');
        // PDF с его настоящим видом Safari откроет прямо в этой вкладке, а не скачает
        a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: /\.pdf$/i.test(f.name) && !apple ? 'application/pdf' : 'application/octet-stream' }));
        a.download = f.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
        say(`${w.saved}, ${size(f.size)}`, 'good');
        trouble();
      } catch (e) {
        say(size(f.size));
        trouble((e as Error).message);
      }
      b.disabled = false;
    };
    li.querySelector('.end')!.append(b);
    $('#get ul').append(li);
  });
}
if (key.length === 32) void offers().catch((e: Error) => trouble(e.message));
