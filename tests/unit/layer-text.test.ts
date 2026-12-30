import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx } from '@/core/env';
import { layerText, pageWords } from '@/core/layout';
import { toText } from '@/core/ops/convert-out';
import { applyOcr } from '@/core/ops/text';
import { withPdfium } from '@/core/pdfium';
import { makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

/** Слова строки: каждое шириной по 6 точек на букву, пробел 3 точки */
const row = (text: string, x: number, by: number, size = 11) => {
  let at = x;
  return text.split(' ').map((word) => {
    const w = word.length * 6;
    const out = { text: word, x: at, y: by - 8, w, h: 10, by, size };
    at += w + 3;
    return out;
  });
};

describe('Текст распознанного куска', () => {
  it('строки остаются строками', () => {
    expect(layerText([...row('товар по договору', 40, 114), ...row('Поставщик обязуется поставить', 40, 100)], 300)).toBe('Поставщик обязуется поставить\nтовар по договору');
  });

  it('две колонки читает по очереди, а не через строку', () => {
    const left = Array.from({ length: 14 }, (_, i) => row(`левая колонка строка ${i + 10} текста`, 40, 100 + i * 13));
    const right = Array.from({ length: 14 }, (_, i) => row(`правая колонка строка ${i + 10} текста`, 330, 100 + i * 13));
    const text = layerText([...left, ...right].flat(), 600);
    expect(text.indexOf('правая колонка строка 10')).toBeGreaterThan(text.indexOf('левая колонка строка 23'));
  });

  it('ряд таблицы остаётся рядом', () => {
    const rows = [['Наименование', 'Количество', 'Сумма'], ['Краска', '5', '1500'], ['Кисть', '12', '840'], ['Валик', '3', '960']];
    const text = layerText(rows.flatMap((r, i) => r.flatMap((c, k) => row(c, 40 + k * 160, 100 + i * 18))), 600);
    expect(text.split('\n')).toEqual(rows.map((r) => r.join('\t')));
  });

  it('подпись поперёк листа не вклинивается в строки', () => {
    const text = layerText([...row('Поставщик обязуется поставить', 40, 100), { text: 'Единица', x: 20, y: 60, w: 10, h: 60, by: 120, size: 11, angle: 270 }, ...row('товар по договору', 40, 114)], 300);
    expect(text).toBe('Поставщик обязуется поставить\nтовар по договору\n\nЕдиница');
  });

  describe('лист, снятый под углом', () => {
    const cells = [['Наименование', 'Количество', 'Цена', 'Сумма'], ['Краска белая', '5', '300', '1500'], ['Кисть малярная', '12', '70', '840'], ['Валик', '3', '320', '960'], ['Лента', '10', '45', '450']];
    const page = [
      row('ДОГОВОР ПОСТАВКИ № 47', 200, 80, 14),
      ...['Поставщик обязуется передать в собственность Покупателя офисную мебель и', 'оборудование, а Покупатель обязуется принять товар и оплатить его в сроки,', 'установленные этим договором.'].map((t, i) => row(t, 60, 120 + i * 13)),
      ...['Стороны освобождаются от ответственности, если неисполнение вызвано', 'обстоятельствами непреодолимой силы, о которых они сообщили письменно.'].map((t, i) => row(t, 60, 180 + i * 13)),
      ...cells.flatMap((r, i) => r.map((c, k) => row(c, 60 + [0, 200, 320, 420][k], 240 + i * 18))),
      ...['Срок ответа на претензию пятнадцать календарных дней со дня получения. Споры', 'решаются путём переговоров, а при недостижении согласия передаются в суд.'].map((t, i) => row(t, 60, 700 + i * 13)),
    ].flat();
    /** Каждое слово уезжает вместе со своей строкой, а само остаётся прямым. more — на сколько градусов нижние строки круче верхних. Место измерено с ошибкой в треть пункта. */
    const tilted = (degrees: number, more = 0) => page.map((w, i) => {
      const [x, y] = [w.x + w.w / 2 - 300, w.by - 400];
      const a = ((degrees + (more * y) / 640) * Math.PI) / 180;
      const [dx, dy] = [x * Math.cos(a) - y * Math.sin(a) - x, x * Math.sin(a) + y * Math.cos(a) - y + Math.sin(i * 7) * 0.33];
      return { ...w, x: w.x + dx, y: w.y + dy, by: w.by + dy };
    });

    it.each([[3.5, 0], [-6, 0], [12, 0], [1, 3], [-0.5, -4]])('наклон %s°, внизу ещё на %s° круче: текст тот же, что у прямого', (degrees, more) => {
      expect(layerText(page, 600).split('\n')).toHaveLength(4 + 2 + 3 + cells.length + 3);
      expect(layerText(tilted(degrees, more), 600)).toBe(layerText(page, 600));
    });
  });
});

describe('Распознанный лист справа налево', () => {
  beforeAll(installNodeEnv);
  /** Такая строка начинается у правого края */
  const back = (text: string, right: number, by: number) => {
    let at = right;
    return text.split(' ').map((word) => ({ text: word, x: (at -= word.length * 6 + 3) + 3, y: by - 8, w: word.length * 6, h: 10, by, size: 11 }));
  };

  it.each([
    ['иврит', ['הסכם זה נחתם (בין) הצדדים 2026', 'והוא בתוקף מיום החתימה, סעיף 12.5']],
    ['арабский', ['هذا العقد ملزم للطرفين 2026', 'من تاريخ التوقيع (عليه)']],
  ])('%s: слова в файле целые, и выгруженный текст читается как на листе', async (_, lines) => {
    const words = lines.flatMap((l, i) => back(l, 540, 100 + i * 16));
    const { bytes } = await applyOcr(await makePdf({ pages: 1, text: () => [] }), { pages: [{ index: 0, words, trust: 90 }], replace: false });
    const found = await withPdfium({ name: 'x', bytes }, (d) => pageWords(d.glyphs(0)));
    expect(found.map((w) => w.text)).toEqual(lines.flatMap((l) => l.split(' ')));
    found.forEach((w, i) => expect(Math.abs(w.x - words[i].x) + Math.abs((w.bx ?? w.x) - words[i].x), w.text).toBeLessThan(1));
    const [out] = await toText({ name: 'x.pdf', bytes }, { layout: 'flow', dropRunning: false, pageMarks: false }, silentCtx);
    expect(new TextDecoder().decode(out.bytes).trim().replace(/\s+/g, ' ')).toBe(lines.join(' '));
  });

  it('слова латиницей стоят между собой слева направо, а вся строка — справа налево', () => {
    expect(layerText([...back('הסכם מספר 47 בין', 540, 100), ...row('Acme Trade 24', 372, 100), ...back('לבין הקונה', 369, 100)], 600)).toBe('הסכם מספר 47 בין Acme Trade 24 לבין הקונה');
    expect(layerText([...row('The words', 40, 100), ...back('שלום עולם', 145, 100), ...row('mean this', 148, 100)], 600)).toBe('The words שלום עולם mean this');
  });
});
