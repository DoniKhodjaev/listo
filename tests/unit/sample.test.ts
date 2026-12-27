import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SAMPLES } from '@/app/samples';
import { personal } from '@/core/ops/decorate';
import { tongue } from '@/core/tongue';
import { LANGS, setLang } from '@/i18n';
import { READING } from '@/landing/reading';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);
afterEach(() => setLang('ru'));

const CODES = LANGS.map(([code]) => code);
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** «46 800,00», «3.601,40» и «683.00»: последние две цифры это копейки */
const cents = (s: string) => Number(s.replace(/\D/g, ''));

describe('договор-образец', () => {
  it.each(CODES)('одинаково устроен и сходится в суммах: %s', (code) => {
    const { title, html } = SAMPLES[code];
    expect(title).toContain('18');
    expect(html).toContain(`<h1 class="center">${title}</h1>`);
    expect([...html.matchAll(/<h2>(\d)\. /g)].map((m) => m[1])).toEqual(['1', '2', '3', '4', '5']);
    expect([...html.matchAll(/>(\d\.\d)\. /g)].map((m) => m[1])).toEqual(['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '4.1', '4.2']);
    const rows = [...html.matchAll(/<tr><td>(.*?)<\/td><td>(\d+) .*?<\/td><td>(.*?)<\/td><td>(.*?)<\/td><\/tr>/g)];
    expect(rows).toHaveLength(3);
    for (const [, , count, price, sum] of rows) expect(Number(count) * cents(price), price).toBe(cents(sum));
    const total = /<th><\/th><th><\/th><th>(.*?)<\/th>/.exec(html)![1];
    expect(rows.reduce((n, r) => n + cents(r[4]), 0)).toBe(cents(total));
    // Две подписи и два места для печати: их ищет сайт
    expect(html.match(/______________ \/ [^<]+/g)).toHaveLength(2);
    expect(tongue(plain(html))).toBe(code);
  });

  it.each(CODES)('имена и адреса придуманы, а данные в нём видны поиску: %s', async (code) => {
    await setLang(code);
    const text = plain(SAMPLES[code].html);
    expect(text).toMatch(/[a-z]+@example\.com/);
    for (const kind of ['phone', 'email', 'date']) expect(personal([kind]).flatMap((re) => text.match(re) ?? []), kind).not.toEqual([]);
  });

  it.each(CODES)('слова, которые отмечает сайт, в нём есть: %s', (code) => {
    const { marks, about, talk } = READING[code];
    const text = SAMPLES[code].html;
    expect(Object.keys(marks).filter((w) => !text.includes(w))).toEqual([]);
    expect(Object.values(marks)).toEqual(['#ffe066', '#ffc9de', 'underline']);
    expect(Object.keys(marks)).toContain(about);
    expect(talk[0]).toMatch(/0[.,]2/);
  });
});
