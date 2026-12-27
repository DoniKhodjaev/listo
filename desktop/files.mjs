/** Файлы самой программы: страницы, движки и шрифты. Их берут и окно, и команда в терминале. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
export const dist = path.join(root, 'dist');
export const { version, homepage, repository } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
// Адрес остался от прежнего имени программы: под ним Chromium хранит файлы и настройки с версии 1.0. Человек его не видит.
export const HOST = 'ottisk';
/** Страницам программы можно то же, что сайту по https. Сказать об этом Chromium надо до того, как он проснётся */
export const SCHEME = { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } };

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };

/** Страница исполняет только свои файлы. Наружу ходит за одним: словарями распознавания. */
function policy(html, evals) {
  const own = [...(html ?? '').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  return [
    "default-src 'none'",
    `script-src 'self' blob: 'wasm-unsafe-eval' ${evals ? "'unsafe-eval'" : own.join(' ')}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob: data:",
    "font-src 'self' blob: data:",
    // Языки распознавания и перевода лежат на jsDelivr, Ollama отвечает с этого же компьютера
    "connect-src 'self' blob: data: https://cdn.jsdelivr.net http://127.0.0.1:11434",
    "frame-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** @param {import('./shelf.mjs').Shelf} shelf папка со словарями */
export async function serve(request, shelf) {
  const url = new URL(request.url);
  if (url.host === HOST && url.pathname.startsWith('/dictionaries/')) return shelf.answer(request);
  const file = path.normalize(path.join(dist, decodeURIComponent(url.pathname)));
  if (url.host !== HOST || !file.startsWith(dist + path.sep)) return new Response('Not found', { status: 404 });
  try {
    const bytes = await readFile(file);
    const html = file.endsWith('.html');
    return new Response(bytes, {
      headers: {
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'Content-Length': String(bytes.length),
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Resource-Policy': 'same-origin',
        // LibreOffice собирает часть функций из строк. Ему это можно: он живёт в своём потоке, страницы не касается
        'Content-Security-Policy': policy(html ? bytes.toString('utf8') : '', /^\/(vendor\/libreoffice\/|office-worker\.js$)/.test(url.pathname)),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}
