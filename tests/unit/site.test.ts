import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTHOR } from '@/author';
import { READING } from '@/landing/reading';
import { fill, forSearch } from '@/landing/static';

const html = readFileSync('index.html', 'utf8').replace(/\r\n/g, '\n');
const site = { version: '9.8.7', repo: 'someone/listo', url: 'https://example.com/listo' };

describe('страница сайта', () => {
  it.each(['en', 'ru'] as const)('%s: все места заполнены, а для поисковиков есть описание программы и автор', (lang) => {
    const page = fill(html, site, lang);
    expect(page).not.toMatch(/\{\{|\[\[|\]\]|<!--\/?(ru|url|repo|no-repo|linkedin)-->/);
    const about = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(page)![1]!);
    expect(about).toMatchObject({ name: 'Listo', url: lang === 'ru' ? 'https://example.com/listo/ru/' : 'https://example.com/listo/', softwareVersion: '9.8.7', author: { name: AUTHOR.name, url: AUTHOR.github } });
    expect(page).toContain(`<meta name="author" content="${AUTHOR.name}" />`);
    expect(page).toContain(lang === 'ru' ? 'Автор Listo' : 'The author of Listo');
    expect(page).toContain(`href="${AUTHOR.github}" rel="me noopener">GitHub</a>`);
    // Пока адреса LinkedIn нет, нет и пустой ссылки на него
    expect(page.includes('>LinkedIn</a>')).toBe(!!AUTHOR.linkedin);
    expect(about.author.sameAs).toBe(AUTHOR.linkedin || undefined);
  });

  it.each(['en', 'ru'] as const)('%s: лист для маркера разбит на предложения, и всё, что обещано, на нём отмечено', (lang) => {
    const page = fill(html, site, lang);
    const sheet = /<div[^>]*id="read-sheet"[^>]*>([\s\S]*?)<\/div>/.exec(page)![1]!;
    expect(sheet.match(/role="option"/g)).toHaveLength(7);
    const words = [...sheet.matchAll(/<i([^>]*)>([^<]*)<\/i>/g)];
    for (const [text, look] of Object.entries(READING[lang].marks)) {
      const by = look.startsWith('#') ? `--mark:${look}` : `class="${look}"`;
      expect(words.filter((w) => w[1]!.replace(/: /g, ':').includes(by)).map((w) => w[2]).join('').replace(/&nbsp;| /g, ' ')).toContain(text);
    }
    expect(Object.keys(READING[lang].marks)).toContain(READING[lang].about);
  });

  it('без адреса сайта и репозитория ссылок на них нет', () => {
    const page = fill(html, { version: '9.8.7' }, 'en');
    expect(page).not.toMatch(/ld\+json|rel="canonical"|<!--\/?(ru|url|repo|no-repo|linkedin)-->/);
    expect(page).not.toMatch(/github\.com\/[^"/]+\/listo/i);
  });

  it('карта сайта знает обе страницы, а robots.txt есть только в корне домена', () => {
    const own = forSearch('https://example.com');
    expect([...own['sitemap.xml']!.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])).toEqual(['https://example.com/', 'https://example.com/ru/']);
    expect(own['sitemap.xml']!.match(/hreflang="ru" href="https:\/\/example\.com\/ru\/"/g)).toHaveLength(2);
    expect(own['robots.txt']).toContain('Sitemap: https://example.com/sitemap.xml');
    const folder = forSearch('https://example.com/listo/');
    expect(folder['sitemap.xml']).toContain('<loc>https://example.com/listo/ru/</loc>');
    expect(folder).not.toHaveProperty(['robots.txt']);
  });

  it('адреса автора настоящие', () => {
    expect(AUTHOR.github).toMatch(/^https:\/\/github\.com\/[\w-]+$/);
    if (AUTHOR.linkedin) expect(AUTHOR.linkedin).toMatch(/^https:\/\/(?:(?:www|[a-z]{2})\.)?linkedin\.com\/in\/[^/?#\s]+\/?$/);
  });
});
