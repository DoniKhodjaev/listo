import { existsSync, readFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { setLang, t } from '@/i18n';
import { GLOBAL, optionsOf, parse, runnable } from '@/terminal/options';
import { TOOLS } from '@/tools/registry';

vi.hoisted(() => { (globalThis as { window?: unknown }).window = { listo: {} }; });

const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').replace(/\r\n/g, '\n') : '');
/** Описание команды listo на обоих языках и README, где она тоже показана */
const DOCS = [['docs/COMMAND-LINE.ru.md', 'ru', 'README.ru.md'], ['docs/COMMAND-LINE.md', 'en', 'README.md']] as const;

/** Слова команды, как их разделит терминал */
const split = (line: string) => [...line.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map((m) => m[0].replace(/["']/g, ''));

/** Все команды listo из примеров. Их могут звать и по имени файла AppImage */
function commands(text: string): string[] {
  return [...text.matchAll(/```(?:sh|powershell)\n([\s\S]*?)```/g)]
    .flatMap((m) => m[1]!.split('\n'))
    .map((line) => line.replace(/^#.*|\s#\s.*$/, ''))
    .flatMap((line) => line.split(/\s(?:\||&&)\s/))
    .map((part) => part.trim().replace(/^(?:LISTO_\w+=(?:"[^"]*"|'[^']*'|\S+)\s+)+/, '').replace(/^\.\/Listo-Linux\.AppImage(?: --(?:log-level|ozone-platform)=\S+)* -- /, 'listo ').replace(/\s[<>]\s*\S+/g, ''))
    .filter((part) => part.startsWith('listo '));
}

afterAll(() => setLang('ru'));

describe.each(DOCS)('%s', (file, lang, readme) => {
  const text = read(file);
  const prose = text.replace(/```[\s\S]*?```/g, '');

  it('каждый пример программа понимает', async () => {
    await setLang(lang);
    const list = commands(text);
    expect(list.length).toBeGreaterThan(10);
    expect(commands(read(readme))).toHaveLength(2);
    for (const c of [...list, ...commands(read(readme))]) expect(() => parse(split(c).slice(1), () => 'x'), c).not.toThrow();
  });

  it('инструменты, параметры и переменные из текста есть на самом деле', async () => {
    await setLang(lang);
    const words = [...prose.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    const options = new Set([...GLOBAL, 'version', ...runnable().flatMap((x) => optionsOf(x).flatMap((o) => [o.name, `no-${o.name}`]))]);
    // Эти слова понимает не Listo, а Chromium внутри него
    const chromium = ['log-level', 'ozone-platform'];
    const wrong = words.flatMap((w) => [...w.matchAll(/(?:^|\s)--([a-z][a-z-]*)/g)].map((m) => m[1]!)).filter((o) => !options.has(o) && !chromium.includes(o));
    expect(wrong).toEqual([]);
    const secrets = runnable().flatMap((x) => optionsOf(x)).filter((o) => o.field.t === 'password').map((o) => `LISTO_${o.name.toUpperCase().replaceAll('-', '_')}`);
    for (const w of prose.match(/LISTO_[A-Z_]+/g) ?? []) expect([...secrets, 'LISTO_LANG', 'LISTO_PASSWORD'], w).toContain(w);
  });

  it('названо, сколько инструментов работает без окна и какие без него не могут', async () => {
    await setLang(lang);
    const own = TOOLS.filter((x) => !runnable().includes(x));
    expect(prose).toContain(lang === 'ru' ? `${runnable().length} инструмента из ${TOOLS.length}` : `${runnable().length} of the ${TOOLS.length} tools`);
    for (const x of own) expect(prose, x.id).toContain(lang === 'ru' ? `«${t(x.title)}»` : `“${t(x.title)}”`);
  });
});
