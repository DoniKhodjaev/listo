/**
 * Кто есть в локальной сети: многоадресный DNS (RFC 6762). Спрашиваем всех сразу и несколько секунд слушаем ответы.
 * Порт берём любой свободный, а не 5353: тогда устройства отвечают прямо нам, и брандмауэру не о чем спрашивать человека.
 */
import { createSocket } from 'node:dgram';
import os from 'node:os';

const A = 1;
const PTR = 12;
const TXT = 16;
const SRV = 33;
/** Общий адрес, который слушают все, кто умеет называть себя в сети */
const CROWD = { address: '224.0.0.251', port: 5353 };
const key = (labels) => labels.join('\0').toLowerCase();

/** Вопрос: пары «имя по частям» и «что о нём узнать» */
function ask(list) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(list.length, 4);
  const name = (labels) => labels.flatMap((l) => [Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)]);
  return Buffer.concat([head, ...list.flatMap(([labels, type]) => [...name(labels), Buffer.from([0, 0, type, 0, 1])])]);
}

/** Ответ по записям. Битый пакет бросает ошибку */
function read(b) {
  const nameAt = (from) => {
    const labels = [];
    let end = 0;
    for (let i = from, hops = 0; ;) {
      const n = b.readUInt8(i);
      if (n === 0) return { labels, end: end || i + 1 };
      if (n >= 0xc0) {
        // Продолжение имени стоит в другом месте пакета. Ссылки по кругу бывают только у злых шутников
        if (++hops > 20) throw new Error('loop');
        end ||= i + 2;
        i = b.readUInt16BE(i) & 0x3fff;
      } else {
        if (i + 1 + n > b.length) throw new Error('short');
        labels.push(b.toString('utf8', i + 1, i + 1 + n));
        i += 1 + n;
      }
    }
  };
  let at = 12;
  for (let n = b.readUInt16BE(4); n > 0; n--) at = nameAt(at).end + 4;
  const out = [];
  for (let n = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10); n > 0; n--) {
    const { labels, end } = nameAt(at);
    const type = b.readUInt16BE(end);
    const from = end + 10;
    at = from + b.readUInt16BE(end + 8);
    if (at > b.length) throw new Error('short');
    if (type === PTR) out.push({ labels, type, to: nameAt(from).labels });
    else if (type === SRV) out.push({ labels, type, port: b.readUInt16BE(from + 4), to: nameAt(from + 6).labels });
    else if (type === A && at - from === 4) out.push({ labels, type, address: b.subarray(from, at).join('.') });
    else if (type === TXT) {
      const txt = {};
      for (let i = from; i < at; i += 1 + b[i]) {
        const [, k, v] = /^([^=]+)=?(.*)$/s.exec(b.toString('utf8', i + 1, Math.min(at, i + 1 + b[i]))) ?? [];
        if (k) txt[k.toLowerCase()] ??= v;
      }
      out.push({ labels, type, txt });
    }
  }
  return out;
}

/** Адреса, с которых спрашивать. В Linux сканер с проводом бывает виден только внутри самого компьютера */
const here = () => Object.values(os.networkInterfaces()).flat().filter((a) => a?.family === 'IPv4' && (!a.internal || process.platform === 'linux')).map((a) => a.address);

/**
 * Найти устройства этих видов, например _uscan._tcp. on узнаёт о каждом сразу, а в конце вернётся весь список.
 * @returns {Promise<{ kind: string; name: string; address: string; port: number; txt: Record<string, string> }[]>}
 */
export async function browse(kinds, { ms = 3000, on = () => {}, crowd = CROWD, from = here(), signal } = {}) {
  const wanted = new Map(kinds.map((k) => [key([...k.split('.'), 'local']), k]));
  const known = { [A]: new Map(), [SRV]: new Map(), [TXT]: new Map() };
  const names = new Map();
  const found = [];
  const sockets = [];
  const send = (list) => {
    const b = ask(list);
    // Сеть, которой сейчас нет, поиску в остальных не мешает
    for (const s of sockets) s.send(b, crowd.port, crowd.address, () => {});
  };
  const everyone = () => send([...wanted.values()].map((k) => [[...k.split('.'), 'local'], PTR]));

  const settle = () => {
    for (const [id, one] of names) {
      const place = known[SRV].get(id);
      const address = place && known[A].get(key(place.to))?.address;
      const txt = known[TXT].get(id)?.txt;
      if (address && txt) {
        names.delete(id);
        const s = { kind: one.kind, name: one.labels[0], address, port: place.port, txt };
        found.push(s);
        on(s);
      } else if (!one.asked) {
        one.asked = true;
        send([[one.labels, SRV], [one.labels, TXT], ...(place ? [[place.to, A]] : [])]);
      } else if (place && !address && !one.host) {
        one.host = true;
        send([[place.to, A]]);
      }
    }
  };
  const seen = new Set();
  const hear = (b) => {
    let list;
    try { list = read(b); } catch { return; }
    for (const r of list) {
      const id = key(r.type === PTR ? r.to : r.labels);
      const kind = r.type === PTR && wanted.get(key(r.labels));
      if (kind && !seen.has(id)) {
        seen.add(id);
        names.set(id, { kind, labels: r.to });
      }
      if (known[r.type] && !known[r.type].has(id)) known[r.type].set(id, r);
    }
    settle();
  };

  await Promise.all(from.map((address) => new Promise((ok) => {
    const s = createSocket('udp4');
    s.on('message', hear);
    s.once('error', () => { s.close(); ok(); });
    s.bind(0, address, () => {
      s.removeAllListeners('error').on('error', () => {});
      try { s.setMulticastInterface(address); s.setMulticastTTL(255); } catch { /* этот адаптер так не умеет */ }
      sockets.push(s);
      ok();
    });
  })));
  // Пакет мог потеряться, а устройство дремать, поэтому спрашиваем трижды
  everyone();
  const again = [0.15, 0.45].map((k) => setTimeout(everyone, ms * k));
  await new Promise((ok) => {
    const late = setTimeout(ok, ms);
    signal?.addEventListener('abort', () => { clearTimeout(late); ok(); }, { once: true });
  });
  again.forEach(clearTimeout);
  for (const s of sockets) s.close();
  return found;
}
