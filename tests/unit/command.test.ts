import { describe, expect, it } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { Command } from '../../desktop/command.mjs';
// @ts-expect-error сборка пакета без типов
import { scripts } from '../../desktop/linux/build.mjs';

/** links: куда на самом деле ведёт путь. Чего в списке нет, того нет и на диске */
function make(o: { platform: string; exe: string; store?: boolean; image?: string }, links: Record<string, string> = {}, inPath = false) {
  const calls: string[] = [];
  const it = new Command({
    ...o,
    real: async (p: string) => { if (!links[p]) throw new Error('ENOENT'); return links[p]; },
    exec: async (file: string, args: string[]) => {
      calls.push([file, ...args].join(' '));
      if (args[1] === 'state' && !inPath) throw new Error('код 1');
    },
  });
  return { it, calls };
}

describe('команда listo в терминале', () => {
  it('Windows: включает и убирает её помощник, который лежит рядом с программой', async () => {
    const o = { platform: 'win32', exe: 'C:\\Program Files\\Listo\\Listo.exe' };
    const helper = 'C:\\Program Files\\Listo\\bin\\listo.exe --path';
    const x = make(o);
    expect(await x.it.state()).toEqual({ can: true, on: false });
    await x.it.set(true);
    await x.it.set(false);
    expect(x.calls).toEqual([`${helper} state`, `${helper} add`, `${helper} remove`]);
    expect(await make(o, {}, true).it.state()).toEqual({ can: true, on: true });
  });

  it('Windows: программа переехала, и папка в PATH переезжает за ней', async () => {
    const x = make({ platform: 'win32', exe: 'D:\\Listo 1.6\\Listo.exe' });
    const kept = await x.it.set(true);
    expect(kept).toBe('D:\\Listo 1.6\\bin');
    // Не включали или всё на месте: в реестр незачем и заглядывать
    x.calls.length = 0;
    expect(await x.it.follow(undefined)).toBeUndefined();
    expect(await x.it.follow(kept)).toBe(kept);
    expect(x.calls).toEqual([]);
    expect(await x.it.follow('C:\\Listo 1.5\\bin')).toBe(kept);
    expect(x.calls).toEqual(['D:\\Listo 1.6\\bin\\listo.exe --path add C:\\Listo 1.5\\bin']);
    // В macOS и Linux прописывать нечего
    const mac = make({ platform: 'darwin', exe: '/Applications/Listo.app/Contents/MacOS/Listo' });
    expect(await mac.it.follow('C:\\Listo 1.5\\bin')).toBe('C:\\Listo 1.5\\bin');
    expect(mac.calls).toEqual([]);
  });

  it('программе из Microsoft Store команду даёт сама Windows', async () => {
    const x = make({ platform: 'win32', exe: 'C:\\Program Files\\WindowsApps\\Listo_1.6.0.0_x64__abc\\app\\Listo.exe', store: true });
    expect(await x.it.state()).toEqual({ can: false, on: true });
    expect(x.calls).toEqual([]);
  });

  it('macOS: пока ссылки нет, даёт строку для Терминала', async () => {
    const o = { platform: 'darwin', exe: "/Applications/Мои 'программы'/Listo.app/Contents/MacOS/Listo" };
    const script = "/Applications/Мои 'программы'/Listo.app/Contents/Resources/bin/listo";
    const line = "sudo mkdir -p /usr/local/bin && sudo ln -sf '/Applications/Мои '\\''программы'\\''/Listo.app/Contents/Resources/bin/listo' /usr/local/bin/listo";
    expect(await make(o, { [script]: script }).it.state()).toEqual({ can: false, on: false, how: line });
    // Ссылка есть, но ведёт в другую копию программы
    expect(await make(o, { [script]: script, '/usr/local/bin/listo': '/Applications/Listo.app/Contents/Resources/bin/listo' }).it.state()).toMatchObject({ on: false });
    expect(await make(o, { [script]: script, '/usr/local/bin/listo': script }).it.state()).toEqual({ can: false, on: true });
  });

  it('macOS: программу открыли прямо из образа, и ссылка на неё скоро никуда не поведёт', async () => {
    for (const exe of ['/Volumes/Listo/Listo.app/Contents/MacOS/Listo', '/private/var/folders/x/T/AppTranslocation/1-2/d/Listo.app/Contents/MacOS/Listo']) {
      expect(await make({ platform: 'darwin', exe }).it.state()).toBeNull();
    }
  });

  it('Linux: пакет ставит команду сам, а образ AppImage зовут по имени файла', async () => {
    const script = '/opt/Listo/resources/bin/listo';
    expect(await make({ platform: 'linux', exe: '/opt/Listo/listo' }, { [script]: script, '/usr/bin/listo': script }).it.state()).toEqual({ can: false, on: true });
    const image = make({ platform: 'linux', exe: '/tmp/.mount_Listo1/listo', image: '/home/anna/Listo-Linux.AppImage' }, { '/usr/bin/listo': script });
    expect(await image.it.state()).toEqual({ can: false, on: false, how: "'/home/anna/Listo-Linux.AppImage' -- help" });
  });
});

describe('пакет deb', () => {
  it('команда listo ведёт на сценарий, который понимает слова, а остальное в установке как было', () => {
    const [install, remove] = [scripts['after-install.tpl'], scripts['after-remove.tpl']];
    const command = "'/opt/${sanitizedProductName}/resources/bin/${executable}'";
    expect(install).toContain(`update-alternatives --install '/usr/bin/\${executable}' '\${executable}' ${command}`);
    expect(remove).toContain(`update-alternatives --remove '\${executable}' ${command}`);
    for (const s of [install, remove]) expect(s).not.toContain("'/opt/${sanitizedProductName}/${executable}'");
    expect(install).toContain("chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox'");
  });
});
