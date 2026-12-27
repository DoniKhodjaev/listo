import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Сценарий desktop/unix/listo. Программа здесь подставная: она шумит в stderr и рассказывает, как её вызвали */
const shell = process.platform === 'win32' ? 'C:\\Program Files\\Git\\usr\\bin\\sh.exe' : '/bin/sh';
const PATH = `${process.env.PATH}${path.delimiter}${path.dirname(shell)}`;
const PROGRAM = `#!/bin/sh
echo 'заметка для разработчиков' >&2
printf '[%s]' "$@"
echo
echo "модули: $GTK_MODULES"
[ -z "$LISTO_ERRORS" ] || echo 'свои слова' >&3
exit 7
`;
let dir = '';
async function layout(name: string, program: string) {
  const files = [path.join(dir, name, program), path.join(dir, name, 'resources', 'bin', 'listo')] as const;
  for (const f of files) await mkdir(path.dirname(f), { recursive: true });
  await writeFile(files[0], PROGRAM);
  await copyFile('desktop/unix/listo', files[1]);
  for (const f of files) await chmod(f, 0o755);
}
const run = (name: string, words: string[], env: Record<string, string> = {}) => new Promise<{ code: number; out: string; err: string }>((ok) => {
  const at = path.join(dir, name, 'resources', 'bin', 'listo').replaceAll('\\', '/');
  const { LISTO_LANG: _1, LC_ALL: _2, LC_MESSAGES: _3, LANG: _4, ...rest } = process.env;
  execFile(shell, [at, ...words], { env: { ...rest, PATH, ...env }, encoding: 'utf8' }, (e, out, err) => ok({ code: e ? Number(e.code) : 0, out, err }));
});

describe.skipIf(!existsSync(shell))('команда listo в macOS и Linux', () => {
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'listo сценарий '));
    await layout('mac', 'MacOS/Listo');
    await layout('linux', 'listo');
    // Вместо настоящего root: команда id, которая отвечает как у него
    await mkdir(path.join(dir, 'root'));
    await writeFile(path.join(dir, 'root', 'id'), '#!/bin/sh\necho 0\n');
    await chmod(path.join(dir, 'root', 'id'), 0o755);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('в macOS до человека доходят слова программы, а заметки системы нет', async () => {
    expect(await run('mac', ['merge', 'Счёт № 5.pdf', '--', ''])).toEqual({ code: 7, out: '[--log-level=3][--][merge][Счёт № 5.pdf][--][]\nмодули: \n', err: 'свои слова\n' });
  });

  it('в Linux экран не нужен, даже если он есть, и GTK о своих модулях не рассказывает', async () => {
    const said = { code: 7, out: '[--log-level=3][--ozone-platform=headless][--][help]\nмодули: \n', err: 'заметка для разработчиков\n' };
    expect(await run('linux', ['help'], { DISPLAY: ':0', GTK_MODULES: 'gail:atk-bridge' })).toEqual(said);
    expect(await run('linux', ['help'], { DISPLAY: '', WAYLAND_DISPLAY: '' })).toEqual(said);
  });

  it('от имени root в Linux не запускает и объясняет, почему', async () => {
    const root = { PATH: `${path.join(dir, 'root')}${path.delimiter}${PATH}` };
    const say = async (env: Record<string, string>) => {
      const r = await run('linux', ['help'], { ...root, ...env });
      expect([r.code, r.out]).toEqual([1, '']);
      return r.err;
    };
    const texts = await Promise.all([
      say({ LANG: 'C.UTF-8' }), say({ LANG: 'ru_RU.UTF-8' }), say({ LANG: 'es_MX.UTF-8' }), say({ LANG: 'en_US.UTF-8', LISTO_LANG: 'de' }), say({ LANG: 'fr_FR', LC_ALL: 'pt_BR.UTF-8' }), say({ LANG: 'fr_FR.UTF-8' }),
    ]);
    expect(texts[0]).toBe('Listo can’t run as root: Chromium inside it does not allow that. Run the command as an ordinary user\n');
    expect(texts[1]).toBe('От имени root Listo не запускается: этого не разрешает Chromium, на котором он работает. Выполните команду от имени обычного пользователя\n');
    expect(new Set(texts).size).toBe(6);
    for (const x of texts) expect(x).toMatch(/root[\s\S]*Chromium|Chromium[\s\S]*root/);
    // В macOS от имени root программа работает
    expect((await run('mac', ['help'], root)).code).toBe(7);
  });
});
