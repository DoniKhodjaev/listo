import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { newer } from '@/app/news';
// @ts-expect-error модуль главного процесса без типов
import { fileFor, latest } from '../../desktop/latest.mjs';

const REPO = 'DoniKhodjaev/listo';
const at = `https://github.com/${REPO}/releases`;
const SUM = '702e3dbd6103cc547394e911f9bd715266c636917d9a021c39aded2eb65b65e8';
const release = (tag: string, files: string[], more = {}) => ({
  tag_name: tag, html_url: `${at}/tag/${tag}`, ...more,
  assets: files.map((name) => ({ name, size: 208_475_401, digest: `sha256:${SUM}`, browser_download_url: `${at}/download/${tag}/${name}` })),
});
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('новая версия', () => {
  it('сравнивает номера, а не буквы', () => {
    expect(newer('1.10.0', '1.9.3')).toBe(true);
    expect(newer('2.0.0', '1.99.99')).toBe(true);
    expect(newer('1.2.0', '1.2.0')).toBe(false);
    expect(newer('1.1.9', '1.2.0')).toBe(false);
    // Проверяют ещё не вышедшую 1.3.0: старая 1.2.0 ей не новость, а готовая 1.3.0 новость
    expect(newer('1.2.0', '1.3.0-beta.1')).toBe(false);
    expect(newer('1.3.0', '1.3.0-beta.1')).toBe(true);
  });

  it('предлагает файл для своей системы и того вида программы, который стоит', () => {
    expect(fileFor({ platform: 'win32', arch: 'x64' })).toBe('Listo-Setup.exe');
    expect(fileFor({ platform: 'win32', arch: 'x64', portable: true })).toBe('Listo-Portable.zip');
    expect(fileFor({ platform: 'darwin', arch: 'arm64' })).toBe('Listo-Mac-arm64.dmg');
    expect(fileFor({ platform: 'darwin', arch: 'x64' })).toBe('Listo-Mac-x64.dmg');
    expect(fileFor({ platform: 'linux', arch: 'x64' })).toBe('Listo-Linux.deb');
    expect(fileFor({ platform: 'linux', arch: 'x64', appImage: true })).toBe('Listo-Linux.AppImage');
  });

  it('те же имена стоят в ссылках сайта и README и в описании выпуска', () => {
    const names = [
      fileFor({ platform: 'win32' }), fileFor({ platform: 'win32', portable: true }), fileFor({ platform: 'darwin', arch: 'arm64' }),
      fileFor({ platform: 'darwin', arch: 'x64' }), fileFor({ platform: 'linux' }), fileFor({ platform: 'linux', appImage: true }),
    ].sort();
    for (const page of ['index.html', 'README.md', 'README.ru.md']) {
      const links = [...readFileSync(page, 'utf8').matchAll(/releases\/latest\/download\/([\w.-]+)/g)].map((m) => m[1]);
      expect([...new Set(links)].sort(), page).toEqual(names);
    }
    const notes = readFileSync('.github/workflows/release.yml', 'utf8');
    for (const name of names) expect(notes.split(`| \`${name}\` |`), name).toHaveLength(3);
  });

  it('узнаёт у GitHub последнюю версию и адрес своего файла', async () => {
    const get = answer(release('v1.3.0', ['Listo-Setup.exe', 'Listo-Linux.deb']));
    expect(await latest(get, REPO, 'Listo-Linux.deb')).toEqual({ version: '1.3.0', page: `${at}/tag/v1.3.0`, file: `${at}/download/v1.3.0/Listo-Linux.deb`, size: 208_475_401, sum: SUM });
    expect(get.mock.calls).toHaveLength(1);
    // Нужного файла в выпуске нет: ведём на его страницу
    expect(await latest(answer(release('v1.3.0', ['Listo-Setup.exe'])), REPO, 'Listo-Linux.deb')).toEqual({ version: '1.3.0', page: `${at}/tag/v1.3.0`, file: `${at}/tag/v1.3.0`, size: 0, sum: '' });
  });

  it('без отпечатка или размера файл не считается проверенным', async () => {
    for (const digest of [undefined, null, 'md5:123', 'sha256:короткий']) {
      const r = release('v1.3.0', ['Listo-Setup.exe']);
      Object.assign(r.assets[0], { digest });
      expect(await latest(answer(r), REPO, 'Listo-Setup.exe')).toMatchObject({ file: `${at}/download/v1.3.0/Listo-Setup.exe`, sum: '' });
    }
  });

  it('ответу, который не похож на выпуск Listo, не верит', async () => {
    await expect(latest(answer({ message: 'API rate limit exceeded' }, 403), REPO, 'x')).rejects.toThrow();
    await expect(latest(answer({ tag_name: 'nightly', html_url: `${at}/tag/nightly`, assets: [] }), REPO, 'x')).rejects.toThrow();
    await expect(latest(answer(release('v9.9.9', ['a'], { html_url: 'https://evil.example/listo' })), REPO, 'a')).rejects.toThrow();
    const swapped = release('v9.9.9', ['a']);
    swapped.assets[0].browser_download_url = 'https://github.com/evil/listo/releases/download/v9.9.9/a';
    expect((await latest(answer(swapped), REPO, 'a')).file).toBe(`${at}/tag/v9.9.9`);
    await expect(latest(async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); }, REPO, 'x')).rejects.toThrow(/интернет|internet/i);
  });
});
