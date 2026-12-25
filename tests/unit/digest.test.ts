import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx } from '@/core/env';
import { digest, type Digest } from '@/core/ops/digest';
import { sentenceSpans, stem, tokens } from '@/core/sentences';
import { cite, relevant, weigh } from '@/services/ollama';
import { makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);
const cut = (s: string) => sentenceSpans(s).map(([a, b]) => s.slice(a, b));

describe('предложения', () => {
  it('сокращения, инициалы и номера пунктов не рвут предложение', () => {
    expect(cut('1. Предмет договора. ООО «Лист», г. Тверь, ул. Садовая, д. 5, в лице А. Б. Петрова. В 2026 г. Поставщик открыл склад.')).toEqual([
      '1. Предмет договора.', 'ООО «Лист», г. Тверь, ул. Садовая, д. 5, в лице А. Б. Петрова.', 'В 2026 г. Поставщик открыл склад.',
    ]);
    expect(cut('Mr. Reed paid $4.50 at 5 p.m. The shop, i.e. the bindery, was open. See No. 18.')).toEqual(['Mr. Reed paid $4.50 at 5 p.m.', 'The shop, i.e. the bindery, was open.', 'See No. 18.']);
    expect(cut('Правда?! Да… наверное. «Хорошо.» Он ушёл.')).toEqual(['Правда?!', 'Да… наверное.', '«Хорошо.»', 'Он ушёл.']);
    expect(cut('花园属于每一个人。大门七点开放！')).toEqual(['花园属于每一个人。', '大门七点开放！']);
  });
  it('формы одного слова дают одну основу', () => {
    for (const list of [['договор', 'договора', 'договором', 'договоров'], ['поставка', 'поставки', 'поставку'], ['garden', 'gardens'], ['deliver', 'delivered', 'delivers']]) expect(new Set(list.map(stem)).size, list.join()).toBe(1);
    expect(tokens('и на 25 договор').map((w) => w.dull)).toEqual([true, true, true, false]);
  });
});

const TEXT = [
  ['# Отчёт о работе сада', 'Общественный сад на набережной открылся в 2019 году и сегодня объединяет сорок семей. Каждая семья ухаживает за своим участком и дважды в месяц помогает на общих грядках.', 'Погода весной была холодной.', 'Члены сада собрали 1 250 кг овощей, и половину урожая передали столовой для пожилых людей.'],
  ['# Деньги', 'Годовой взнос за участок составляет 4 000 руб. и вносится до 15 марта 2027 г.', 'Расходы сада на воду и инструменты выросли на 12%, потому что насос пришлось заменить.', 'Смета утверждается в течение 30 дней после общего собрания.'],
  ['# Выводы', 'Саду нужен новый насос и ещё десять участков: в очереди на участок в саду стоят семнадцать семей.', 'Общее собрание сада решило повысить взнос за участок и открыть запись весной.'],
];
const paper = () => makePdf({ pages: TEXT.length, text: () => [], draw: async (d, book) => {
  const font = await book.file('LiberationSans-Regular.ttf');
  const bold = await book.file('LiberationSans-Bold.ttf');
  TEXT.forEach((list, p) => {
    let y = 760;
    for (const s of list) {
      const head = s.startsWith('# ');
      const words = s.replace('# ', '').split(' ');
      const size = head ? 18 : 11;
      const lines = ['']; 
      for (const w of words) if ((head ? bold : font).widthOfTextAtSize(`${lines.at(-1)} ${w}`, size) > 460) lines.push(w); else lines[lines.length - 1] = `${lines.at(-1)} ${w}`.trim();
      for (const l of lines) d.getPage(p).drawText(l, { x: 60, y: (y -= size * 1.35), size, font: head ? bold : font });
      y -= size * 1.2;
    }
  });
} });

describe('кратко о документе', () => {
  let d: Digest;
  beforeAll(async () => { d = await digest(await paper(), ctx); });

  it('главное берёт дословно и помнит, где оно стоит', () => {
    expect(d.lang).toBe('ru');
    const all = TEXT.flat().join(' ');
    for (const p of d.picks) {
      expect(all).toContain(p.text);
      expect(p.spots.length).toBeGreaterThan(0);
      expect(p.spots.every((s) => s.page === p.page && s.w > 20 && s.h > 5)).toBe(true);
    }
    const top = d.picks.slice(0, 5).map((p) => p.text).join(' ');
    expect(top).toContain('открылся в 2019 году');
    expect(top).toContain('Саду нужен новый насос');
    expect(top).not.toContain('Погода весной');
  });
  it('в каждом разделе находит своё предложение', () => {
    expect(d.sections.map((s) => [s.title, s.page])).toEqual([['Отчёт о работе сада', 0], ['Деньги', 1], ['Выводы', 2]]);
    for (const s of d.sections) expect(d.extra[s.pick].page).toBe(s.page);
  });
  it('даты, суммы, сроки и проценты', () => {
    const by = (k: string) => d.facts.filter((f) => f.kind === k).map((f) => f.text);
    expect(by('money')).toEqual(['4 000 руб.']);
    expect(by('date')).toEqual(['15 марта 2027 г.']);
    expect(by('percent')).toEqual(['12%']);
    expect(by('term')).toEqual(['30 дней']);
    const f = d.facts.find((x) => x.kind === 'money')!;
    expect(f.before).toBe('Годовой взнос за участок составляет ');
    expect(f.page).toBe(1);
  });
  it('ключевые слова: темы, а не служебные слова', () => {
    const words = d.terms.map((x) => x.text.toLowerCase());
    expect(words.some((w) => w.startsWith('сад'))).toBe(true);
    expect(words.some((w) => /участ/.test(w))).toBe(true);
    for (const w of words) expect(['и', 'на', 'году', 'который']).not.toContain(w);
  });
  it('скан без текста говорит, что делать', async () => {
    await expect(digest(await makePdf({ pages: 1, text: () => [] }), ctx)).rejects.toMatchObject({ code: 'no-text' });
  });
  it('большая книга разбирается за секунды', async () => {
    const words = 'сад участок вода насос урожай грядка семья собрание взнос теплица инструмент компост рассада калитка сосед река погода смета заявка правило'.split(' ');
    const say = (n: number) => Array.from({ length: 9 }, (_, i) => words[(n * 7 + i * i * 3 + (n % 5) * i) % words.length]).join(' ');
    const f = await makePdf({ pages: 220, text: (p) => Array.from({ length: 34 }, (_, i) => `${say(p * 34 + i).replace(/^./, (c) => c.toUpperCase())}.`) });
    const t = performance.now();
    const r = await digest(f, ctx);
    expect(r.words).toBeGreaterThan(60_000);
    expect(r.picks.length).toBeGreaterThan(5);
    expect(performance.now() - t).toBeLessThan(15_000);
  }, 40_000);
});

describe('ссылки и отрывки для модели', () => {
  const pages = ['Поставщик передаёт бумагу и картон. Договор № 3.1.', 'Пеня за просрочку поставки составляет 0,1% в день.', 'Договор действует до конца года.'];
  const d = { lang: 'ru', pages, picks: [], extra: [] } as unknown as Digest;

  it('неверная страница исправляется, выдуманная исчезает, забытая появляется', () => {
    expect(cite('Пеня за просрочку поставки составляет 0,1% в день [p3].', d)).toBe('Пеня за просрочку поставки составляет 0,1% в день [p2].');
    expect(cite('Покупатель живёт в Африке и любит жирафов [p2].', d)).toBe('Покупатель живёт в Африке и любит жирафов.');
    expect(cite('Пеня за просрочку поставки составляет 0,1% в день.', d)).toBe('Пеня за просрочку поставки составляет 0,1% в день. [p2]');
    expect(cite('- - Договор действует до конца года [стр. 3]', d)).toBe('- Договор действует до конца года [p3]');
  });
  it('пересказ на другом языке сверить нельзя: страницу оставляем, если она есть в документе', () => {
    expect(cite('The penalty for late delivery is 0.1% a day [p2]. The contract is valid until the end of the year [p9].', d)).toBe('The penalty for late delivery is 0.1% a day [p2]. The contract is valid until the end of the year.');
  });
  it('просто номер в скобках считается страницей, если это не сноска самого документа', () => {
    expect(cite('Пеня за просрочку поставки составляет 0,1% в день [2].', d)).toBe('Пеня за просрочку поставки составляет 0,1% в день [p2].');
    expect(cite('Пеня за просрочку поставки составляет 0,1% в день [1, 3].', d)).toBe('Пеня за просрочку поставки составляет 0,1% в день [p2].');
    expect(cite('Смотрите [1](https://example.com) и пункт [44].', d)).toBe('Смотрите [1](https://example.com) и пункт [44].');
    const paper = { ...d, pages: [...pages, 'Метод описан в работе [2] и проверен позже [5].'] } as unknown as Digest;
    expect(cite('Метод описан в работе [2].', paper)).toContain('работе [2]');
  });
  it('в большом документе находит нужные абзацы и не переполняет модель', () => {
    const all = Array.from({ length: 300 }, (_, i) => ({ page: i + 1, text: i === 211 ? 'Пеня за просрочку составляет одну десятую процента.' : `Обычный абзац о бумаге, картоне и краске, номер ${i}. `.repeat(6), weight: 0 })).map((x) => ({ ...x, weight: weigh(x.text) }));
    const got = relevant(all, 'Какая пеня за просрочку?', d);
    expect(got.map((x) => x.page)).toContain(212);
    expect(got.reduce((s, x) => s + x.weight, 0)).toBeLessThan(4400);
  });
});
