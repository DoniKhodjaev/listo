// Пакет для Microsoft Store: node scripts/store.mjs [папка с программой] [пакет]
// Программу к этому времени уже собрал electron-builder, здесь она только укладывается в пакет вместе с описанием и значками
// из desktop/store. Подписи у пакета нет: её ставит сам магазин. Нужен Windows SDK, на компьютерах GitHub он есть.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const program = path.resolve(process.argv[2] ?? 'release/win-unpacked');
const pack = path.resolve(process.argv[3] ?? 'release/Listo-Store.msix');
const store = path.resolve('desktop/store');
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

/** Самый новый Windows SDK, в котором есть нужные программы */
function kit() {
  const bin = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  const all = existsSync(bin) ? readdirSync(bin).filter((v) => existsSync(path.join(bin, v, 'x64', 'makeappx.exe'))) : [];
  if (!all.length) throw new Error('Нужен Windows SDK: https://developer.microsoft.com/windows/downloads/windows-sdk/');
  return path.join(bin, all.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1), 'x64');
}
const tools = kit();
const run = (name, ...args) => {
  try {
    execFileSync(path.join(tools, name), args, { encoding: 'utf8', stdio: 'pipe', maxBuffer: 2 ** 26 });
  } catch (e) {
    throw new Error(`${name}: ${String(e.stdout).split(/\r?\n/).filter((x) => /error/i.test(x)).join('\n') || e.message}`);
  }
};

if (!existsSync(path.join(program, 'Listo.exe'))) throw new Error(`В папке ${program} нет программы. Сначала npm run desktop:build`);
const box = mkdtempSync(path.join(os.tmpdir(), 'listo-store-'));
try {
  // Последнее из четырёх чисел магазин оставляет себе
  const manifest = path.join(box, 'AppxManifest.xml');
  writeFileSync(manifest, readFileSync(path.join(store, 'AppxManifest.xml'), 'utf8').replace('Version="0.0.0.0"', `Version="${version.split('-')[0]}.0"`));

  // Таблица значков: какой взять для какого масштаба экрана. Без packaging все они остаются в одном пакете
  const config = path.join(box, 'priconfig.xml');
  run('makepri.exe', 'createconfig', '/cf', config, '/dq', 'en-US', '/pv', '10.0.0', '/o');
  writeFileSync(config, readFileSync(config, 'utf8').replace(/<packaging>[\s\S]*<\/packaging>/, ''));
  run('makepri.exe', 'new', '/pr', store, '/cf', config, '/mn', manifest, '/of', path.join(box, 'resources.pri'), '/o');

  const list = [[manifest, 'AppxManifest.xml'], [path.join(box, 'resources.pri'), 'resources.pri']];
  const add = (from, to) => {
    for (const name of readdirSync(from, { recursive: true })) {
      // Если эту копию открывали, рядом с ней лежат файлы того, кто её собирал
      if (/^(listo|ottisk)-data([\\/]|$)/.test(name) || !statSync(path.join(from, name)).isFile()) continue;
      list.push([path.join(from, name), path.join(to, name)]);
    }
  };
  add(path.join(store, 'assets'), 'assets');
  add(program, 'app');
  const map = path.join(box, 'files.txt');
  writeFileSync(map, `\ufeff[Files]\r\n${list.map(([from, to]) => `"${from}" "${to}"`).join('\r\n')}\r\n`);
  mkdirSync(path.dirname(pack), { recursive: true });
  run('makeappx.exe', 'pack', '/f', map, '/p', pack, '/o');
  console.log(`${pack}: ${Math.round(statSync(pack).size / 2 ** 20)} МБ, файлов ${list.length}`);
} finally {
  rmSync(box, { recursive: true, force: true });
}
