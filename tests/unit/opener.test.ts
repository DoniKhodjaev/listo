import { describe, expect, it } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { Opener, storeId } from '../../desktop/opener.mjs';

/** Ответы системы по команде: чего в списке нет, на то она отвечает ошибкой */
function system(platform: string, answers: Record<string, string>, store?: string) {
  const asked: string[] = [];
  const exec = (file: string, args: string[]) => {
    const line = [file, ...args].join(' ');
    asked.push(line);
    const key = Object.keys(answers).find((k) => line.includes(k));
    return key === undefined ? Promise.reject(new Error('нет такого')) : Promise.resolve(answers[key]);
  };
  return { it: new Opener(platform, exec, store), asked };
}
const reg = (id: string) => `\r\nHKEY_CURRENT_USER\\Software\\…\\UserChoice\r\n    ProgId    REG_SZ    ${id}\r\n\r\n`;
const LISTED = '    Listo    REG_SZ    Software\\Listo\\Capabilities';

describe('чем система открывает PDF', () => {
  it.each([['Listo.Document', true], ['Applications\\Listo.exe', true], ['MSEdgePDF', false], ['Listo.DocumentOld', false], ['AcroExch.Document.DC', false]])('Windows: выбрано %s', async (id, on) => {
    const s = system('win32', { 'HKCU\\Software\\RegisteredApplications': LISTED, 'UserChoice /v': reg(id) });
    expect(await s.it.state()).toEqual({ can: true, on });
  });

  it('новая ветка Windows 11 важнее старой', async () => {
    const s = system('win32', { 'HKLM\\Software\\RegisteredApplications': LISTED, 'UserChoiceLatest\\ProgId': reg('Listo.Document'), 'UserChoice /v': reg('MSEdgePDF') });
    expect(await s.it.state()).toEqual({ can: true, on: true });
  });

  it('ничего ещё не выбирали: кнопка есть, а Listo пока не выбран', async () => {
    expect(await system('win32', { 'HKCU\\Software\\RegisteredApplications': LISTED }).it.state()).toEqual({ can: true, on: false });
  });

  it('у переносной программы кнопки нет: система о ней не знает', async () => {
    const s = system('win32', { 'UserChoice /v': reg('MSEdgePDF') });
    expect(await s.it.state()).toEqual({ can: false, on: false });
    expect(await s.it.set()).toBeNull();
  });

  it('Windows открывает страницу именно этой программы: поставленной себе или всем', async () => {
    expect(await system('win32', { 'HKCU\\Software\\RegisteredApplications': LISTED }).it.set()).toBe('ms-settings:defaultapps?registeredAppUser=Listo');
    expect(await system('win32', { 'HKLM\\Software\\RegisteredApplications': LISTED }).it.set()).toBe('ms-settings:defaultapps?registeredAppMachine=Listo');
  });

  it('программу из Microsoft Store Windows знает под именем пакета', async () => {
    const id = storeId('C:\\Program Files\\WindowsApps\\12345DoniyorKhodjaev.Listo_1.4.0.0_x64__8wekyb3d8bbwe\\app\\Listo.exe');
    expect(id).toBe('12345DoniyorKhodjaev.Listo_8wekyb3d8bbwe!Listo');
    expect(storeId('C:\\Program Files\\Listo\\Listo.exe')).toBe('');
    const owner = (x: string) => `\r\nHKEY_CURRENT_USER\\Software\\Classes\\AppX1a2b\\Application\r\n    AppUserModelID    REG_SZ    ${x}\r\n\r\n`;
    const chosen = (progid: string, x: string) => system('win32', { 'UserChoice /v': reg(progid), 'Classes\\AppX1a2b\\Application': owner(x) }, id).it;
    expect(await chosen('AppX1a2b', id).state()).toEqual({ can: true, on: true });
    expect(await chosen('AppX1a2b', 'Microsoft.MicrosoftEdge_8wekyb3d8bbwe!App').state()).toEqual({ can: true, on: false });
    // PDF открывает Listo, поставленный с сайта: это другая программа
    expect(await chosen('Listo.Document', id).state()).toEqual({ can: true, on: false });
    expect(await chosen('AppX1a2b', id).set()).toBe(`ms-settings:defaultapps?registeredAUMID=${id}`);
  });

  it('в Linux выбор меняет сама программа, если её поставили из пакета', async () => {
    const s = system('linux', { 'query default': 'org.gnome.Evince.desktop\n', 'listo.desktop application/pdf': '', 'ls /usr': '/usr/share/applications/listo.desktop\n' });
    expect(await s.it.state()).toEqual({ can: true, on: false });
    expect(await s.it.set()).toBeNull();
    expect(s.asked).toContain('xdg-mime default listo.desktop application/pdf');
    expect(await system('linux', { 'query default': 'listo.desktop\n', 'ls /usr': '/usr/share/applications/listo.desktop\n' }).it.state()).toEqual({ can: true, on: true });
    expect(await system('linux', { 'query default': 'org.gnome.Evince.desktop\n' }).it.state()).toEqual({ can: false, on: false });
  });

  it('в macOS выбирают в свойствах файла, программа только объясняет как', async () => {
    const s = system('darwin', {});
    expect(await s.it.state()).toEqual({ can: false, on: false });
    expect(s.asked).toEqual([]);
  });
});
