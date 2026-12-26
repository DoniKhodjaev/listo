/**
 * Обмен файлами с телефоном по домашней сети, без чужих серверов. Телефон открывает страницу по QR-коду.
 *
 * Ключ стоит в адресе после решётки: браузер телефона не отправляет эту часть по сети. Содержимое в обе стороны
 * шифруется им (AES-256-GCM), поэтому соседи по Wi-Fi увидят, что обмен был, но не увидят самих файлов.
 * Сервер живёт, только пока открыто окно с кодом, слушает один адрес и отвечает одному телефону.
 */
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { lang, say } from './words.mjs';

/** Больше за один раз телефон в памяти не удержит */
const LIMIT = 300 * 2 ** 20;
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
/** Сети виртуальных машин и VPN: телефона в них обычно нет */
const VIRTUAL = /virtual|virbr|vmware|vmnet|vbox|hyper-v|vethernet|\bveth|wsl|docker|\bbr-|\bbridge\d|tailscale|zerotier|hamachi|radmin|\bu?t(ap|un)\d*\b|vpn|wireguard|\bwg\d|nord|bluetooth/i;

/** Адреса этого компьютера: сначала те, где скорее всего окажется телефон */
export function networks(list = os.networkInterfaces()) {
  const out = [];
  for (const [name, all] of Object.entries(list)) {
    for (const a of all ?? []) {
      if (a.internal || a.family !== 'IPv4' || a.address.startsWith('169.254.')) continue;
      const home = /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(a.address);
      out.push({ name, address: a.address, score: (VIRTUAL.test(name) ? 0 : 4) + (home ? 2 : 0) + (/wi-?fi|\bwl|wireless|беспровод/i.test(name) ? 1 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score).map(({ name, address }) => ({ name, address }));
}

/** Запечатанный пакет: 12 байт соли, содержимое, 16 байт печати */
export function seal(key, bytes, way) {
  const salt = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, salt);
  c.setAAD(Buffer.from(way));
  return Buffer.concat([salt, c.update(bytes), c.final(), c.getAuthTag()]);
}

export function unseal(key, pack, way) {
  const d = createDecipheriv('aes-256-gcm', key, pack.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(Buffer.from(way));
  d.setAuthTag(pack.subarray(-16));
  return Buffer.concat([d.update(pack.subarray(12, -16)), d.final()]);
}

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class Phone {
  /** tell получает события: seen, load, file, sent */
  constructor(dist, tell) {
    this.dist = dist;
    this.tell = tell;
  }

  async open({ address, files = [], list = networks() } = {}) {
    this.close();
    const at = list.find((n) => n.address === address) ?? list[0];
    if (!at) throw new Error(say().noNetwork);
    if (files.reduce((s, f) => s + f.bytes.length, 0) > LIMIT) throw new Error(say().tooMuch);
    this.files = files.map((f) => ({ name: String(f.name), bytes: Buffer.from(f.bytes) }));
    this.key = randomBytes(32);
    this.token = randomBytes(16).toString('base64url');
    this.peer = null;
    this.salts = new Set();
    const server = createServer((req, res) => void this.answer(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
    await new Promise((ok, no) => server.once('error', no).listen(0, at.address, ok));
    this.server = server;
    this.host = `${at.address}:${server.address().port}`;
    return { url: `http://${this.host}/${this.token}/#${this.key.toString('base64url')}.${lang()}`, address: at.address, networks: list };
  }

  close() {
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.files = [];
  }

  async answer(req, res) {
    const reply = (code, body = '', type = 'text/plain; charset=utf-8', extra = {}) => {
      res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra });
      res.end(body);
    };
    const [, token = '', ...rest] = req.url.split('?')[0].split('/');
    const what = rest.join('/');
    if (req.headers.host !== this.host || !same(token, this.token)) return reply(404);
    // Кто первым открыл код, с тем и работаем: подсмотревший адрес сосед ничего не получит
    const from = req.socket.remoteAddress;
    if (this.peer && this.peer !== from) return reply(403, say().otherPhone);
    if (!this.peer) {
      this.peer = from;
      this.tell({ kind: 'seen' });
    }
    if (req.method === 'POST' && what === 'in') return this.receive(req, reply);
    if (req.method !== 'GET') return reply(405);
    if (what === '') {
      const page = await readFile(path.join(this.dist, 'phone.html'));
      return reply(200, page, 'text/html; charset=utf-8', {
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
    }
    if (what === 'list') return reply(200, seal(this.key, Buffer.from(JSON.stringify(this.files.map((f) => ({ name: f.name, size: f.bytes.length })))), 'list'), 'application/octet-stream');
    const n = /^file\/(\d{1,4})$/.exec(what)?.[1];
    if (n !== undefined && this.files[n]) {
      reply(200, seal(this.key, this.files[n].bytes, `file ${n}`), 'application/octet-stream');
      return void res.once('finish', () => this.tell({ kind: 'sent', name: this.files[n]?.name ?? '' }));
    }
    // Свои скрипты, шрифты и значок страницы. Имя без косых черт: выше папки не подняться
    const own = /^(?:(?:assets|fonts\/ui)\/[\w.-]+|favicon\.svg)$/.test(what);
    const type = own && TYPES[path.extname(what)];
    if (!type) return reply(404);
    const bytes = await readFile(path.join(this.dist, what)).catch(() => null);
    return bytes ? reply(200, bytes, type) : reply(404);
  }

  async receive(req, reply) {
    const size = +req.headers['content-length'];
    if (!(size > 30)) return reply(411);
    if (size > LIMIT) return reply(413);
    const parts = [];
    let got = 0;
    let told = 0;
    for await (const part of req) {
      parts.push(part);
      got += part.length;
      if (got > size) return reply(400);
      if (got === size || Date.now() - told > 150) this.tell({ kind: 'load', share: got / size });
      told = Date.now();
    }
    const pack = Buffer.concat(parts);
    const salt = pack.subarray(0, 12).toString('hex');
    let open;
    try {
      open = unseal(this.key, pack, 'in');
    } catch {
      return reply(400);
    }
    // Тот же пакет второй раз: телефон не дождался ответа или кто-то повторяет записанное
    if (!this.salts.has(salt)) {
      this.salts.add(salt);
      const to = 2 + open.readUInt16BE(0);
      this.tell({ kind: 'file', name: open.subarray(2, to).toString('utf8').split(/[\\/]/).pop() || say().file, bytes: new Uint8Array(open.subarray(to)) });
    }
    return reply(204);
  }
}
