import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.gz': 'application/gzip', '.woff2': 'font/woff2' };

/** Хостинг вроде GitHub Pages: сайт в подпапке, своих заголовков нет */
export async function host(base = '/ottisk/'): Promise<{ url: string; stop(): Promise<void>; hits: string[]; missed: string[] }> {
  const root = path.resolve('dist');
  const hits: string[] = [];
  const missed: string[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    if (!url.pathname.startsWith(base)) return void res.writeHead(404).end();
    let file = path.join(root, decodeURIComponent(url.pathname.slice(base.length)));
    if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) { missed.push(url.pathname); return void res.writeHead(404).end(); }
    file = path.normalize(file);
    hits.push(url.pathname.slice(base.length));
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': statSync(file).size, 'Cache-Control': 'max-age=600' });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}${base}`,
    hits,
    missed,
    stop: () => new Promise((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
