/**
 * Страницы прямо со сканера. Сетевые сканеры программа находит и слушается сама, без драйверов (mdns.mjs, escl.mjs),
 * а подключённые проводом отвечают через систему: в Windows через её библиотеку (wia.mjs), в Linux через SANE (sane.mjs).
 */
import { look, scan } from './escl.mjs';
import { browse } from './mdns.mjs';
import { say } from './words.mjs';

/** Вписать в снимок его разрешение: по нему PDF узнаёт размер листа, а сканеры пишут туда что попало */
export function withDpi(b, dpi) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return b;
  const own = b[2] === 0xff && b[3] === 0xe0 && String.fromCharCode(...b.subarray(6, 10)) === 'JFIF';
  const out = own ? b.slice() : new Uint8Array(b.length + 18);
  if (!own) {
    out.set([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1]);
    out.set(b.subarray(2), 20);
  }
  out.set([1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255], 13);
  return out;
}

const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export class Scanners {
  /** local: сканеры с проводом, если система их знает */
  constructor({ net = {}, local } = {}) {
    this.net = net;
    this.local = local;
    this.known = new Map();
    this.work = null;
  }

  list() {
    const all = [...this.known.values()];
    // Сетевой сканер Windows показывает и сама. Напрямую он надёжнее
    const near = all.filter((d) => d.place === 'net').map((d) => plain(d.name)).filter(Boolean);
    return all.filter((d) => d.place === 'net' || !near.some((n) => plain(d.name).startsWith(n))).map(({ id, name, place, note }) => ({ id, name, place, note }));
  }

  /** Найти всех. on получает список каждый раз, как он вырос */
  async find(on = () => {}) {
    const before = [...this.known.values()].filter((d) => d.byHand);
    this.known = new Map(before.map((d) => [d.id, d]));
    const add = (d) => {
      const old = this.known.get(d.id);
      if (old && !(old.secure && !d.secure)) return;
      this.known.set(d.id, d);
      on(this.list());
    };
    await Promise.all([
      this.local?.find().then((list) => list.forEach(({ id, name }) => add({ id: `own:${id}`, own: id, name, place: 'own', note: '' }))),
      browse(['_uscan._tcp', '_uscans._tcp'], {
        ...this.net,
        on: ({ kind, name, address, port, txt }) => {
          const secure = kind === '_uscans._tcp';
          const path = (txt.rs ?? 'eSCL').replace(/^\/+|\/+$/g, '');
          add({ id: `net:${txt.uuid || `${address}:${port}`}`, name: txt.ty || name, place: 'net', note: txt.note ?? '', secure, base: `http${secure ? 's' : ''}://${address}:${port}/${path}` });
        },
      }),
    ]);
    return this.list();
  }

  /** Сканер по адресу, который ввёл человек: роутер мог не пропустить поиск */
  async at(address) {
    const text = address.trim();
    const url = URL.canParse(text) && /^\w+:\/\//.test(text) ? new URL(text) : new URL(`http://${text}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname) throw new Error(say().scan.silent);
    const exact = url.port || url.pathname !== '/' || url.protocol === 'https:';
    const path = url.pathname.replace(/\/+$/, '') || '/eSCL';
    const tries = exact ? [`${url.origin}${path}`] : [`http://${url.hostname}/eSCL`, `http://${url.hostname}:8080/eSCL`, `https://${url.hostname}/eSCL`];
    const answers = await Promise.allSettled(tries.map((base) => look(base)));
    const good = answers.find((a) => a.status === 'fulfilled')?.value;
    if (!good) throw answers[0].reason;
    const d = { id: `net:${url.host}`, name: good.name || url.host, place: 'net', note: url.host, base: good.base, device: good, byHand: true };
    this.known.set(d.id, d);
    return { id: d.id, name: d.name, place: d.place, note: d.note };
  }

  get(id) {
    const d = this.known.get(id);
    if (!d) throw new Error(say().scan.silent);
    return d;
  }

  /** Откуда берёт листы, какого размера и с каким разрешением */
  async look(id) {
    const d = this.get(id);
    if (d.place === 'net') d.device = await look(d.base);
    else d.device = await this.local.look(d.own);
    return { sources: d.device.sources.map(({ id, width, height, dpi }) => ({ id, width, height, dpi })) };
  }

  /** Снять страницы: каждую отдаёт сразу. Вернёт false, если человек передумал */
  async scan(id, o, page) {
    if (this.work) throw new Error(say().scan.busy);
    const d = this.get(id);
    const work = (this.work = new AbortController());
    const want = { source: String(o.source), color: o.color === 'gray' ? 'gray' : 'color', dpi: Math.round(o.dpi) || 300, width: +o.width || 0, height: +o.height || 0 };
    const on = { signal: work.signal, page: (b) => { if (!work.signal.aborted) page(withDpi(b, want.dpi)); } };
    try {
      if (d.place === 'own') await this.local.scan(d.own, want, on);
      else await scan((d.device ??= await look(d.base)), want, on);
      return true;
    } catch (e) {
      if (work.signal.aborted) return false;
      throw e;
    } finally {
      this.work = null;
    }
  }

  /** То же по одной странице: окно программы забирает их само, поэтому ни одна не потеряется и не придёт раньше другой */
  async *pages(id, o) {
    const ready = [];
    let over = false;
    let error;
    let wake = () => {};
    void this.scan(id, o, (b) => { ready.push(b); wake(); }).catch((e) => { error = e; }).then(() => { over = true; wake(); });
    for (;;) {
      while (ready.length) yield ready.shift();
      if (over) break;
      await new Promise((ok) => { wake = ok; });
    }
    if (error) throw error;
  }

  stop() { this.work?.abort(); }
}
