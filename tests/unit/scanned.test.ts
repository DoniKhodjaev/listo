import { degrees, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { env, silentCtx as ctx, type PdfFile, type Raster } from '@/core/env';
import { newPdf, placeForm, savePdf } from '@/core/doc';
import { pageLines, pageWords } from '@/core/layout';
import { Painter } from '@/core/painter';
import { withPdfium, type Box, type Erase } from '@/core/pdfium';
import { dice } from '@/core/scan/paper';
import { scanned, seenGlyphs } from '@/core/scanned';
import { bake } from '@/core/ops/bake';
import { toDocx, toHtml, toPptx } from '@/core/ops/convert-out';
import { findReplace } from '@/core/ops/decorate';
import { mailMerge } from '@/core/ops/forms';
import { addWordsLayer, wordsFromGlyphs } from '@/core/ops/text';
import { toCsv } from '@/core/table';
import { inspect, makePdf } from './fixtures';
import { installNodeEnv } from './node-env';
import { apart, snap, type Line, type Shot } from './snapped';

beforeAll(installNodeEnv);

const [W, H] = [595.28, 841.89];
/** Бумага серая и тёплая: белая заплатка на ней видна сразу */
const PAPER = [230, 224, 212];

/** Договор обычным набором: строки стоят тесно, под одной из них линейка таблицы. as — что в нём написано иначе. */
const contract = (face: 'Serif' | 'Sans' = 'Serif', as = (text: string) => text) => makePdf({
  pages: 1,
  text: () => [],
  draw: async (doc, book) => {
    const page = doc.getPage(0);
    const [plain, bold] = [await book.file(`Liberation${face}-Regular.ttf`), await book.file(`Liberation${face}-Bold.ttf`)];
    const put = (text: string, x: number, y: number, size = 11, font = plain) => page.drawText(as(text), { x, y, size, font });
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

/** Плохое фото листа: буквы размыты, свет к правому краю гаснет, сильное зерно */
const photo: NonNullable<Shot['put']> = async (doc, page, { width: w, height: h, data }) => {
  let own = Float32Array.from(data);
  for (let n = 0; n < 2; n++) own = own.map((_, i) => {
    const [x, y, c] = [(i >> 2) % w, Math.floor((i >> 2) / w), i & 3];
    let sum = 0;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) sum += own[(Math.max(0, Math.min(h - 1, y + v)) * w + Math.max(0, Math.min(w - 1, x + u))) * 4 + c];
    return sum / 9;
  });
  const next = dice(5);
  for (let p = 0; p < w * h; p++) {
    const [dim, grain] = [1 - (0.65 * (p % w)) / w, (next() + next() + next() + next() - 2) * 15];
    for (let c = 0; c < 3; c++) data[p * 4 + c] = own[p * 4 + c] * dim + grain;
  }
  page.drawImage(await doc.embedJpg(await env().encodeImage({ width: w, height: h, data }, 'image/jpeg', 0.8)), { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
};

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

  it.each([['сдвинуты', true], ['не сдвинуты', false]])('по ширине слов видно, сдвинуты ли друг к другу буквы в парах вроде «Ус»: %s', async (_, kern) => {
    const text = ['Генеральный директор Комаров Устин Егорович, действующий', 'на основании Устава, и гражданин Уваров Глеб Тарасович', 'заключили настоящее соглашение. Удержанный аванс Уварову', 'вернут до 15 марта 2027 г., а Комаров передаст товар.',
      'Товар хранится в городе Ташкенте на улице Тараса Шевченко.', 'Уполномоченная Удалова Галина Тарасовна подпишет акты,', 'Уваров получит копию. Глубина проверки: три года.', 'Адрес для писем: город Ташкент, улица Глинки, дом 7.'];
    for (const [name, font] of [['times', 'Serif-Regular'], ['arial', 'Sans-Regular']]) {
      const s = await withPdfium(await snap(text.map((t, i): Line => [t, 40, 84 + i * 14, 11, font, { kern }]), { tilt: 0.7 }), (d) => scanned(d, 0));
      expect([s.font, s.kern]).toEqual([name, kern]);
      for (const r of s.rows) expect(Math.abs(r.size - 11), r.was[0].text).toBeLessThan(0.12);
    }
  });

  it.each(['page', 'form'] as const)('старые буквы закрывает бумага, соседние целы (%s)', async (how) => {
    const file = await scan(await contract(), how);
    const { word, patches } = await look(file, 'Петровой');
    const out = await wiped(file, { scan: patches });
    const [before, after] = [await shoot(file.bytes), await shoot(out)];
    const old = { x: word.x - 1, y: word.by - 9.5, w: word.w + 2, h: 12.2 };
    expect(worst(before, old, () => PAPER)).toBeGreaterThan(120);
    expect(worst(after, old, () => PAPER)).toBeLessThan(14);
    // Снимок хранится квадратиками. Те, что задела бумага, записаны заново, и рядом с ней цвет бывает другим на ступень-другую.
    // Все остальные ни на точку не изменились.
    const same = (b: Box) => worst(after, b, (i) => before.data.subarray(i, i + 3));
    for (const [far, most] of [[2, 5], [9, 0]]) {
      expect(same({ x: 50, y: 60, w: word.x - far - 50, h: 180 }), `слева от слова дальше ${far}`).toBeLessThanOrEqual(most);
      expect(same({ x: word.x + word.w + far, y: 60, w: 250, h: 180 }), `справа от слова дальше ${far}`).toBeLessThanOrEqual(most);
      expect(same({ x: 50, y: word.by + far + 2, w: 400, h: 100 }), `ниже слова дальше ${far}`).toBeLessThanOrEqual(most);
    }
    // На экране то же, что и в файле, а сам снимок не пережат
    expect(Buffer.compare(Buffer.from((await shoot(file.bytes, { scan: patches })).data), Buffer.from(after.data))).toBe(0);
    expect(out.length - file.bytes.length).toBeLessThan(2000);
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

  it('на листе, снятом под углом, полоска слова тоже кончается у боковой линейки', async () => {
    const rules = [112, 250];
    const draw = (p: PDFPage) => { for (const x of [112, 250]) p.drawLine({ start: { x, y: 244 }, end: { x, y: 224 }, thickness: 0.4 }); };
    for (const tilt of [0, 4, -4]) {
      const file = await snap([['Ед.', 87, 70], ['Число', 118, 70], ['Дата', 221, 70], ['Цена', 256, 70], ['Договор составлен в двух экземплярах на русском языке', 60, 120]], { tilt, draw });
      const { patches } = await withPdfium(file, (d) => seenGlyphs(d, 0));
      expect(patches).toHaveLength(12);
      const [cos, sin] = [Math.cos((tilt * Math.PI) / 180), Math.sin((tilt * Math.PI) / 180)];
      for (const x of rules) for (const p of patches.slice(0, 4)) {
        // Где линейка проходит на высоте середины слова: лист повёрнут вокруг своей середины
        const down = (p.y + p.h / 2 - 150 - (x - 210) * sin) / cos;
        const at = (x - 210) * cos - down * sin + 210;
        expect(Math.max(p.x - at, at - p.x - p.w), `${tilt}°: линейка ${at.toFixed(1)}, слово ${p.x.toFixed(1)}–${(p.x + p.w).toFixed(1)}`).toBeGreaterThan(-0.7);
      }
    }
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
    /** Новые слова становятся частью снимка: живых букв поверх него нет */
    const drawn = async (bytes: Uint8Array) => expect((await words(bytes)).filter((w) => !w.hidden).map((w) => w.text)).toEqual([]);
    /** Насколько строка отличается от той же строки на листе, где новое слово стояло с самого начала: до замены и после */
    const asIf = async (file: PdfFile, out: Uint8Array, must: PdfFile, by: number, x = 50, w = 495) => {
      const [was, now, want] = await Promise.all([file.bytes, out, must.bytes].map((b) => shoot(b)));
      const line = { x, y: by - 10, w, h: 14 };
      return [apart(was, want, line, 2), apart(now, want, line, 2)];
    };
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
      await drawn(out);
      expect(Math.abs(fresh.x - old.x)).toBeLessThan(0.7);
      expect(Math.abs(fresh.by - old.by)).toBeLessThan(0.5);
      const [was, now] = await asIf(file, out, await scan(await contract('Serif', (t) => t.replace('Петровой', 'Ивановой'))), old.by);
      expect(now).toBeLessThan(was / 3);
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
      await drawn(out);
      const [was, now] = await asIf(file, out, await scan(await contract('Serif', (t) => t.replace('2025', '2026'))), year.by, year.x, year.w);
      // Меняется одна цифра из четырёх, поэтому и прежний лист отличается мало
      expect(now).toBeLessThan(was / 2);
    });

    it.each([['мая', 'короче'], ['сентября', 'длиннее']])('остаток строки идёт следом за словом «%s»: оно %s прежнего', async (to) => {
      const file = await scan(await contract());
      const was = await row(file.bytes, 'Поставка');
      const out = await swap(file, 'марта', to);
      const now = await row(out, 'Поставка');
      expect(now.map((w) => w.text).join(' ')).toBe(`Поставка до 15 ${to} 2025 года, оплата после приёмки.`);
      for (const [i, w] of now.entries()) if (i) expect(w.x - now[i - 1].x - now[i - 1].w, w.text).toBeGreaterThan(1);
      await drawn(out);
      const [far, near] = await asIf(file, out, await scan(await contract('Serif', (t) => t.replace('марта', to))), now[0].by);
      expect(near).toBeLessThan(far / 3);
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
        await drawn(out[i].bytes);
        const [was, now] = await asIf(file, out[i].bytes, await scan(await makePdf({ pages: 1, text: () => [must] })), (await row(file.bytes, 'Кому'))[0].by);
        expect(now).toBeLessThan(was / 3);
      }
    });

    it('рассылка говорит о невписанном у того документа, где это случилось', async () => {
      const file = await scan(await makePdf({ pages: 1, text: () => ['Кому: {{ФИО}}, город {{Город}}'] }));
      const table = { name: 'д.csv', bytes: new TextEncoder().encode(toCsv([['ФИО', 'Город', 'Лишнее'], ['Орлова Анна', 'Тверь', 'x'], ['王伟', 'Самара', 'y']])) };
      const all = (output: 'files' | 'single') => mailMerge(file, { table, fileName: '', output, flatten: false }, ctx);
      const skipped = 'не нашлось места для колонок: Лишнее';
      expect((await all('files')).map((x) => [x.note, x.warn])).toEqual([[skipped, undefined], [undefined, 'не удалось вписать: 1']]);
      expect((await all('single')).map((x) => [x.note, x.warn])).toEqual([[skipped, 'не удалось вписать: 1']]);
    });
  });

  it('жирный заголовок узнаётся и на мутном снимке, а слово из одних заглавных жирным не становится', async () => {
    const file = await scan(await contract('Sans'), 'page', 120);
    const { words } = await withPdfium(file, async (d) => (await scanned(d, 0)).see(pageWords(d.glyphs(0))));
    expect(words.filter((w) => w.bold).map((w) => [w.text, w.font, w.size])).toEqual([['Договор', 'arial', 16], ['поставки', 'arial', 16]]);
  });

  /** Все слова листа и то, как они выглядят */
  const seen = (file: PdfFile) => withPdfium(file, async (d) => (await scanned(d, 0)).see(pageWords(d.glyphs(0))).words);
  const light = (color: string) => [1, 3, 5].reduce((sum, k) => sum + parseInt(color.slice(k, k + 2), 16), 0) / 3;

  it.each([[28, 'Serif-Bold', true], [48, 'Sans-Bold', true], [48, 'Serif-Regular', false], [72, 'Sans-Bold', true]] as const)('у крупного заголовка место, размер, толщина и цвет такие же верные, как у текста: %s, %s', async (size, font, bold) => {
    const plain = font.replace('Bold', 'Regular');
    const all = await seen(await snap([
      ['Договор', 20, 90, size, font],
      ['Общество в лице директора Петровой Анны Сергеевны,', 50, 130, 11, plain],
      ['действующей на основании Устава.', 50, 144, 11, plain],
    ]));
    const [title, ...rest] = all;
    expect(title.text).toBe('Договор');
    expect(title.bold).toBe(bold);
    expect(Math.abs(title.size / size - 1), String(title.size)).toBeLessThan(0.02);
    expect(Math.abs(title.by - 90), String(title.by)).toBeLessThan(0.6);
    expect(light(title.color)).toBeLessThan(50);
    expect(rest.some((w) => w.bold)).toBe(false);
  });

  it('на тёмном зернистом фото жирными остаются только жирные слова, а краска не путается с бумагой', async () => {
    const file = await snap([
      ['1. Предмет договора', 30, 40, 11, 'Serif-Bold'],
      ['Поставщик обязуется передать в собственность Покупателя', 30, 64],
      ['офисную мебель, а Покупатель обязуется принять её и оплатить', 30, 78],
      ['в порядке, установленном договором. Наименование, цена', 30, 92],
      ['и количество товара указаны в приложении к договору.', 30, 106],
      ['2. Сумма и порядок расчётов', 30, 134, 11, 'Serif-Bold'],
      ['Оплата в течение пяти рабочих дней после приёмки товара', 30, 158],
      ['по банковским реквизитам, которые указаны в этом договоре.', 30, 172],
    ], { put: photo });
    const all = await seen(file);
    expect(all.filter((w) => w.bold).map((w) => w.text).join(' ')).toBe('1. Предмет договора 2. Сумма и порядок расчётов');
    // Справа бумага втрое темнее, чем слева, но буквы всюду темнее её
    for (const w of all) expect(light(w.color), w.text).toBeLessThan(110 * (1 - (0.55 * w.x) / 420));
  });

  it('белые буквы на тёмной полосе остаются белыми, и жирные среди них видны', async () => {
    const file = await scan(await makePdf({
      pages: 1,
      text: () => [],
      draw: async (doc, book) => {
        const page = doc.getPage(0);
        const [plain, bold] = [await book.file('LiberationSans-Regular.ttf'), await book.file('LiberationSans-Bold.ttf')];
        page.drawRectangle({ x: 60, y: 690, width: 440, height: 20, color: rgb(0.12, 0.23, 0.37) });
        for (const [text, x, font] of [['Наименование', 70, bold], ['Количество', 220, bold], ['примечание', 340, plain]] as const) page.drawText(text, { x, y: 696, size: 10, font, color: rgb(1, 1, 1) });
        ['Кресло офисное с подголовником', 'Стол письменный прямой, цвет дуб', 'Шкаф для документов, пять полок', 'Лампа настольная светодиодная'].forEach((text, i) => page.drawText(text, { x: 70, y: 670 - i * 18, size: 10, font: plain }));
      },
    }));
    const all = await seen(file);
    const [name, count, note, chair] = ['Наименование', 'Количество', 'примечание', 'Кресло'].map((t) => all.find((w) => w.text === t)!);
    expect([name, count, note, chair].map((w) => w.bold)).toEqual([true, true, false, false]);
    for (const w of [name, count, note]) expect(light(w.color), w.text).toBeGreaterThan(200);
    expect(light(chair.color)).toBeLessThan(80);
  });

  it('печать поверх слов и черта под словом жирными их не делают', async () => {
    const file = await snap([
      ['Поставщик обязуется передать в собственность Покупателя', 30, 60],
      ['офисную мебель, а Покупатель обязуется принять её и оплатить', 30, 80],
      ['в порядке, установленном договором. Наименование, цена', 30, 100],
      ['и количество товара указаны в приложении к договору.', 30, 120],
    ], {
      draw: (page) => {
        for (let i = 0; i < 9; i++) page.drawLine({ start: { x: 190 + i * 6, y: H - 128 }, end: { x: 200 + i * 6, y: H - 50 }, thickness: 1.6, color: rgb(0.24, 0.27, 0.72) });
        page.drawLine({ start: { x: 30, y: H - 62.4 }, end: { x: 82, y: H - 62.4 }, thickness: 0.8, color: rgb(0, 0, 0) });
      },
    });
    expect((await seen(file)).filter((w) => w.bold).map((w) => w.text)).toEqual([]);
  });

  describe('бланк, который заполнили по чертам', () => {
    const rows = [40, 70, 100, 130, 160, 190];
    const form = rows.flatMap((y): Line[] => [['Телефон', 50, y], ['916 123-45-67', 110, y], ['адрес', 200, y], ['Москва, Тверская, 5', 240, y]]);
    /** Черты разной толщины и на разной высоте. Пятая — пунктир, последняя проходит только под частью слов. */
    const draw = (page: PDFPage) => {
      const line = (y: number, from: number, to: number, thickness: number, dashArray?: number[]) => page.drawLine({ start: { x: from, y: 300 - y }, end: { x: to, y: 300 - y }, thickness, dashArray });
      for (const [from, to] of [[105, 190], [235, 370]]) {
        for (const [y, thickness] of [[41.2, 0.5], [72.1, 1], [103.2, 1.5], [133.5, 0.7]]) line(y, from, to, thickness);
        line(162.4, from, to, 0.8, [0.8, 1.6]);
      }
      line(192, 130, 215, 0.7);
    };

    it('слова стоят на той же высоте, что и без черты', async () => {
      const all = await seen(await snap(form, { draw }));
      expect(all).toHaveLength(rows.length * 7);
      for (const [i, w] of all.entries()) expect(Math.abs(w.by - rows[Math.floor(i / 7)]), `${w.text}, строка ${Math.floor(i / 7) + 1}`).toBeLessThan(0.6);
      expect(new Set(all.map((w) => w.size))).toEqual(new Set([11]));
    });

    it('слова уходят вместе с хвостами, а черта под ними остаётся целой', async () => {
      const file = await snap(form, { plain: true, draw });
      // Тот же бланк, пока его не заполнили. Буква в углу нужна, чтобы слой не был пуст.
      const empty = await shoot((await snap([['х', 400, 20, 5]], { plain: true, draw })).bytes);
      const { patches } = await withPdfium(file, (d) => seenGlyphs(d, 0));
      const now = await shoot(await wiped(file, { scan: patches }));
      for (const [i, y] of rows.entries()) expect(worst(now, { x: 45, y: y - 12, w: 335, h: 20 }, (n) => empty.data.subarray(n, n + 3)), `строка ${i + 1}`).toBeLessThan(40);
    });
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

  it('белые буквы с тёмной полосы в Word и на странице HTML не пропадают: там под ними белый лист', async () => {
    const src = await makePdf({
      pages: 1,
      text: () => [],
      draw: async (doc, book) => {
        const page = doc.getPage(0);
        const font = await book.file('LiberationSans-Regular.ttf');
        page.drawRectangle({ x: 60, y: 690, width: 440, height: 20, color: rgb(0.12, 0.23, 0.37) });
        page.drawText('Наименование товара и его количество', { x: 70, y: 696, size: 10, font, color: rgb(1, 1, 1) });
        ['Кресло офисное с подголовником и регулировкой', 'Стол письменный прямой, цвет светлый дуб'].forEach((text, i) => page.drawText(text, { x: 70, y: 660 - i * 13, size: 10, font }));
      },
    });
    for (const file of [src, await scan(src)]) {
      const [r] = await toDocx(file, { pictures: false, dropRunning: false, pageBreaks: false }, ctx);
      const xml = strFromU8(unzipSync(r.bytes)['word/document.xml']);
      expect(xml).toContain('Наименование товара');
      for (const [, color] of xml.matchAll(/<w:color w:val="(\w{6})"/g)) expect(light(`#${color}`), color).toBeLessThan(190);
      const [page] = await toHtml(file, { mode: 'flow', pictures: false, dropRunning: false }, ctx);
      const html = new TextDecoder().decode(page.bytes);
      expect(html).toContain('Наименование товара');
      for (const [, color] of html.matchAll(/style="color:(#\w{6})"/g)) expect(light(color), color).toBeLessThan(190);
    }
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
