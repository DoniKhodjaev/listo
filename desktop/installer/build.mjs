// Собирает окно установщика в bin/ListoSetup.exe. Компилятор C# и WPF есть в каждой Windows 10 и 11, ставить ничего не нужно.
// Без этого файла установщик тоже соберётся, но покажет обычный мастер: ../installer.nsh
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const net = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const csc = path.join(net, 'csc.exe');
if (!existsSync(csc)) {
  console.log('Окно установщика собирается только в Windows. Установщик покажет обычный мастер.');
  process.exit(0);
}

const { version, author } = JSON.parse(readFileSync(path.join(here, '..', '..', 'package.json'), 'utf8'));
const bin = path.join(here, 'bin');
const out = path.join(bin, 'ListoSetup.exe');
rmSync(bin, { recursive: true, force: true });
mkdirSync(bin, { recursive: true });

const about = path.join(bin, 'About.cs');
writeFileSync(about, `using System.Reflection;
[assembly: AssemblyTitle("Listo Setup")]
[assembly: AssemblyProduct("Listo")]
[assembly: AssemblyCompany("${author}")]
[assembly: AssemblyCopyright("Copyright © ${new Date().getFullYear()} ${author}")]
[assembly: AssemblyVersion("${version.split('-')[0]}.0")]
[assembly: AssemblyInformationalVersion("${version}")]
// С этой отметкой WPF сам пересчитывает окно, когда его переносят на экран с другим масштабом
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.6.2", FrameworkDisplayName = ".NET Framework 4.6.2")]
`);

const files = (dir, ext) => readdirSync(path.join(here, dir)).filter((n) => n.endsWith(ext)).map((n) => path.join(here, dir, n));
execFileSync(csc, [
  '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/warn:4', '/warnaserror+', '/utf8output', '/codepage:65001',
  `/out:${out}`, `/win32icon:${path.join(here, '..', 'icon.ico')}`, `/win32manifest:${path.join(here, 'window.manifest')}`,
  ...files('fonts', '.ttf').map((f) => `/resource:${f},${path.basename(f)}`),
  ...['WindowsBase', 'PresentationCore', 'PresentationFramework', 'UIAutomationProvider', 'UIAutomationTypes'].map((n) => `/reference:${path.join(net, 'WPF', `${n}.dll`)}`),
  `/reference:${path.join(net, 'System.Xaml.dll')}`,
  ...files('src', '.cs'), about,
], { stdio: 'inherit' });
rmSync(about);
console.log(`${path.relative(process.cwd(), out)}: ${Math.round(statSync(out).size / 1024)} КБ`);
