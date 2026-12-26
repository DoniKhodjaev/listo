import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTHOR } from '@/author';
import { fill } from '@/landing/static';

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

  it('без адреса сайта и репозитория ссылок на них нет', () => {
    const page = fill(html, { version: '9.8.7' }, 'en');
    expect(page).not.toMatch(/ld\+json|rel="canonical"|<!--\/?(ru|url|repo|no-repo|linkedin)-->/);
    expect(page).not.toMatch(/github\.com\/[^"/]+\/listo/i);
  });

  it('адреса автора настоящие', () => {
    expect(AUTHOR.github).toMatch(/^https:\/\/github\.com\/[\w-]+$/);
    if (AUTHOR.linkedin) expect(AUTHOR.linkedin).toMatch(/^https:\/\/(www\.)?linkedin\.com\/in\/[^/?#\s]+\/?$/);
  });
});
