import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { humanSize } from '@/core/pages';
import { setLang } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { MT_FROM, MT_TO } from '@/services/mt-langs';
import { BLENDS } from '@/tools/blends';
import { TOOLS } from '@/tools/registry';

const read = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ');
const pictures = TOOLS.filter((x) => x.group === 'image').length;
const blends = BLENDS.flatMap((g) => g.options).length;

/** Числа стоят и в тексте, и на картинке docs/img/highlights. Если проверка упала, поправьте README и снимите картинку заново: npm run shots readme */
const NUMBERS = {
  'README.md': ['en', [`There are ${TOOLS.length} tools in all`, `${TOOLS.length} tools:`, `${TOOLS.length - pictures} for PDF and ${pictures} for images`, `${OCR_LANGS.length} languages for scans`, `in ${OCR_LANGS.length} languages`, `${MT_TO.length} translation languages`, `from ${MT_FROM.length} languages into ${MT_TO.length}`, `${blends} blend modes`]],
  'README.ru.md': ['ru', [`Всего в нём ${TOOLS.length} инструментов`, `${TOOLS.length} инструментов:`, `${TOOLS.length - pictures} для PDF и ${pictures} для картинок`, `${OCR_LANGS.length} языков для сканов`, `на ${OCR_LANGS.length} языках`, `${MT_TO.length} языков перевода`, `с ${MT_FROM.length} языков на ${MT_TO.length}`, `${blends} видов наложения`]],
} as const;

const DOCS = ['README', 'docs/ARCHITECTURE', 'docs/COMMAND-LINE', 'docs/CONTRIBUTING', 'docs/FEATURES', 'docs/HOSTING', 'docs/ROADMAP'].flatMap((x) => [`${x}.md`, `${x}.ru.md`]);
const prose = (f: string) => read(f).replace(/```[\s\S]*?```/g, '');
/** Якорь раздела, каким его делает GitHub */
const anchors = (f: string) => [...prose(f).matchAll(/^#{1,6} (.+)$/gm)].map((m) => m[1]!.replace(/[`*]/g, '').trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\- _]/gu, '').replace(/ /g, '-'));

describe('README', () => {
  it.each(Object.entries(NUMBERS))('%s: числа совпадают с программой', async (file, [lang, phrases]) => {
    const text = read(file);
    for (const p of phrases) expect(text, p).toContain(p);
    const scans = JSON.parse(read(`src/landing/chain.${lang}.json`)) as { before: number; after: number; words: number }[];
    await setLang(lang);
    const rows = scans.map((s) => `| ${humanSize(s.before)} | ${humanSize(s.after)} | ${s.words} |`.replace(/\u00a0/g, ' '));
    await setLang('ru');
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(text).toContain(row);
  });

  it.each([['README.md', 'How is Listo different?'], ['README.ru.md', 'Чем Listo отличается?']])('%s: рядом названы похожие программы и дата, на которую сравнивали', (file, title) => {
    const part = read(file).split(`\n### ${title}\n`)[1]!.split(/\n#{2,3} /)[0]!;
    for (const name of ['iLovePDF', 'Smallpdf', 'BentoPDF', 'KillerPDF', 'Stirling PDF', 'PDFgear']) expect(part, name).toContain(name);
    expect(part).toMatch(/28.*2026/);
  });

  it.each(DOCS)('%s: ссылки, якоря и картинки на месте', (file) => {
    const text = prose(file);
    const links = [...text.matchAll(/\]\(([^)\s]+)\)|(?:href|src|srcset)="([^"]+)"/g)].map((m) => m[1] ?? m[2]!);
    const broken = links.filter((l) => {
      // Issues, Releases и закрытая форма для уязвимостей живут рядом с файлами только на самом GitHub
      if (/^(https?:|mailto:)/.test(l) || /^(\.\.\/)+(issues|releases|security\/advisories\/new$)/.test(l)) return false;
      const [to = '', anchor] = l.split('#');
      const target = to ? path.join(path.dirname(file), to) : file;
      return !existsSync(target) || (anchor !== undefined && !anchors(target).includes(anchor));
    });
    expect(broken).toEqual([]);
  });
});
