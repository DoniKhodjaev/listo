import { degrees, rgb } from '@cantoo/pdf-lib';
import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { env, silentCtx as ctx, type PdfFile, type Raster } from '@/core/env';
import { newPdf, placeForm, savePdf } from '@/core/doc';
import { matchFamily } from '@/core/fonts';
import { pageLines, pageWords, type Word } from '@/core/layout';
import { Painter } from '@/core/painter';
import { withPdfium, type Box, type Erase } from '@/core/pdfium';
import { scanned } from '@/core/scanned';
import { bake } from '@/core/ops/bake';
import { toDocx, toHtml, toPptx } from '@/core/ops/convert-out';
import { findReplace } from '@/core/ops/decorate';
import { mailMerge } from '@/core/ops/forms';
import { addWordsLayer, wordsFromGlyphs } from '@/core/ops/text';
import { toCsv } from '@/core/table';
import { inspect, makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

const [W, H] = [595.28, 841.89];
/** Бумага серая и тёплая: белая заплатка на ней видна сразу */
const PAPER = [230, 224, 212];

/** Договор обычным набором: строки стоят тесно, под одной из них линейка таблицы */
const contract = (face: 'Serif' | 'Sans' = 'Serif') => makePdf({
  pages: 1,
  text: () => [],
  draw: async (doc, book) => {
    const page = doc.getPage(0);
    const [plain, bold] = [await book.file(`Liberation${face}-Regular.ttf`), await book.file(`Liberation${face}-Bold.ttf`)];
    const put = (text: string, x: number, y: number, size = 11, font = plain) => page.drawText(text, { x, y, size, font });
    put('Договор поставки', 230, 760, 16, bold);
    ['ООО «Мастерская» в лице директора Петровой Анны Сергеевны,', 'действующей на основании Устава, с одной стороны, и гражданин', 'Орлов Михаил Юрьевич, с другой стороны, заключили этот договор', 'о том, что первая сторона передаёт товар, а вторая платит.']
      .forEach((text, i) => put(text, 60, 720 - i * 13.2));
    put('Доставка', 66, 640);
    put('8 000', 320, 640);
    put('Упаковка', 66, 620);
    put('2 500', 320, 620);
    put('Поставка до 15 марта 2025 года, оплата после приёмки.', 60, 590);
    for (const y of [654, 634.5, 614.5]) page.drawLine({ start: { x: 60, y }, end: { x: 400, y }, thickness: 0.8, color: rgb(0, 0, 0) });
    for (const x of [60, 310, 400]) page.drawLine({ start: { x, y: 654 }, end: { x, y: 614.5 }, thickness: 0.8, color: rgb(0, 0, 0) });
  },
});

/**
 * Лист после сканера и распознавания: буквы нарисованы на снимке, слова лежат поверх невидимо, их размер угадан примерно.
 * Сканер кладёт снимок прямо на лист, а «Сделать как скан» прячет его внутрь формы.
 */
async function scan(src: PdfFile, how: 'page' | 'form' = 'page', dpi = 200): Promise<PdfFile> {
  const { shot, words } = await withPdfium(src, (d) => ({ shot: d.render(0, dpi / 72), words: wordsFromGlyphs(d.glyphs(0)) }));
  shot.data.forEach((v, i) => { if (i % 4 < 3) shot.data[i] = (v * PAPER[i % 4]) / 255; });
  const doc = await newPdf();
  const page = doc.addPage([W, H]);
  const img = await doc.embedJpg(await env().encodeImage(shot, 'image/jpeg', 0.9));
  if (how === 'page') page.drawImage(img, { x: 0, y: 0, width: W, height: H });
  else placeForm(page, new Painter(doc, W, H).image(img, 0, 0, W, H).toForm(), { x: 0, y: 0, w: W, h: H });
  await addWordsLayer(doc, page, words.map((w) => ({ ...w, size: w.size! * 1.12 })));
  return { name: 'скан.pdf', bytes: await savePdf(doc) };
}

/** Слово со страницы и то, как оно выглядит */
const look = (file: PdfFile, start: string) => withPdfium(file, async (d) => {
  const word = pageLines(d.glyphs(0)).flatMap((l) => l.words).find((w) => w.text.startsWith(start))!;
  const { words: [now], patches } = (await scanned(d, 0)).see([word]);
  return { word, ...now, patches };
});
const wiped = (file: PdfFile, erase: Erase) => bake(file, { objects: [], erase: { 0: erase }, assets: {} }, ctx);
const shoot = (bytes: Uint8Array, erase?: Erase) => withPdfium({ name: 'x', bytes }, (d) => d.render(0, 2, { erase }));
/** Наибольшее отличие цвета внутри рамки от того, что вернёт to */
function worst(r: Raster, b: Box, to: (i: number) => ArrayLike<number>): number {
  let most = 0;
  for (let y = Math.ceil(b.y * 2); y < (b.y + b.h) * 2; y++) for (let x = Math.ceil(b.x * 2); x < (b.x + b.w) * 2; x++) {
    const i = (y * r.width + x) * 4;
    const must = to(i);
    for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(r.data[i + k] - must[k]));
  }
  return most;
}

describe('текст на снимке', () => {
  it('шрифт, размер, толщина и цвет берутся с самого снимка', async () => {
    const file = await scan(await contract());
    const plain = await look(file, 'Петровой');
    expect(plain.word).toMatchObject({ hidden: true, font: 'GlyphLessFont' });
    expect(plain).toMatchObject({ font: 'times', bold: false });
    expect(Math.abs(plain.size - 11)).toBeLessThan(0.25);
    for (const k of [1, 3, 5]) expect(parseInt(plain.color.slice(k, k + 2), 16)).toBeLessThan(80);
    // В коротком слове мерить нечего: размер такой же, как у соседей
    expect((await look(file, 'о')).size).toBe(plain.size);
    const title = await look(file, 'Договор');
    expect(title).toMatchObject({ font: 'times', bold: true });
    expect(Math.abs(title.size - 16)).toBeLessThan(0.4);
  });

  it.each(['page', 'form'] as const)('старые буквы закрывает бумага, соседние целы (%s)', async (how) => {
    const file = await scan(await contract(), how);
    const { word, patches } = await look(file, 'Петровой');
    const out = await wiped(file, { scan: patches });
    const [before, after] = [await shoot(file.bytes), await shoot(out)];
    const old = { x: word.x - 1, y: word.by - 9.5, w: word.w + 2, h: 12.2 };
    expect(worst(before, old, () => PAPER)).toBeGreaterThan(120);
    expect(worst(after, old, () => PAPER)).toBeLessThan(14);
    // Соседние слова и строки ни на точку не изменились
    const same = (b: Box) => worst(after, b, (i) => before.data.subarray(i, i + 3));
    expect(same({ x: 50, y: 60, w: word.x - 52, h: 180 })).toBe(0);
    expect(same({ x: word.x + word.w + 2, y: 60, w: 250, h: 180 })).toBe(0);
    expect(same({ x: 50, y: word.by + 4, w: 400, h: 100 })).toBe(0);
    // На экране то же, что и в файле, а сам снимок не пережат
    expect(Buffer.compare(Buffer.from((await shoot(file.bytes, { scan: patches })).data), Buffer.from(after.data))).toBe(0);
    expect(Math.abs(out.length - file.bytes.length)).toBeLessThan(2000);
    expect((await inspect(out)).ok).toBe(true);
  });

  it('из невидимого слоя уходит только взятое слово', async () => {
    const file = await scan(await contract());
    const { patches } = await look(file, 'Петровой');
    const text = (await inspect(await wiped(file, { scan: patches }))).text[0];
    expect(text).not.toContain('Петровой');
    for (const w of ['директора', 'Анны', 'основании', 'Доставка']) expect(text).toContain(w);
  });

  it('линейки таблицы вокруг слова остаются', async () => {
    const file = await scan(await contract());
    const { word, patches } = await look(file, 'Доставка');
    const [before, after] = [await shoot(file.bytes), await shoot(await wiped(file, { scan: patches }))];
    expect(worst(after, { x: word.x, y: word.by - 8, w: word.w, h: 9 }, () => PAPER)).toBeLessThan(14);
    const rules: Box[] = [{ x: 55, y: H - 636, w: 80, h: 3 }, { x: 55, y: H - 655.5, w: 80, h: 3 }, { x: 58.5, y: H - 652, w: 3, h: 34 }];
    for (const b of rules) expect(worst(after, b, (i) => before.data.subarray(i, i + 3))).toBeLessThan(40);
  });

  it('линейка сбоку остаётся целой, даже если слово стоит к ней вплотную', async () => {
    let end = 0;
    const file = await scan(await makePdf({
      pages: 1,
      text: () => [],
      draw: async (doc, book) => {
        const page = doc.getPage(0);
        const font = await book.file('LiberationSerif-Regular.ttf');
        end = 101.2 + font.widthOfTextAtSize('Картон', 11) + 0.8;
        for (const [i, text] of ['Бумага для печати', 'Картон', 'Плёнка для обложек'].entries()) page.drawText(text, { x: 101.2, y: 640 - i * 14, size: 11, font });
        for (const x of [100, end]) page.drawLine({ start: { x, y: x === end ? 637 : 660 }, end: { x, y: x === end ? 623 : 600 }, thickness: 0.8, color: rgb(0, 0, 0) });
      },
    }));
    const { word, patches } = await look(file, 'Картон');
    const [before, after] = [await shoot(file.bytes), await shoot(await wiped(file, { scan: patches }))];
    expect(worst(after, { x: word.x + 1, y: word.by - 8, w: word.w - 2, h: 9 }, () => PAPER)).toBeLessThan(14);
    for (const x of [100, end]) expect(worst(after, { x: x - 0.4, y: H - 636, w: 0.8, h: 12 }, (i) => before.data.subarray(i, i + 3)), `линейка у ${Math.round(x)}`).toBeLessThan(40);
  });

  it('слово, стоящее боком, тоже закрывается целиком', async () => {
    const src = await makePdf({
      pages: 1,
      text: () => ['Обычная строка текста на листе'],
      draw: async (doc, book) => doc.getPage(0).drawText('Приложение', { x: 300, y: 300, size: 12, font: await book.file('LiberationSerif-Regular.ttf'), rotate: degrees(90) }),
    });
    const file = await scan(src);
    const word = await withPdfium(file, (d) => pageWords(d.glyphs(0)).find((w) => w.text === 'Приложение')!);
    expect(word.angle).toBeCloseTo(270, 0);
    const { words: [now], patches } = await withPdfium(file, async (d) => (await scanned(d, 0)).see([word]));
    expect(Math.abs(now.size - 12)).toBeLessThan(0.7);
    const out = await wiped(file, { scan: patches });
    const old = { x: 290, y: H - 300 - 62, w: 14, h: 62 };
    expect(worst(await shoot(file.bytes), old, () => PAPER)).toBeGreaterThan(120);
    expect(worst(await shoot(out), old, () => PAPER)).toBeLessThan(14);
    expect((await inspect(out)).text[0]).not.toContain('Приложение');
  });

  it('надпись, которую уже исправили и сохранили, соседняя правка не закрывает', async () => {
    const file = await scan(await contract());
    const [one, two] = [await look(file, 'директора'), await look(file, 'Петровой')];
    const text = { id: 'a', page: 0, kind: 'text' as const, text: 'руководителя', font: one.font, size: one.size, color: one.color, align: 'left' as const, leading: 1.2, x: one.word.x, y: one.word.by - 10, w: 90, h: 13 };
    const put = (scan: Erase['scan']) => bake(file, { objects: [text], erase: { 0: { scan } }, assets: {} }, ctx);
    const first = { name: 'b.pdf', bytes: await put(one.patches) };
    const own = await withPdfium(first, (d) => d.find(0, 'руководителя')[0].boxes[0]);
    expect(own.x + own.w, 'новое слово длиннее и заходит на соседнее').toBeGreaterThan(two.word.x + 4);
    // Две правки подряд с сохранением между ними дают то же, что две сразу
    const last = await wiped(first, { scan: (await look(first, 'Петровой')).patches });
    const [step, once] = [await shoot(last), await shoot(await put([...one.patches, ...two.patches]))];
    expect(worst(step, { x: 50, y: own.y - 4, w: 480, h: own.h + 8 }, (i) => once.data.subarray(i, i + 3)), 'разница только в оттенке бумаги').toBeLessThan(12);
    const words = (await inspect(last)).text[0];
    expect(words).toContain('руководителя');
    expect(words).not.toContain('Петровой');
  });

  describe('замена слов', () => {
    const swap = async (file: PdfFile, find: string, replace: string, wholeWord = true) => (await findReplace(file, { find, replace, matchCase: true, wholeWord }))[0].bytes;
    const words = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => pageLines(d.glyphs(0)).flatMap((l) => l.words));
    const style = (w: Word) => [matchFamily(w.font, w), w.bold, w.hidden];
    /** Строка, в которой стоит слово */
    const row = async (bytes: Uint8Array, start: string) => {
      const all = await words(bytes);
      const { by } = all.find((w) => w.text.startsWith(start))!;
      return all.filter((w) => Math.abs(w.by - by) < 3).sort((a, b) => a.x - b.x);
    };

    it('новое слово тем же шрифтом и на том же месте, старого не видно', async () => {
      const file = await scan(await contract());
      const out = await swap(file, 'Петровой', 'Ивановой');
      const { text, ok } = await inspect(out);
      expect(ok).toBe(true);
      expect(text[0]).toContain('Ивановой');
      expect(text[0]).not.toContain('Петровой');
      const old = (await words(file.bytes)).find((w) => w.text === 'Петровой')!;
      const fresh = (await words(out)).find((w) => w.text === 'Ивановой')!;
      expect(style(fresh)).toEqual(['times', false, undefined]);
      expect(Math.abs(fresh.size - 11)).toBeLessThan(0.25);
      expect(Math.abs(fresh.by - old.by)).toBeLessThan(0.5);
      // Под новыми буквами чистый лист
      expect(worst(await shoot(out), { x: old.x - 1, y: old.by + 0.8, w: old.w + 2, h: 2 }, () => PAPER)).toBeLessThan(14);
    });

    it('число той же ширины меняется, а соседи остаются на снимке', async () => {
      const file = await scan(await contract());
      const out = await swap(file, '2025', '2026');
      const [year, next] = [(await words(file.bytes)).find((w) => w.text === '2025')!, (await words(file.bytes)).find((w) => w.text === 'года,')!];
      const [before, after] = [await shoot(file.bytes), await shoot(out)];
      // Полоска бумаги доходит до середины промежутка, и её оттенок на пару ступеней другой
      const same = (b: Box) => worst(after, b, (i) => before.data.subarray(i, i + 3));
      expect(same({ x: 50, y: year.by - 12, w: year.x - 51.5, h: 16 })).toBeLessThan(6);
      expect(same({ x: next.x - 0.5, y: year.by - 12, w: 250, h: 16 })).toBeLessThan(6);
      expect((await row(out, '2026')).map((w) => w.text).join(' ')).toBe('Поставка до 15 марта 2026 года, оплата после приёмки.');
      expect((await words(out)).filter((w) => !w.hidden).map((w) => w.text)).toEqual(['2026']);
    });

    it.each([['мая', 'короче'], ['сентября', 'длиннее']])('остаток строки идёт следом за словом «%s»: оно %s прежнего', async (to) => {
      const file = await scan(await contract());
      const was = await row(file.bytes, 'Поставка');
      const out = await swap(file, 'марта', to);
      const now = await row(out, 'Поставка');
      expect(now.map((w) => w.text).join(' ')).toBe(`Поставка до 15 ${to} 2025 года, оплата после приёмки.`);
      for (const [i, w] of now.entries()) if (i) expect(w.x - now[i - 1].x - now[i - 1].w, w.text).toBeGreaterThan(1);
      for (const w of now.slice(3)) expect(style(w)).toEqual(['times', false, undefined]);
      // За новым концом строки старого конца не видно
      const [end, old] = [now, was].map((l) => l.at(-1)!.x + l.at(-1)!.w);
      if (old > end + 2) expect(worst(await shoot(out), { x: end + 1.5, y: now[0].by - 9, w: old - end, h: 12 }, () => PAPER)).toBeLessThan(14);
    });

    it('часть слова меняется вместе со всем словом', async () => {
      const file = await scan(await contract());
      const out = await swap(file, 'Петров', 'Иванов', false);
      expect((await words(out)).map((w) => w.text)).toContain('Ивановой');
      expect((await inspect(out)).text[0]).not.toContain('Петр');
    });

    it('рассылка по отсканированному бланку', async () => {
      const file = await scan(await makePdf({ pages: 1, text: () => ['Кому: {{ФИО}}, город {{Город}}'] }));
      const table = { name: 'д.csv', bytes: new TextEncoder().encode(toCsv([['ФИО', 'Город'], ['Орлова Анна', 'Тверь'], ['Петров Иван', 'Самара']])) };
      const out = await mailMerge(file, { table, fileName: '{ФИО}', output: 'files', flatten: false }, ctx);
      expect(out).toHaveLength(2);
      for (const [i, must] of ['Кому: Орлова Анна, город Тверь', 'Кому: Петров Иван, город Самара'].entries()) {
        expect((await row(out[i].bytes, 'Кому')).map((w) => w.text).join(' ')).toBe(must);
        const name = (await words(out[i].bytes)).find((w) => w.text === must.split(' ')[1])!;
        expect(style(name)).toEqual(['times', false, undefined]);
      }
    });
  });

  it('жирный заголовок узнаётся и на мутном снимке, а слово из одних заглавных жирным не становится', async () => {
    const file = await scan(await contract('Sans'), 'page', 120);
    const { words } = await withPdfium(file, async (d) => (await scanned(d, 0)).see(pageWords(d.glyphs(0))));
    expect(words.filter((w) => w.bold).map((w) => [w.text, w.font, w.size])).toEqual([['Договор', 'arial', 16], ['поставки', 'arial', 16]]);
  });

  it('если под невидимым словом ничего не нарисовано, оно чёрное, а не цвета бумаги', async () => {
    const words = await withPdfium(await contract(), (d) => wordsFromGlyphs(d.glyphs(0)));
    const doc = await newPdf();
    await addWordsLayer(doc, doc.addPage([W, H]), words);
    const now = await look({ name: 'x', bytes: await savePdf(doc) }, 'Петровой');
    expect(now).toMatchObject({ color: '#000000', bold: false, font: 'times' });
    expect(Math.abs(now.size - 11)).toBeLessThan(0.4);
  });

  it('в Word скан выходит своим шрифтом и размером, а заголовок жирным', async () => {
    const [r] = await toDocx(await scan(await contract()), { pictures: false, dropRunning: false, pageBreaks: false }, ctx);
    const xml = strFromU8(unzipSync(r.bytes)['word/document.xml']);
    expect([...new Set([...xml.matchAll(/w:ascii="([^"]+)"/g)].map((m) => m[1]))]).toEqual(['Times New Roman']);
    const run = (text: string) => xml.match(/<w:r>.*?<\/w:r>/g)!.find((x) => x.includes(text))!;
    expect(run('Договор поставки')).toMatch(/<w:b\/>.*<w:sz w:val="32"\/>/);
    expect(run('Мастерская')).toContain('<w:sz w:val="22"/>');
    expect(run('Мастерская')).not.toContain('<w:b/>');
  });

  it.each(['HTML', 'PowerPoint'])('в %s буквы скана не двоятся: под живым текстом чистая бумага', async (to) => {
    const file = await scan(await contract());
    const { word } = await look(file, 'Петровой');
    let picture: Uint8Array;
    if (to === 'HTML') {
      const [r] = await toHtml(file, { mode: 'exact', pictures: true, dropRunning: false }, ctx);
      const html = new TextDecoder().decode(r.bytes);
      picture = Buffer.from(html.match(/background-image:url\(data:image\/\w+;base64,([^)]+)\)/)![1], 'base64');
      expect(html.match(/<span[^>]*>[^<]*Петровой/)![0]).toMatch(/Times New Roman/);
    } else {
      const [r] = await toPptx(file, { editable: true, dpi: 144 }, ctx);
      const zip = unzipSync(r.bytes);
      picture = zip[Object.keys(zip).find((n) => /^ppt\/media\/.+\.(png|jpe?g)$/.test(n))!];
      expect(strFromU8(zip['ppt/slides/slide1.xml'])).toContain('typeface="Times New Roman"');
    }
    const back = await env().decodeImage(picture);
    expect(back.width).toBe(Math.round(W * 2));
    expect(worst(back, { x: word.x - 1, y: word.by - 9.5, w: word.w + 2, h: 12.2 }, () => PAPER)).toBeLessThan(24);
    // Линейки таблицы на снимке остались
    expect(worst(back, { x: 70, y: H - 636, w: 80, h: 3 }, () => PAPER)).toBeGreaterThan(120);
  });
});
