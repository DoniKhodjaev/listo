import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { rgb, type PDFPage } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { env, type Raster } from '@/core/env';
import { pageWords } from '@/core/layout';
import { withPdfium, type Box } from '@/core/pdfium';
import { knownOf, retype } from '@/core/scan/retype';
import { installNodeEnv } from './node-env';
import { apart, DPI, H, shoot, snap, swap, text, W, words, type Line, type Shot } from './snapped';

beforeAll(installNodeEnv);

/** Абзац с ровным левым краем */
const page = (name: string, year = '2025'): Line[] => [
  ['Договор поставки', 150, 60, 15, 'Serif-Bold'],
  ['Общество в лице директора Петровой Анны Сергеевны,', 50, 100],
  [`действующей на основании Устава, и ${name} Михаил`, 50, 114],
  ['заключили настоящий договор о следующем.', 50, 128],
  [`Срок поставки до 15 марта ${year} года.`, 50, 160],
];

/** Заменить и сравнить с листом, на котором сразу было напечатано новое. Ответ — какая доля разницы осталась. */
async function left(was: Line[], now: Line[], find: string, replace: string, box: Box, o: Shot = {}): Promise<number> {
  const file = await snap(was, o);
  const [before, after, truth] = await Promise.all([file.bytes, await swap(file, find, replace), (await snap(now, o)).bytes].map((b) => shoot(b)));
  // Замена что-то меняет, иначе проверять нечего
  expect(apart(before, truth, box) * box.w * box.h).toBeGreaterThan(3000);
  return apart(after, truth, box) / apart(before, truth, box);
}
const whole = { x: 0, y: 0, w: W, h: H };
const clean = { plain: true };

describe('слова снимка перенабираются его же буквами', () => {
  // От нового слова до конца строки
  const line = { x: 240, y: 103, w: 130, h: 16 };
  it.each([['ровный снимок', 0], ['наклонный снимок', 1.4], ['наклон в другую сторону', -1.7]])('%s после замены такой, как если бы сняли лист с новым словом', async (_, tilt) => {
    expect(await left(page('Кравцов'), page('Орловский'), 'Кравцов', 'Орловский', line, { tilt, plain: true })).toBeLessThan(0.15);
    // На настоящей бумаге под новым словом другое зерно, и совсем ноль не выйдет
    expect(await left(page('Кравцов'), page('Орловский'), 'Кравцов', 'Орловский', line, { tilt })).toBeLessThan(0.36);
  });

  it.each([['вниз', 9], ['вверх', -9]])('на фото, где строки круто идут %s, у сдвинувшихся слов целы и знаки над буквами', async (_, tilt) => {
    const lines = (name: string): Line[] => [
      ['начальник нашего департамента', 90, 120],
      [`${name} Сергей Викторович, тел. 120`, 90, 134],
      ['предусматривающий работу с людьми', 90, 148],
    ];
    expect(await left(lines('Ермолаев'), lines('Ковалёв'), 'Ермолаев', 'Ковалёв', { x: 60, y: 60, w: 320, h: 180 }, { tilt, plain: true })).toBeLessThan(0.15);
  });

  it.each([[24, 'Serif-Bold'], [30, 'Sans-Bold'], [40, 'Serif-Bold'], [56, 'Sans-Bold']])('крупный заголовок меняется так же чисто: %s пунктов', async (size, font) => {
    const sheet = (name: string): Line[] => [
      [name, 30, 90, size, font],
      ['Общество в лице директора Петровой Анны Сергеевны,', 50, 130],
      ['действующей на основании Устава.', 50, 144],
    ];
    expect(await left(sheet('Договор'), sheet('Контракт'), 'Договор', 'Контракт', { x: 20, y: 90 - size, w: 380, h: size * 1.35 })).toBeLessThan(0.3);
  });

  it.each([['краска ровная', 0], ['зерно есть и на краске', 9]])('внутри новых крупных букв столько же зерна, сколько было внутри старых: %s', async (_, noise) => {
    const put: NonNullable<Shot['put']> = async (doc, sheet, r) => {
      let seed = 5;
      for (let i = 0; i < r.data.length; i += 4) {
        seed = (seed * 16807) % 2147483647;
        for (let c = 0; c < 3; c++) r.data[i + c] += ((seed / 2147483647) * 2 - 1) * noise;
      }
      sheet.drawImage(await doc.embedPng(await env().encodeImage(r, 'image/png')), { x: 0, y: 0, width: W, height: H });
    };
    const file = await snap([['Договор', 30, 90, 40, 'Sans-Bold'], ['Общество в лице директора Петровой Анны Сергеевны,', 50, 130]], { put });
    /** Насколько яркость точек гуляет в глубине букв, дальше трёх точек от их края */
    const inside = ({ data, width }: Raster) => {
      const list: number[] = [];
      for (let y = 120; y < 280; y++) for (let x = 70; x < 640; x++) {
        let deep = true;
        for (let v = -3; v <= 3 && deep; v++) for (let u = -3; u <= 3 && deep; u++) deep = data[((y + v) * width + x + u) * 4] < 75;
        if (deep) list.push(data[(y * width + x) * 4]);
      }
      const mean = list.reduce((s, v) => s + v, 0) / list.length;
      expect(list.length).toBeGreaterThan(2000);
      return Math.sqrt(list.reduce((s, v) => s + (v - mean) ** 2, 0) / list.length);
    };
    const [was, now] = await Promise.all([file.bytes, await swap(file, 'Договор', 'Контракт')].map((b) => shoot(b)));
    expect(Math.abs(inside(now) - inside(was)), `${inside(was)} → ${inside(now)}`).toBeLessThan(1);
  });

  it('остального листа замена не касается', async () => {
    const file = await snap(page('Кравцов'), { tilt: 1.4 });
    const [was, now] = await Promise.all([file.bytes, await swap(file, 'Кравцов', 'Орловский')].map((b) => shoot(b)));
    expect(apart(now, was, { x: 45, y: 140, w: 330, h: 40 })).toBe(0);
    expect(apart(now, was, { x: 45, y: 40, w: 330, h: 60 })).toBe(0);
  });

  it('новое слово ищется, старого в тексте нет, а порядок слов прежний', async () => {
    const out = await swap(await snap(page('Кравцов'), { tilt: 1.4 }), 'Кравцов', 'Орловский');
    const all = await text(out);
    expect(all.every((w) => w.hidden)).toBe(true);
    const line = all.filter((w) => w.y > 100 && w.y < 118).map((w) => w.text);
    expect(line).toContain('Орловский');
    expect(all.map((w) => w.text)).not.toContain('Кравцов');
    const [name, next] = ['Орловский', 'Михаил'].map((t) => all.find((w) => w.text === t)!);
    expect(next.x - name.x - name.w).toBeGreaterThan(1.5);
    expect(next.x - name.x - name.w).toBeLessThan(5);
  });

  it('слово, которое только сдвинулось, остаётся точка в точку', async () => {
    const file = await snap(page('Кравцов'));
    const [was, now] = await Promise.all([file.bytes, await swap(file, 'Кравцов', 'Орловский')].map((b) => shoot(b)));
    // Середина «Михаила»: сдвиг находим перебором и сравниваем каждую точку
    const [x, y, w, h] = [750, 296, 80, 22];
    let best = { off: Infinity, worst: 0 };
    for (let dx = 5; dx < 60; dx++) {
      let [off, worst] = [0, 0];
      for (let v = y; v < y + h; v++) for (let u = x; u < x + w; u++) {
        const d = Math.abs(was.data[(v * was.width + u) * 4] - now.data[(v * now.width + u + dx) * 4]);
        [off, worst] = [off + d, Math.max(worst, d)];
      }
      if (off < best.off) best = { off, worst };
    }
    // Бумага под ним другая, поэтому зерно чуть расходится, а буквы те же
    expect(best.off / (w * h)).toBeLessThan(4);
    expect(best.worst).toBeLessThan(45);
  });

  it('строка выше не страдает, даже если рамки слов заходят друг на друга', async () => {
    const tight = (name: string): Line[] => [['Адрес поставки указан выше', 50, 100, 12], [`Срок: ${name} по акту`, 50, 111, 12], ['после приёмки товара', 50, 122, 12]];
    const file = await snap(tight('октябрь'));
    const out = await swap(file, 'октябрь', 'декабрь');
    expect((await text(out)).map((w) => w.text).join(' ')).toBe('Адрес поставки указан выше Срок: декабрь по акту после приёмки товара');
    const [was, now] = [await shoot(file.bytes), await shoot(out)];
    expect(apart(was, now, { x: 45, y: 88, w: 200, h: 12.5 })).toBeLessThan(0.3);
    expect(apart(was, now, { x: 45, y: 114.5, w: 200, h: 12 })).toBeLessThan(0.3);
  });

  it('найденное на двух строках заменяется один раз', async () => {
    const file = await snap([['Заказчик принял работу Иван', 50, 100], ['Петров и подписал акт.', 50, 114]]);
    const out = await swap(file, 'Иван Петров', 'Олег');
    expect((await text(out)).map((w) => w.text).join(' ')).toBe('Заказчик принял работу Олег и подписал акт.');
  });

  it('исправленная ошибка распознавания не трогает снимок', async () => {
    const file = await snap(page('Кравцов'), { rename: { Кравцов: 'Краецов' } });
    const out = await swap(file, 'Краецов', 'Кравцов');
    expect((await text(out)).map((w) => w.text)).toContain('Кравцов');
    const [was, now] = [await shoot(file.bytes), await shoot(out)];
    expect(apart(was, now, { x: 0, y: 0, w: W, h: H })).toBe(0);
  });

  it('рамка, не дотянувшая до конца слова, не удваивает его последнюю букву', async () => {
    const file = [page('Кравцов'), page('Орловский')] as const;
    expect(await left(...file, 'Кравцов', 'Орловский', line, { plain: true, cut: { Михаил: 0.8 } })).toBeLessThan(0.15);
    expect(await left(...file, 'Кравцов', 'Орловский', line, { plain: true, cut: { Кравцов: 0.82 } })).toBeLessThan(0.15);
  });

  it('число из нескольких групп меняется по группам, и просветы между ними прежние', async () => {
    const sum = (n: string): Line[] => [[`Цена товара ${n} рублей, включая НДС.`, 50, 100]];
    expect(await left(sum('3 675 400'), sum('4 120 900'), '3 675 400', '4 120 900', whole, clean)).toBeLessThan(0.15);
    const out = await swap(await snap(sum('3 675 400')), '3 675 400', '14 120 900');
    expect((await text(out)).map((w) => w.text).join(' ')).toBe('Цена товара 14 120 900 рублей, включая НДС.');
  });

  describe('рядом стоит слово, которое человек уже убрал со снимка или сделал отдельной надписью', () => {
    const line: Line[] = [['Цена товара составит сорок рублей, включая налог.', 50, 100]];
    /** over — на месте убранных слов стоит надпись */
    const typed = async (lines: Line[], word: string, now: string, taken: string[], over: boolean) => withPdfium(await snap(lines), async (d) => {
      const all = pageWords(d.glyphs(0));
      const at = (t: string) => all.find((w) => w.text === t)!;
      const known = await knownOf(d, 0);
      const gone = known.scan.see(taken.map(at)).patches;
      const set = await retype(d, 0, [at(word)], { known, gone, busy: over ? gone : [] });
      return { patches: await set(new Map([[at(word), now]])), at };
    });

    it('пустое место на строке остаётся, а слова после него сдвигаются как обычно', async () => {
      const { patches } = await typed(line, 'товара', 'топлива', ['сорок'], false);
      const moved = patches.filter((p) => p.to);
      expect(moved.map((p) => p.layer!.text)).toEqual(['составит', 'рублей,', 'включая', 'налог.']);
      const [near, ...rest] = moved.map((p) => p.to!.dx);
      expect(near).toBeGreaterThan(3);
      for (const dx of rest) expect(dx).toBeCloseTo(near, 0);
    });

    it('строка до надписи сжимается, а всё после неё стоит на месте', async () => {
      const { patches, at } = await typed(line, 'товара', 'топлива', ['сорок'], true);
      expect(patches.filter((p) => p.as).map((p) => p.as!.text)).toEqual(['топлива']);
      const moved = patches.filter((p) => p.to);
      expect(moved.map((p) => p.layer!.text)).toEqual(['составит']);
      expect(at('составит').x + at('составит').w + moved[0].to!.dx).toBeLessThan(at('сорок').x - 1);
      expect(patches.some((p) => p.tight)).toBe(false);
    });

    it('если новому слову там совсем тесно, об этом известно', async () => {
      const { patches } = await typed(line, 'товара', 'автомобилестроительного', ['сорок'], true);
      expect(patches.filter((p) => p.tight).map((p) => p.as!.text)).toEqual(['автомобилестроительного']);
    });

    it('если места лишь немного не хватает, буквы становятся мельче, а не сжимаются в полоску', async () => {
      const { patches } = await typed(line, 'товара', 'автомобиля', ['сорок'], true);
      const [now] = patches.flatMap((p) => p.as ?? []);
      const { patches: [plain] } = await typed(line, 'товара', 'навара', [], false);
      expect(now.stretch / plain.as!.stretch).toBeGreaterThan(0.7);
      expect(now.size / plain.as!.size).toBeGreaterThan(0.7);
      expect(now.size / plain.as!.size).toBeLessThan(0.97);
      expect(patches.some((p) => p.tight)).toBe(false);
    });

    it('строка, ставшая надписью, делит абзац надвое', async () => {
      const { patches } = await typed(page('Кравцов'), 'Общество', 'Акционерное общество', ['действующей', 'на', 'основании', 'Устава,', 'и', 'Кравцов', 'Михаил'], true);
      expect(patches.map((p) => p.layer?.text)).not.toContain('действующей');
      expect(patches.every((p) => p.y < 105)).toBe(true);
    });
  });

  it('соседние новые слова набраны одинаково: размер, толщина и мягкость у них общие', async () => {
    const file = await snap([['Цена товара 3 675 400 рублей, включая НДС.', 50, 100]], { tilt: 0.8 });
    const typed = await withPdfium(file, async (d) => {
      const all = pageWords(d.glyphs(0));
      const own = ['3', '675', '400'].map((t) => all.find((w) => w.text === t)!);
      return (await (await retype(d, 0, own))(new Map(own.map((w, i) => [w, ['4', '120', '900'][i]])))).map((p) => p.as!);
    });
    expect(typed.map((t) => t.text)).toEqual(['4', '120', '900']);
    const apart = (list: number[]) => Math.max(...list) - Math.min(...list);
    for (const k of ['size', 'stretch', 'grow', 'lean', 'sx', 'sy', 'crisp'] as const) expect(apart(typed.map((t) => t[k]))).toBeLessThan(1e-6);
    for (const c of [0, 1, 2]) expect(apart(typed.map((t) => t.force[c]))).toBeLessThan(0.05);
  });

  it('буквы, снятые чуть сбоку, не превращаются в курсив', async () => {
    const styles = [];
    for (const skew of [4, 5, 6, 7]) {
      const file = await snap([['Цена товара 3 675 400 рублей, включая НДС.', 50, 100]], { skew });
      styles.push(...await withPdfium(file, async (d) => {
        const all = pageWords(d.glyphs(0));
        const own = ['3', '675', '400'].map((t) => all.find((w) => w.text === t)!);
        return (await (await retype(d, 0, own))(new Map(own.map((w, i) => [w, ['4', '120', '900'][i]])))).map(({ as }) => `${skew}° ${as!.text}${as!.italic ? ' курсив' : ''}${as!.bold ? ' жирный' : ''}`);
      }));
    }
    expect(styles).toEqual([4, 5, 6, 7].flatMap((skew) => ['4', '120', '900'].map((t) => `${skew}° ${t}`)));
  });

  it('слово, прочитанное с ошибкой, не портит вид соседа', async () => {
    const line = (name: string): Line[] => [[`${name} настольная белая`, 50, 100]];
    const o = { plain: true, rename: { настольная: 'насольна' } };
    expect(await left(line('Лампа'), line('Люстра'), 'Лампа', 'Люстра', whole, o)).toBeLessThan(0.15);
    // Само такое слово набирается так же, как соседние, и просвет за ним обычный
    const own = (name: string): Line[] => [[`Лампа ${name} белая с регулировкой яркости`, 50, 100]];
    const [file, real] = [await snap(own('настольная'), o), await snap(own('напольная'), o)];
    const { as, next } = await withPdfium(file, async (d) => {
      const word = pageWords(d.glyphs(0)).find((w) => w.text === 'насольна')!;
      const list = await (await retype(d, 0, [word]))(new Map([[word, 'напольная']]));
      return { as: list.find((p) => p.as)!.as!, next: list.find((p) => p.layer?.text === 'белая')!.layer!.x };
    });
    expect([as.font, as.bold, as.italic]).toEqual(['times', false, false]);
    expect(Math.abs(as.size - 11)).toBeLessThan(0.15);
    expect(as.sx).toBeLessThan(0.3);
    expect(Math.abs(next - (await text(real.bytes)).find((w) => w.text === 'белая')!.x)).toBeLessThan(0.5);
  });

  it('на месте прочитанного с ошибкой слова новое стоит вплотную к своему краю, даже если у его первой буквы широкое поле', async () => {
    // Все цифры в этом шрифте одной ширины, но у единицы слева много воздуха
    const places = async (read: string) => withPdfium(await snap([['Цена договора 675 400 рублей за всё', 50, 100]], { plain: true, rename: { 675: read } }), async (d) => {
      const [word, after] = [read, '400'].map((t) => pageWords(d.glyphs(0)).find((w) => w.text === t)!);
      const list = await (await retype(d, 0, [word]))(new Map([[word, '120']]));
      return [list.find((p) => p.as)!.as!.x, list.find((p) => p.layer?.text === '400')?.layer!.x ?? after.x];
    });
    const [right, wrong] = [await places('675'), await places('б7Б5')];
    expect(Math.abs(wrong[1] - wrong[0] - right[1] + right[0]), `${wrong} ${right}`).toBeLessThan(0.3);
  });

  it('в шрифте, которого у нас нет, исправленная буква не теряется, сколько бы слов ни правили разом', async () => {
    const lines: Line[] = [
      ['Договор поставки оборудования', 40, 40, 12.5, 'DejaVuSans.ttf'],
      ['Поставщик передает 60 единиц в течение', 40, 80, 10.5, 'DejaVuSans.ttf'],
      ['десяти дней после оплаты счета, а покупатель', 40, 96, 10.5, 'DejaVuSans.ttf'],
      ['принимает их по акту 14 марта 2025 года.', 40, 112, 10.5, 'DejaVuSans.ttf'],
    ];
    const kept = await withPdfium(await snap(lines), async (d) => {
      const list = pageWords(d.glyphs(0));
      const set = await retype(d, 0, list);
      const out: string[] = [];
      for (const [was, now] of [['поставки', 'поставки,'], ['единиц', 'единиц,'], ['принимает', 'принимает,'], ['60', '80'], ['счета,', 'счёта,'], ['14', '16']]) {
        const drawn = (await set(new Map([[list.find((w) => w.text === was)!, now]]))).some((p) => p.as?.text === now);
        if (!drawn) out.push(now);
      }
      return out;
    });
    expect(kept).toEqual([]);
  });

  it('правки в начале и в конце длинного абзаца видны обе', async () => {
    const lines = (name: string): Line[] => Array.from({ length: 18 }, (_, i): Line => [`строка ${i === 0 || i === 16 ? name : 'обычная'} длинного текста, который идёт сплошным абзацем`, 40, 40 + i * 13]);
    const file = await snap(lines('первая'), clean);
    const [now, want] = await Promise.all([await swap(file, 'первая', 'седьмая'), (await snap(lines('седьмая'), clean)).bytes].map((x) => shoot(x)));
    const was = await shoot(file.bytes);
    for (const y of [30, 238]) {
      const box = { x: 0, y, w: W, h: 13 };
      expect(apart(now, want, box) / apart(was, want, box)).toBeLessThan(0.15);
    }
  });

  it('число, набранное чуть иначе соседних слов, держит свою ширину, и конец строки стоит на месте', async () => {
    // У шрифта снимка цифры бывают уже или шире, чем у нашего похожего
    for (const size of [10.2, 11.6]) {
      const line = (n: string): Line[] => [['Сумма договора составляет', 180, 100, 11, 'Serif-Regular', { right: true }], [n, 183, 100, size], ['рублей, включая налоги и сборы.', 205, 100]];
      const file = await snap(line('675'), clean);
      const end = async (bytes: Uint8Array) => (await text(bytes)).find((w) => w.text === 'рублей,')!.x;
      expect(Math.abs((await end(await swap(file, '675', '120'))) - (await end(file.bytes)))).toBeLessThan(0.3);
    }
  });

  it('линейки таблицы стоят на месте, а слова из соседней ячейки не двигаются', async () => {
    const draw = (p: PDFPage) => {
      for (const x of [50, 76, 226, 270]) p.drawLine({ start: { x, y: H - 86 }, end: { x, y: H - 106 }, thickness: 0.8 });
      for (const y of [86, 106]) p.drawLine({ start: { x: 50, y: H - y }, end: { x: 270, y: H - y }, thickness: 0.8 });
    };
    const row = (name: string): Line[] => [['4', 60, 100], [`${name} настольная`, 79.5, 100], ['12', 248, 100, 11, 'Serif-Regular', { middle: true }]];
    expect(await left(row('Лампа'), row('Люстра'), 'Лампа', 'Люстра', whole, { ...clean, draw })).toBeLessThan(0.15);
    expect(await left(row('Лампа'), row('Полка'), 'Лампа', 'Полка', whole, { draw, tilt: 1.2 })).toBeLessThan(0.4);
  });

  it.each([['Serif-Regular', 11], ['Sans-Regular', 10]])('новые слова разделяет пробел их шрифта, даже если прежний просвет шёл после единицы, у которой широкие поля: %s', async (font, size) => {
    const right = { right: true } as const;
    const bill = (sum: string): Line[] => [['Кресло офисное', 50, 86, size, font], ['78 029,00', 376, 86, size, font, right], ['Итого к оплате', 50, 100, size, font], [sum, 376, 100, size, font, right]];
    expect(await left(bill('751 000,00'), bill('1 200 500,00'), '751 000,00', '1 200 500,00', whole, clean)).toBeLessThan(0.15);
  });

  it('в столбце, где все суммы одной длины, новая тоже стоит по правому краю', async () => {
    const right = { right: true } as const;
    const bill = (sum: string): Line[] => [['Кресло офисное', 50, 86], ['178 029,00', 376, 86, 11, 'Serif-Regular', right], ['Итого к оплате', 50, 100], [sum, 376, 100, 11, 'Serif-Regular', right]];
    expect(await left(bill('458 000,00'), bill('1 200 500,00'), '458 000,00', '1 200 500,00', whole, clean)).toBeLessThan(0.15);
    // А дата или номер растут, как обычный текст
    const list = (code: string): Line[] => [['Кресло офисное', 50, 86], ['арт. 4058', 300, 86], ['Стол письменный', 50, 100], [`арт. ${code}`, 300, 100]];
    expect(await left(list('4059'), list('405906'), '4059', '405906', whole, clean)).toBeLessThan(0.2);
  });

  it('бледный текст, который просвечивает с оборота, строке не помеха', async () => {
    const draw = (p: PDFPage) => {
      for (let i = 0; i < 12; i++) p.drawRectangle({ x: 262 + i * 6, y: H - 100, width: 3, height: 7, color: rgb(0.78, 0.78, 0.78) });
    };
    const line = (name: string): Line[] => [[`Поставщик ${name} передал товар`, 50, 100]];
    expect(await left(line('Кравцов'), line('Константинопольский'), 'Кравцов', 'Константинопольский', { x: 45, y: 88, w: 215, h: 16 }, { ...clean, draw })).toBeLessThan(0.15);
  });

  it('если снимок не похож ни на старое слово, ни на новое, новое всё равно встаёт на лист', async () => {
    // На листе «Склад», а распознаватель принял его за число
    const file = await snap([['Цена товара Склад рублей, включая НДС.', 50, 100]], { rename: { Склад: '134,00' } });
    const list = ['270,00', '845,00', '999,99', '111,11', '608,35', '134,08'];
    const drawn = await withPdfium(file, async (d) => {
      const word = pageWords(d.glyphs(0)).find((w) => w.text === '134,00')!;
      const set = await retype(d, 0, [word]);
      return Promise.all(list.map(async (text) => (await set(new Map([[word, text]]))).find((p) => p.as)?.as?.text));
    });
    expect(drawn).toEqual(list);
  });

  it('вместо одного слова можно поставить несколько, и наоборот', async () => {
    const name = (n: string): Line[] => [[`Директор ${n} подписал акт.`, 50, 100]];
    // Ширину пробела у новых слов берём по соседним просветам, поэтому хвост строки может разойтись с набором на точку
    expect(await left(name('Кравцов'), name('И. П. Кравцов'), 'Кравцов', 'И. П. Кравцов', whole, clean)).toBeLessThan(0.4);
    expect(await left(name('Иван Петрович Кравцов'), name('Кравцов'), 'Иван Петрович Кравцов', 'Кравцов', whole, clean)).toBeLessThan(0.15);
    // Стёрли совсем: строка смыкается, двойного пробела не остаётся
    expect(await left(name('Иван Кравцов'), [['Директор подписал акт.', 50, 100]], 'Иван Кравцов', '', whole, clean)).toBeLessThan(0.4);
  });

  it('жирность короткого слова видна и рядом с обычными словами', async () => {
    const total = (n: string, font: string): Line[] => [['Сумма договора составляет', 50, 100], [n, 182, 100, 11, font], ['рублей и НДС не облагается.', 215, 100]];
    for (const font of ['Serif-Bold', 'Serif-Regular']) expect(await left(total('675', font), total('142', font), '675', '142', whole, clean)).toBeLessThan(0.15);
  });

  it('жирная строка без засечек остаётся такой и на странице с засечками', async () => {
    const sheet = (name: string): Line[] => [['Поставщик передаёт товар покупателю в срок, указанный в договоре, а покупатель', 40, 60, 9], [`Директор ${name} Михаил Ильич`, 60, 95, 12, 'Sans-Bold']];
    expect(await left(sheet('Кравцов'), sheet('Орловский'), 'Кравцов', 'Орловский', { x: 40, y: 80, w: 340, h: 26 }, clean)).toBeLessThan(0.15);
  });

  it('число в столбце держит правый край', async () => {
    const table = (n: string): Line[] => [['1 200,00', 48], ['48 310,50', 62], [n, 76], ['930 134,00', 90]].flatMap(([v, y], i): Line[] => [[`Позиция ${i + 1}`, 50, +y + 50], [String(v), 300, +y + 50, 11, 'Serif-Regular', { right: true }]]);
    expect(await left(table('6 750,00'), table('126 750,00'), '6 750,00', '126 750,00', whole, clean)).toBeLessThan(0.15);
  });

  describe('короткая строка справа', () => {
    const body: Line[] = [['Заказчик в лице директора Иванова, действующего на', 50, 80], ['основании Устава, и Подрядчик в лице Сидорова, далее', 50, 94], ['именуемые Стороны, заключили настоящий договор.', 50, 108]];
    const lineOf = async (lines: Line[], by: number, from: string, to: string) => (await text(await swap(await snap(lines), from, to))).filter((w) => Math.abs(w.by - by) < 3);
    it('поле бланка меняется с того места, где стояло слово, а подпись перед ним не съезжает', async () => {
      const row = await lineOf([...body, ['Телефон', 50, 150], ['916 123-45-67', 110, 150], ['адрес', 200, 150], ['Москва, Тверская, 5', 240, 150]], 150, 'Москва', 'Уфа');
      expect(row.map((w) => w.text).join(' ')).toBe('Телефон 916 123-45-67 адрес Уфа, Тверская, 5');
      expect(row.find((w) => w.text === 'адрес')!.x).toBeCloseTo(200.4, 0);
      expect(row.find((w) => w.text === 'Уфа,')!.x).toBeCloseTo(240.3, 0);
    });
    it('дата, которая кончается на поле листа, держит правый край', async () => {
      const row = await lineOf([['г. Ташкент', 50, 50], ['14 сентября 2026 г.', 370, 50, 11, 'Serif-Regular', { right: true }], ...body], 50, 'сентября', 'мая');
      expect(row.map((w) => w.text).join(' ')).toBe('г. Ташкент 14 мая 2026 г.');
      expect(Math.abs(row.at(-1)!.x + row.at(-1)!.w - 370)).toBeLessThan(1.5);
    });
  });

  describe('буквы в парах вроде «РА» и «Ус» сдвинуты друг к другу, как их ставят браузеры и LibreOffice', () => {
    const sheet = (head: string, paper: string, title: boolean, body: boolean): Line[] => [
      [`О ${head} ДОГОВОРА`, 195, 50, 14, 'Serif-Bold', { middle: true, kern: title }],
      ...['Генеральный директор Комаров Устин Егорович, действующий', `на основании ${paper}, и гражданин Уваров Глеб Тарасович`, 'заключили настоящее соглашение. Удержанный аванс Уварову', 'вернут до 15 марта 2027 г., а Комаров передаст товар.']
        .map((text, i): Line => [text, 50, 84 + i * 14, 11, 'Serif-Regular', { kern: body }]),
    ];
    const head = { x: 30, y: 36, w: 360, h: 20 };
    const row = { x: 40, y: 88, w: 340, h: 14 };

    it.each([['везде', true, true], ['только в заголовке, как в стилях Word', true, false], ['нигде', false, false]])('%s: новое слово такое же чёткое, как соседние', async (_, title, body) => {
      expect(await left(sheet('РАСТОРЖЕНИИ', 'доверенности', title, body), sheet('ИЗМЕНЕНИИ', 'доверенности', title, body), 'РАСТОРЖЕНИИ', 'ИЗМЕНЕНИИ', head, clean)).toBeLessThan(0.15);
    });

    it.each([['сдвинуты', true], ['не сдвинуты', false]])('в новом слове пары стоят так же, как у соседей: %s', async (_, body) => {
      expect(await left(sheet('ИЗМЕНЕНИИ', 'доверенности', body, body), sheet('ИЗМЕНЕНИИ', 'Устава', body, body), 'доверенности', 'Устава', row, clean)).toBeLessThan(0.15);
    });
  });

  it('заголовок по центру остаётся по центру', async () => {
    const title = (n: string): Line[] => [[`Договор ${n}`, 210, 60, 15, 'Serif-Bold', { middle: true }], ['Стороны заключили настоящий договор о нижеследующем и обязуются его', 50, 100], ['исполнять добросовестно и в полном объёме.', 50, 114]];
    expect(await left(title('поставки'), title('купли-продажи'), 'поставки', 'купли-продажи', whole, clean)).toBeLessThan(0.15);
  });

  it('заголовок счёта остаётся по центру, даже если реквизиты над ним и товары под ним выглядят одной таблицей', async () => {
    const right = { right: true } as const;
    const bill = (n: string): Line[] => [
      ['ИНН 502478113902', 40, 50, 10], ['БИК 044525225', 376, 50, 10, 'Serif-Regular', right],
      ['Тел. 230-45-67', 40, 63, 10], ['КПП 502401001', 376, 63, 10, 'Serif-Regular', right],
      [`Счёт на ${n} № 1836`, 208, 86, 14, 'Serif-Bold', { middle: true }],
      ['Плательщик: ИП Кравцов', 40, 106, 10],
      ...[['Товар', 'Кол-во', 'Сумма'], ['Стол письменный', '12', '172 200,00'], ['Кресло офисное', '18', '178 029,00'], ['Шкаф с полками', '6', '128 400,00']]
        .flatMap(([name, count, sum], i): Line[] => [[name, 40, 126 + i * 15, 10], [count, 280, 126 + i * 15, 10, 'Serif-Regular', right], [sum, 376, 126 + i * 15, 10, 'Serif-Regular', right]]),
    ];
    expect(await left(bill('оплату'), bill('предоплату'), 'оплату', 'предоплату', whole, clean)).toBeLessThan(0.15);
  });

  it('и на фото, где поля к одному краю листа сходятся, заголовок остаётся по центру', async () => {
    const text = ['Общество в лице директора Петровой Анны Сергеевны,', 'действующей на основании Устава, и Кравцов Михаил', 'заключили настоящий договор о следующем. Стороны', 'договорились о цене и о порядке оплаты товара. Его', 'принимают на складе покупателя по количеству мест'];
    const photo = (n: string): Line[] => [
      [`Договор ${n}`, 221, 40, 13, 'Serif-Bold', { middle: true }],
      ['г. Ташкент', 62, 62], ['14 сентября 2026 г.', 380, 62, 11, 'Serif-Regular', { right: true }],
      ...Array.from({ length: 14 }, (_, i): Line => [text[i % text.length], 60 - i * 2.2, 82 + i * 14]),
    ];
    expect(await left(photo('поставки'), photo('купли-продажи'), 'поставки', 'купли-продажи', whole, clean)).toBeLessThan(0.15);
  });

  it('строка, выровненная по обоим краям, доходит до края и после замены', async () => {
    const full = { full: 370 };
    const para = (n: string): Line[] => [
      [`Поставщик обязуется передать ${n} в срок и в полном`, 50, 100, 11, 'Serif-Regular', full],
      ['объёме на складе, а Покупатель обязуется принять его и', 50, 114, 11, 'Serif-Regular', full],
      ['оплатить не позднее десяти рабочих дней после поставки', 50, 128, 11, 'Serif-Regular', full],
      ['по безналичному расчёту.', 50, 142],
    ];
    // Соседние слова едут на целое число точек, чтобы остаться чёткими, поэтому каждое может не дойти до своего места полточки
    expect(await left(para('товары'), para('станок'), 'товары', 'станок', whole, clean)).toBeLessThan(0.3);
    expect(await left(para('товары'), para('материалы'), 'товары', 'материалы', whole, clean)).toBeLessThan(0.3);
  });

  it('слово, которому не хватило места, уходит на следующую строку', async () => {
    const was: Line[] = [['Поставщик обязуется передать товар Покупателю в срок', 50, 100], ['установленный договором, а Покупатель обязуется его', 50, 114], ['принять и оплатить.', 50, 128]];
    const now: Line[] = [['Поставщик обязуется передать оборудование Покупателю в', 50, 100], ['срок установленный договором, а Покупатель обязуется его', 50, 114], ['принять и оплатить.', 50, 128]];
    expect(await left(was, now, 'товар', 'оборудование', whole, clean)).toBeLessThan(0.3);
  });

  it.each([['короче', 'Константинопольский', 'Ли'], ['длиннее', 'Ли', 'Константинопольский']])('слова не перетекают из одного пункта договора в другой, когда новое имя %s', async (_, was, now) => {
    const clauses: Line[] = [
      [`1.1. Подрядчик ${was} обязуется выполнить все`, 50, 100],
      ['работы, указанные в договоре, и сдать их по акту без замечаний.', 50, 114],
      ['1.2. Заказчик обязуется принять работы и оплатить их не позже', 50, 128],
      ['пяти рабочих дней после того, как подписан акт.', 50, 142],
    ];
    const lines = new Map<number, string[]>();
    for (const w of await text(await swap(await snap(clauses, clean), was, now))) {
      const y = [...lines.keys()].find((v) => Math.abs(v - w.by) < 5) ?? w.by;
      lines.set(y, [...(lines.get(y) ?? []), w.text]);
    }
    const second = [...lines.values()].findIndex((l) => l.includes('1.2.'));
    expect([...lines.values()][second].join(' ')).toBe(clauses[2][0]);
    expect([...lines.values()].slice(0, second).flat().join(' ')).toBe(`${clauses[0][0]} ${clauses[1][0]}`.replace(was, now));
  });

  it('рассмотренное место не держит снимок в памяти, сколько бы слов ни меняли', async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const rows = ['Бумага', 'Картон', 'Краска', 'Клей', 'Нитки', 'Скрепки'];
    const side: Line[] = [120, 220].map((y) => ['шт.', 390, y, 11, 'Serif-Regular', { angle: 90 }]);
    const file = await snap([...side, ...rows.flatMap((t, i): Line[] => [[t, 50, 60 + i * 26], ['шт.', 200, 60 + i * 26], [`${i + 3}20,00`, 300, 60 + i * 26]])], clean);
    await withPdfium(file, async (d) => {
      const shots: WeakRef<object>[] = [];
      const shot = d.shot.bind(d);
      d.shot = (...o) => {
        const got = shot(...o);
        shots.push(new WeakRef(got.r.data));
        return got;
      };
      const words = pageWords(d.glyphs(0)).filter((w) => w.text === 'шт.');
      const put = await retype(d, 0, words);
      await new Promise((r) => setTimeout(r, 20));
      gc();
      expect(shots).toHaveLength(rows.length + side.length);
      expect(shots.filter((s) => s.deref())).toHaveLength(0);
      expect((await put(new Map(words.map((w) => [w, 'штук'])))).filter((p) => p.as?.text === 'штук')).toHaveLength(rows.length + side.length);
    });
  });

  it.each(['Иванову Ивановичу', 'Иванову Ивану Ивановичу Старшему'])('половины перенесённого слова, сойдясь на одной строке, становятся целым словом: %s', async (name) => {
    const lines: Line[] = [
      ['Поставщик обязан передать Иванову весь товар по акту, а', 50, 100],
      ['он обязан осмотреть его в день передачи и тогда же при-', 50, 114],
      ['нять его и уплатить за него цену, которую назначили', 50, 128],
      ['стороны в договоре.', 50, 142],
    ];
    const out = (await text(await swap(await snap(lines, clean), 'Иванову', name))).map((w) => w.text).join(' ');
    expect(out).toContain('тогда же принять его и уплатить');
    expect(out).toContain(`передать ${name} весь товар`);
  });

  it('слова, записанные в слое под углом, заменяются так же', async () => {
    expect(await left(page('Кравцов'), page('Орловский'), 'Кравцов', 'Орловский', line, { tilt: 2.6, plain: true, slant: true })).toBeLessThan(0.2);
    const side = (n: string): Line[] => [['Стороны заключили настоящий договор.', 80, 100], [`Экземпляр ${n}`, 40, 240, 11, 'Serif-Regular', { angle: 90 }]];
    const file = await snap(side('покупателя'), clean);
    const out = await swap(file, 'покупателя', 'поставщика');
    expect((await text(out)).map((w) => w.text)).toContain('поставщика');
    expect(await left(side('покупателя'), side('поставщика'), 'покупателя', 'поставщика', whole, clean)).toBeLessThan(0.3);
  });

  it.each([['-', '—'], ['№', 'No.'], ['%', 'процентов'], ['§', 'статья']])('одинокий знак меняется, как и слово: %s на %s', async (was, now) => {
    const lines = (sign: string): Line[] => [['Общество подписало этот договор в городе Ташкенте', 50, 86], [`Ставка по договору ${sign} указана ниже`, 50, 100]];
    expect(await left(lines(was), lines(now), was, now, { x: 40, y: 88, w: 370, h: 18 }, clean)).toBeLessThan(0.35);
    expect((await text(await swap(await snap(lines(was), clean), was, now))).map((w) => w.text)).toEqual(lines(now).flatMap(([t]) => t.split(' ')));
  });

  describe('лист снят сбоку от окна, и правый край у него втрое темнее левого', () => {
    const o: Shot = { seed: 'тень', put: async (doc, page, r) => {
      const data = r.data.map((v, i) => (i % 4 === 3 ? v : v * (1.02 - (0.85 * ((i >> 2) % r.width)) / r.width)));
      page.drawImage(await doc.embedJpg(await env().encodeImage({ ...r, data }, 'image/jpeg', 0.95)), { x: 0, y: 0, width: W, height: H });
    } };
    const rest: Line = ['Изменения действуют только с письменного согласия обеих сторон.', 40, 108];
    const long = (): Line[] => [['Договор действует восемнадцать месяцев со дня подписания сторон', 40, 80], ['заказчиком; прекращение возможно только по письму сторон.', 40, 94], rest];
    const short = (): Line[] => [['Договор действует два года со дня подписания сторон заказчиком;', 40, 80], ['прекращение возможно только по письму сторон.', 40, 94], rest];
    it.each<[string, () => Line[], () => Line[], string, string, number]>([
      ['со света в тень', long, short, 'восемнадцать месяцев', 'два года', 80],
      ['из тени на свет', short, long, 'два года', 'восемнадцать месяцев', 94],
    ])('слово, которое переехало %s, такое же чёрное, как соседи', async (_, was, now, find, replace, by) => {
      const [after, truth] = [await swap(await snap(was(), o), find, replace), (await snap(now(), o)).bytes];
      const [got, need] = await Promise.all([after, truth].map(async (bytes) => {
        const [r, list] = [await shoot(bytes), await words(bytes)];
        const w = list.find((x) => x.text === 'заказчиком;')!;
        expect(Math.abs(w.by - by)).toBeLessThan(2);
        // Какую долю света забирают самые тёмные точки слова
        const row: number[] = [];
        for (let y = Math.round(((by - 6) * DPI) / 72); y < (by * DPI) / 72; y++) for (let x = Math.round((w.x * DPI) / 72); x < ((w.x + w.w) * DPI) / 72; x++) row.push(r.data[(y * r.width + x) * 4]);
        row.sort((a, b) => a - b);
        const mean = (from: number, to: number) => row.slice(row.length * from, row.length * to).reduce((n, v, _, l) => n + v / l.length, 0);
        return 1 - mean(0, 0.08) / mean(0.7, 0.9);
      }));
      expect(Math.abs(got / need - 1)).toBeLessThan(0.05);
    });
  });

  it('краска, которую распознаватель не заметил, остаётся на листе', async () => {
    const lines = (n: string): Line[] => [[`Основание — ${n} № 15`, 50, 100]];
    const o = { plain: true, rename: { '—': '' } };
    expect(await left(lines('приказ'), lines('акт'), 'приказ', 'акт', whole, o)).toBeLessThan(0.15);
  });
});
