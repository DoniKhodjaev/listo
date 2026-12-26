import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gcm } from '@noble/ciphers/aes.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { networks, Phone, seal, unseal } from '../../desktop/phone.mjs';

/** Сервер для телефона: проверяется по-настоящему, но только на адресах этого же компьютера */
type Event = { kind: string; name?: string; bytes?: Uint8Array; share?: number };
const HERE = [{ name: 'test', address: '127.0.0.1' }];
const utf8 = new TextEncoder();
let dist = '';
let events: Event[] = [];
let phone: { open: (o: object) => Promise<{ url: string }>; close: () => void };

beforeAll(async () => {
  dist = await mkdtemp(path.join(os.tmpdir(), 'listo-phone-'));
  await mkdir(path.join(dist, 'assets'));
  await writeFile(path.join(dist, 'phone.html'), '<!doctype html><title>Listo</title>');
  await writeFile(path.join(dist, 'app.html'), 'приложение');
  await writeFile(path.join(dist, 'assets/phone-1.js'), 'let a');
  await writeFile(path.join(dist, 'assets/data.json'), '{}');
});
afterAll(() => rm(dist, { recursive: true, force: true }));
beforeEach(() => { events = []; phone = new Phone(dist, (e: Event) => events.push(e)); });
afterEach(() => phone.close());

/** Запрос с любого местного адреса и с любым заголовком Host */
function ask(url: string, o: http.RequestOptions = {}, body?: Uint8Array): Promise<{ code: number; body: Buffer; headers: http.IncomingHttpHeaders }> {
  return new Promise((ok, no) => {
    const r = http.request(url, { agent: false, ...o }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (p) => parts.push(p));
      res.on('end', () => ok({ code: res.statusCode!, body: Buffer.concat(parts), headers: res.headers }));
    });
    r.on('error', no);
    r.end(body);
  });
}
const parts = (url: string) => {
  const u = new URL(url);
  return { base: u.origin + u.pathname, key: Buffer.from(u.hash.slice(1).split('.')[0], 'base64url') };
};
/** Как запечатывает страница на телефоне: src/phone/main.ts */
function pack(key: Uint8Array, name: string, bytes: Uint8Array, way = 'in', salt = crypto.getRandomValues(new Uint8Array(12))) {
  const title = utf8.encode(name);
  const all = new Uint8Array([title.length >> 8, title.length & 255, ...title, ...bytes]);
  return new Uint8Array([...salt, ...gcm(key, salt, utf8.encode(way)).encrypt(all)]);
}

describe('обмен с телефоном', () => {
  it('шифр программы и шифр страницы понимают друг друга', () => {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const box = seal(key, Buffer.from('лист'), 'list');
    expect(new TextDecoder().decode(gcm(key, box.subarray(0, 12), utf8.encode('list')).decrypt(box.subarray(12)))).toBe('лист');
    expect(() => unseal(key, box, 'in')).toThrow();
    const spoiled = Buffer.from(box);
    spoiled[14] ^= 1;
    expect(() => unseal(key, spoiled, 'list')).toThrow();
  });

  it('принимает файл с телефона и отдаёт свои', async () => {
    const pdf = new Uint8Array(200_000).map((_, i) => (i * 31) % 251);
    const { base, key } = parts((await phone.open({ list: HERE, files: [{ name: 'Акт.pdf', bytes: pdf }] })).url);
    const page = await ask(base);
    expect(page.code).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");

    const photo = crypto.getRandomValues(new Uint8Array(50_000));
    const box = pack(key, 'C:\\фото\\Лист 1.jpg', photo);
    const send = () => ask(`${base}in`, { method: 'POST', headers: { 'Content-Length': box.length } }, box);
    expect((await send()).code).toBe(204);
    // Записанный кем-то пакет второй раз файлом не станет
    expect((await send()).code).toBe(204);
    const got = events.filter((e) => e.kind === 'file');
    expect(got).toHaveLength(1);
    expect(got[0].name).toBe('Лист 1.jpg');
    expect(Buffer.from(got[0].bytes!).equals(photo)).toBe(true);
    expect(events[0]).toEqual({ kind: 'seen' });

    const list = await ask(`${base}list`);
    expect(list.body.includes('pdf')).toBe(false);
    expect(JSON.parse(unseal(key, list.body, 'list').toString())).toEqual([{ name: 'Акт.pdf', size: 200_000 }]);
    const file = await ask(`${base}file/0`);
    expect(unseal(key, file.body, 'file 0').equals(Buffer.from(pdf))).toBe(true);
    await expect.poll(() => events.at(-1)).toEqual({ kind: 'sent', name: 'Акт.pdf' });
    expect((await ask(`${base}file/1`)).code).toBe(404);
  });

  it('не отвечает чужим', async () => {
    const { base, key } = parts((await phone.open({ list: HERE })).url);
    const { origin, host } = new URL(base);
    // Без метки в адресе, с чужим именем сервера, вверх по папкам, к файлам приложения
    for (const at of [`${origin}/`, `${origin}/${'x'.repeat(22)}/`, `${base}app.html`, `${base}assets/..%2fapp.html`, `${base}assets/../app.html`, `${base}assets/data.json`]) expect((await ask(at)).code, at).toBe(404);
    expect((await ask(base, { headers: { Host: 'evil.example' } })).code).toBe(404);
    expect(events).toHaveLength(1);
    expect((await ask(`${base}assets/phone-1.js`, { headers: { Host: host } })).code).toBe(200);
    // Первый открывший код занял место: второму устройству отказ. В macOS второго внутреннего адреса у компьютера нет
    if (process.platform !== 'darwin') expect((await ask(base, { localAddress: '127.0.0.2' })).code).toBe(403);
    // Чужой ключ, испорченный пакет, неизвестная длина
    const wrong = pack(crypto.getRandomValues(new Uint8Array(32)), 'a.jpg', new Uint8Array(40));
    const post = (body: Uint8Array, headers = {}) => ask(`${base}in`, { method: 'POST', headers: { 'Content-Length': body.length, ...headers } }, body);
    expect((await post(wrong)).code).toBe(400);
    expect((await post(pack(key, 'a.jpg', new Uint8Array(40), 'list'))).code).toBe(400);
    expect((await post(new Uint8Array(10))).code).toBe(411);
    expect((await ask(`${base}in`, { method: 'POST', headers: { 'Content-Length': 400 * 2 ** 20 } }, new Uint8Array(1)).catch(() => ({ code: 413 }))).code).toBe(413);
    expect((await ask(base, { method: 'DELETE' })).code).toBe(405);
    expect(events.some((e) => e.kind === 'file')).toBe(false);
  });

  it('молчит, когда окно закрыли, и объясняет, чего не хватает', async () => {
    const first = parts((await phone.open({ list: HERE })).url);
    const second = parts((await phone.open({ list: HERE })).url);
    expect(second.base).not.toBe(first.base);
    expect(second.key.equals(first.key)).toBe(false);
    await expect(ask(first.base)).rejects.toThrow();
    phone.close();
    await expect(ask(second.base)).rejects.toThrow();
    await expect(phone.open({ list: [] })).rejects.toThrow(/Wi-Fi/);
    await expect(phone.open({ list: HERE, files: [{ name: 'a', bytes: { length: 400 * 2 ** 20 } }] })).rejects.toThrow(/300/);
  });

  it('сеть с телефоном ставит первой, виртуальные последними', () => {
    const at = (address: string, more = {}) => [{ address, family: 'IPv4', internal: false, ...more }];
    expect(networks({
      Loopback: at('127.0.0.1', { internal: true }), 'vEthernet (WSL)': at('172.20.16.1'), Ethernet: [...at('192.168.1.10'), { address: 'fe80::1', family: 'IPv6', internal: false }],
      'Беспроводная сеть': at('192.168.1.11'), NordLynx: at('10.5.0.2'), 'Ethernet 2': at('169.254.7.7'),
    }).map((n: { address: string }) => n.address)).toEqual(['192.168.1.11', '192.168.1.10', '172.20.16.1', '10.5.0.2']);
  });

  it('то же с именами сетей в macOS и Linux', () => {
    const first = (list: Record<string, string>) => networks(Object.fromEntries(Object.entries(list).map(([n, address]) => [n, [{ address, family: 'IPv4', internal: false }]]))).map((n: { name: string }) => n.name);
    expect(first({ bridge100: '192.168.64.1', utun4: '10.8.0.2', en0: '192.168.1.20' })[0]).toBe('en0');
    expect(first({ docker0: '172.17.0.1', virbr0: '192.168.122.1', 'br-1f2e3d': '172.18.0.1', veth12ab: '172.17.0.9', tailscale0: '100.64.0.1', wg0: '10.6.0.2', enp3s0: '192.168.1.30', wlp2s0: '192.168.1.31' }).slice(0, 2)).toEqual(['wlp2s0', 'enp3s0']);
  });
});
