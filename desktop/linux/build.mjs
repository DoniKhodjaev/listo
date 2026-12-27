// Сценарии, которые пакет deb выполняет при установке и удалении. У electron-builder они готовые, меняем одно:
// команда listo ведёт не на саму программу, а на desktop/unix/listo. Без неё Chromium забирал бы часть слов себе.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ready = path.join(path.dirname(createRequire(import.meta.url).resolve('app-builder-lib/package.json')), 'templates', 'linux');
const PROGRAM = "'/opt/${sanitizedProductName}/${executable}'", COMMAND = "'/opt/${sanitizedProductName}/resources/bin/${executable}'";

export const scripts = Object.fromEntries(['after-install.tpl', 'after-remove.tpl'].map((name) => {
  const text = readFileSync(path.join(ready, name), 'utf8');
  if (!text.includes(PROGRAM)) throw new Error(`${name}: в новой версии electron-builder сценарий другой, проверьте, куда ведёт команда listo`);
  return [name, text.replaceAll(PROGRAM, COMMAND)];
}));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(path.join(here, 'bin'), { recursive: true });
  for (const [name, text] of Object.entries(scripts)) writeFileSync(path.join(here, 'bin', name), text);
}
