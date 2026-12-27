// Собирает маленькие программы, которые в Windows лежат рядом с Listo. Компилятор C# есть в каждой Windows 10 и 11, ставить ничего не нужно.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const net = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const csc = path.join(net, 'csc.exe');

/** Собрать out из этих исходников. title видно в свойствах файла и в диспетчере задач */
export function compile(to, title, sources, refs = []) {
  const out = path.resolve(to);
  const { version, author } = JSON.parse(readFileSync(path.join(here, '..', '..', 'package.json'), 'utf8'));
  mkdirSync(path.dirname(out), { recursive: true });
  const about = `${out}.about.cs`;
  writeFileSync(about, `using System.Reflection;
[assembly: AssemblyTitle("${title}")]
[assembly: AssemblyProduct("Listo")]
[assembly: AssemblyCompany("${author}")]
[assembly: AssemblyCopyright("Copyright © ${new Date().getFullYear()} ${author}")]
[assembly: AssemblyVersion("${version.split('-')[0]}.0")]
[assembly: AssemblyInformationalVersion("${version}")]
`);
  try {
    execFileSync(csc, [
      '/nologo', '/target:exe', '/platform:anycpu', '/optimize+', '/warn:4', '/warnaserror+', '/utf8output', '/codepage:65001',
      `/out:${out}`, `/win32icon:${path.join(here, '..', 'icon.ico')}`, ...refs.map((r) => `/reference:${path.join(net, `${r}.dll`)}`), ...sources.map((f) => path.resolve(f)), about,
    ], { stdio: 'inherit' });
  } finally {
    rmSync(about);
  }
}

export const canCompile = existsSync(csc);
const SCAN = ['Scan.cs', 'Devices.cs'], COMMAND = ['Command.cs'];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!canCompile) console.log('Помощники для Windows собираются только в Windows.');
  else {
    for (const folder of ['bin', 'cli']) rmSync(path.join(here, folder), { recursive: true, force: true });
    const [scan, command] = [path.join(here, 'bin', 'ListoScan.exe'), path.join(here, 'cli', 'listo.exe')];
    compile(scan, 'Listo scanner helper', SCAN.map((f) => path.join(here, f)), ['Microsoft.CSharp', 'System.Core', 'System.Drawing']);
    compile(command, 'Listo command line', COMMAND.map((f) => path.join(here, f)), ['System.Core']);
    for (const f of [scan, command]) console.log(`${path.relative(process.cwd(), f)}: ${Math.round(statSync(f).size / 1024)} КБ`);
  }
}
