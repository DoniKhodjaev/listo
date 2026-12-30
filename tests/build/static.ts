import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.gz': 'application/gzip', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.vtt': 'text/vtt' };

/**
 * Хостинг вроде GitHub Pages: сайт в подпапке, своих заголовков нет, а вместо неверного адреса приходит 404.html. slow задерживает файлы на столько миллисекунд,
 * а blink столько миллисекунд после первой просьбы обрывает связь: один обрыв браузер мог бы скрыть и сам. С cache no-store до сервера
 * доходит всё, чего не сохранила сама программа: иначе Chrome и Firefox одинаковые просьбы склеивают, а Safari нет
 */
export async function host(slow: Record<string, number> = {}, blink: Record<string, number> = {}, cache = 'max-age=600'): Promise<{ url: string; stop(): Promise<void>; hits: string[]; missed: string[] }> {
  const base = '/listo/';
  const root = path.resolve('dist');
  const hits: string[] = [];
  const missed: string[] = [];
  const asked: Record<string, number> = {};
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    if (!url.pathname.startsWith(base)) return void res.writeHead(404).end();
    let file = path.join(root, decodeURIComponent(url.pathname.slice(base.length)));
    if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      missed.push(url.pathname);
      // Адрес сайта знает только выпуск (SITE_URL), поэтому <base> здесь ставит сам хостинг
      const page = readFileSync(path.join(root, '404.html'), 'utf8').replace('<title>', `<base href="http://${req.headers.host}${base}" /><title>`);
      return void res.writeHead(404, { 'Content-Type': TYPES['.html'] }).end(page);
    }
    file = path.normalize(file);
    const name = url.pathname.slice(base.length);
    hits.push(name);
    asked[name] ??= Date.now();
    if (Date.now() - asked[name] < (blink[name] ?? 0)) return void req.socket.destroy();
    const send = () => {
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': statSync(file).size, 'Cache-Control': cache });
      createReadStream(file).pipe(res);
    };
    if (slow[name]) setTimeout(send, slow[name]);
    else send();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}${base}`,
    hits,
    missed,
    stop: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
