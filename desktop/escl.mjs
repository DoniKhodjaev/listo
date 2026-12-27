/**
 * Сетевые сканеры без драйверов: протокол eSCL, он же AirScan и AirPrint Scan. Его понимают почти все сетевые МФУ последних лет.
 * Сканер описывает себя, получает задание и отдаёт страницы по одной. Странности моделей собраны в проекте sane-airscan:
 * https://github.com/alexpevzner/sane-airscan
 */
import http from 'node:http';
import https from 'node:https';
import { say } from './words.mjs';

const PWG = 'http://www.pwg.org/schemas/2010/12/sm';
const SCAN = 'http://schemas.hp.com/imaging/escl/2011/05/03';
/** Размеры сканер считает в трёхсотых долях дюйма */
const UNIT = 300;
const mm = (n) => Math.round((n / UNIT) * 254) / 10;
/** Меньше 150 точек текст рассыпается, больше 600 нужны только плёнкам */
const USUAL = [150, 200, 300, 600];

/* ---------- Описание сканера ---------- */

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plain = (s) => s.replace(/&(?:#(x?)([\da-f]+)|(\w+));/gi, (all, hex, n, name) => (n ? String.fromCodePoint(parseInt(n, hex ? 16 : 10)) : ENTITY[name] ?? all)).trim();

/** Дерево XML без пространств имён: приставки у каждой модели свои */
function tree(text) {
  const root = { name: '', kids: [], text: '' };
  const path = [root];
  for (const [, comment, close, name, self, words] of text.matchAll(/(<!--[\s\S]*?-->|<[?!][^>]*>)|<(\/?)(?:[\w.-]+:)?([\w.-]+)[^>]*?(\/?)>|([^<]+)/g)) {
    if (comment) continue;
    if (words) path.at(-1).text += plain(words);
    else if (close) {
      if (path.length > 1 && path.at(-1).name === name) path.pop();
    } else {
      const node = { name, kids: [], text: '' };
      path.at(-1).kids.push(node);
      if (!self) path.push(node);
    }
  }
  return root;
}
const all = (node, name) => node.kids.flatMap((k) => [...(k.name === name ? [k] : []), ...all(k, name)]);
const one = (node, name) => all(node, name)[0];
const value = (node, name) => (node && one(node, name)?.text) || '';

/** Что умеет сканер: откуда берёт листы, какого размера и с каким разрешением */
export function abilities(text) {
  const root = one(tree(text), 'ScannerCapabilities');
  if (!root) throw new Error('not a scanner');
  const side = value(one(root, 'Adf') ?? root, 'XImagePosition') || 'Left';
  const sources = [['glass', 'PlatenInputCaps'], ['tray', 'AdfSimplexInputCaps'], ['both', 'AdfDuplexInputCaps']].flatMap(([id, name]) => {
    const caps = one(root, name);
    if (!caps) return [];
    const exact = all(caps, 'DiscreteResolution').map((r) => [+value(r, 'XResolution'), +value(r, 'YResolution')]).filter(([x, y]) => x > 0 && x === y).map(([x]) => x);
    const range = one(caps, 'ResolutionRange');
    const usual = USUAL.filter((n) => (exact.length ? exact.includes(n) : range && n >= +value(range, 'Min') && n <= +value(range, 'Max')));
    const dpi = usual.length ? usual : [...new Set(exact)].sort((a, b) => a - b).slice(-3);
    const [width, height] = [+value(caps, 'MaxWidth'), +value(caps, 'MaxHeight')];
    if (!dpi.length || !(width > 0 && height > 0)) return [];
    return [{ id, width: mm(width), height: mm(height), dpi, side: id === 'glass' ? 'Left' : side, ext: !!one(caps, 'DocumentFormatExt') }];
  });
  if (!sources.length) throw new Error('nothing to scan with');
  return { name: value(root, 'MakeAndModel'), maker: value(root, 'Manufacturer'), sources };
}

/** Задание. Порядок строк важен: некоторые модели читают его буквально */
export function order(source, o) {
  const [W, H] = [Math.round((source.width / 25.4) * UNIT), Math.round((source.height / 25.4) * UNIT)];
  const [w, h] = [Math.min(W, Math.round((o.width / 25.4) * UNIT) || W), Math.min(H, Math.round((o.height / 25.4) * UNIT) || H)];
  const x = source.side === 'Center' ? Math.round((W - w) / 2) : source.side === 'Right' ? W - w : 0;
  return `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:pwg="${PWG}" xmlns:scan="${SCAN}">
<pwg:Version>2.0</pwg:Version>
<pwg:ScanRegions><pwg:ScanRegion>
<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
<pwg:XOffset>${x}</pwg:XOffset>
<pwg:YOffset>0</pwg:YOffset>
<pwg:Width>${w}</pwg:Width>
<pwg:Height>${h}</pwg:Height>
</pwg:ScanRegion></pwg:ScanRegions>
<pwg:InputSource>${source.id === 'glass' ? 'Platen' : 'Feeder'}</pwg:InputSource>
<scan:ColorMode>${o.color === 'gray' ? 'Grayscale8' : 'RGB24'}</scan:ColorMode>
<pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat>
${source.ext ? '<scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt>\n' : ''}<scan:XResolution>${o.dpi}</scan:XResolution>
<scan:YResolution>${o.dpi}</scan:YResolution>
${source.id === 'glass' ? '' : `<scan:Duplex>${source.id === 'both'}</scan:Duplex>\n`}</scan:ScanSettings>`;
}

/* ---------- Разговор ---------- */

/** Обычный запрос, каждый по новому соединению: маленькие серверы внутри сканеров старые соединения теряют */
function talk(url, { method = 'GET', body, host, signal, ms = 15_000, limit = 2 ** 20 } = {}) {
  return new Promise((ok, no) => {
    const secure = url.protocol === 'https:';
    // Сертификат сканер выписал себе сам, проверить его не у кого
    const req = (secure ? https : http).request(url, { method, signal, agent: false, rejectUnauthorized: false, headers: { ...(host && { Host: host }), ...(body && { 'Content-Type': 'text/xml; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }) } }, (res) => {
      const parts = [];
      let size = 0;
      const done = () => ok({ status: res.statusCode, headers: res.headers, bytes: new Uint8Array(Buffer.concat(parts)) });
      // Ответ на задание весь в заголовках, а тело некоторые так и не досылают
      if (method === 'POST') {
        done();
        return void res.on('error', () => {}).resume();
      }
      res.on('data', (p) => {
        parts.push(p);
        size += p.length;
        if (size > limit) req.destroy(new Error('too long'));
      });
      res.on('end', () => (res.complete ? done() : no(new Error('cut'))));
      res.on('error', no);
    });
    req.setTimeout(ms, () => req.destroy(new Error('silent')));
    req.on('error', no);
    req.end(body);
  });
}

/** Познакомиться со сканером по адресу его службы, например http://192.168.1.7/eSCL */
export async function look(base, { signal, ms = 8000 } = {}) {
  const root = base.replace(/\/+$/, '');
  const url = new URL(`${root}/ScannerCapabilities`);
  let r;
  try {
    r = await talk(url, { signal, ms });
  } catch (e) {
    throw signal?.aborted ? e : new Error(say().scan.silent);
  }
  try {
    if (r.status !== 200) throw new Error(String(r.status));
    return { base: root, server: r.headers.server ?? '', ...abilities(Buffer.from(r.bytes).toString('utf8')) };
  } catch {
    throw new Error(say().scan.notHere(url.host));
  }
}

const TRAY = { ScannerAdfEmpty: 'empty', ScannerAdfJam: 'jam', ScannerAdfDoorOpen: 'open', ScannerAdfMultipickDetected: 'jam' };

/**
 * Снять страницы. page получает каждую сразу, как она пришла: если бумагу зажуёт, снятое останется.
 * @param {{ page: (jpeg: Uint8Array) => void; signal?: AbortSignal; pause?: number }} on
 */
export async function scan(device, o, { page, signal, pause = 1000 }) {
  const source = device.sources.find((s) => s.id === o.source) ?? device.sources[0];
  const tray = source.id !== 'glass';
  const base = new URL(`${device.base}/`);
  const port = base.port || (base.protocol === 'https:' ? 443 : 80);
  const host = /^epson/i.test(`${device.maker || device.name}`) ? `${base.hostname}:${port}` : undefined;
  const local = device.server === 'HP_Compact_Server' || /LaserJet MFP M630|LaserJet FlowMFP M578/.test(device.name) ? 'localhost' : host;
  const rest = (ms) => new Promise((ok, no) => {
    signal?.throwIfAborted();
    const stop = () => { clearTimeout(late); no(signal.reason); };
    const late = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
  const ask = async (url, more) => {
    try {
      return await talk(url, { host, signal, ...more });
    } catch (e) {
      signal?.throwIfAborted();
      return { status: 0, headers: {}, bytes: new Uint8Array(), why: e };
    }
  };
  /** Что со сканером: пустой лоток, застрявший лист, занят или всё хорошо */
  const state = async () => {
    const r = await ask(new URL('ScannerStatus', base));
    if (r.status !== 200) return '';
    const root = tree(Buffer.from(r.bytes).toString('utf8'));
    return (tray && TRAY[value(root, 'AdfState')]) || (/^(Processing|Testing)$/.test(value(root, 'State')) ? 'busy' : '');
  };
  const fail = (what, code) => new Error(what ? say().scan[what] : code ? say().scan.failed(code) : say().scan.silent);

  const body = order(source, o);
  let job;
  for (let n = 0; !job; n++) {
    const r = await ask(new URL('ScanJobs', base), { method: 'POST', body, host: local });
    if (r.status === 201 && r.headers.location) {
      // Имя в этом адресе бывает чужим, даже localhost, поэтому берём из него один путь
      job = new URL(new URL(r.headers.location, base).pathname.replace(/\/*$/, '/'), base);
      break;
    }
    const what = await state();
    if ((what && what !== 'busy') || (what !== 'busy' && r.status !== 503) || n >= 10) throw fail(what || (r.status === 503 ? 'busy' : ''), r.status);
    await rest(pause);
  }

  /** Xerox B205 и B215 вместо «подождите» отвечают «такого нет» и не любят, когда задание снимают */
  const xerox = /\bB2[01]5\b/.test(device.name);
  const close = () => (xerox ? undefined : talk(new URL(job.href.replace(/\/$/, '')), { method: 'DELETE', host, ms: 5000 }).catch(() => {}));
  try {
    let given = 0;
    for (let n = 0, took = 0; ;) {
      if (/^ricoh/i.test(device.name)) await state();
      const from = Date.now();
      const r = await ask(new URL('NextDocument', job), { ms: 180_000, limit: 2 ** 28 });
      if (r.status === 200 && r.bytes.length) {
        given++;
        n = 0;
        page(r.bytes);
        // Со стекла больше одной страницы не бывает
        if (!tray) return;
        took = Date.now() - from;
        // Brother на поспешную просьбу отвечает, что листов больше нет
        if (/^brother/i.test(device.name)) await rest(Math.min(took / 2, 1000));
        continue;
      }
      const what = await state();
      if (what === 'jam' || what === 'open') throw fail(what);
      if (tray && given && !xerox && (r.status === 404 || r.status === 410)) return;
      if ((r.status === 503 || (xerox && (r.status === 404 || r.status === 410))) && n++ < 90) {
        await rest(pause);
        continue;
      }
      if (tray && given && xerox) return;
      throw fail(what === 'empty' && !given ? 'empty' : r.status === 503 ? 'busy' : '', r.status);
    }
  } finally {
    await close();
  }
}
