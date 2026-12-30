import { beforeAll, describe, expect, it } from 'vitest';
import { inOrder, layerText } from '@/core/layout';
import { applyOcr, type LayerWord } from '@/core/ops/text';
import { withPdfium } from '@/core/pdfium';
import { makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

const RU = 'Весной прошлого года жители нашего города впервые увидели на набережной новый мост, который строители сдали на месяц раньше намеченного срока. По нему уже прошли тысячи пешеходов, а осенью откроют движение машин. Архитектор рассказал, что форму опор подсказала сама река: они похожи на волны, которые набегают на берег. Вечером мост светится, и его огни отражаются в воде. Туристы приходят сюда за красивыми снимками, а местные назначают здесь встречи. На открытии выступил городской оркестр, и люди ещё долго не расходились по домам. Следующим летом рядом появится парк с тремя площадками для детей, длинной аллеей и причалом для лодок.';
const DE = 'Im Frühling des vergangenen Jahres sahen die Bewohner unserer Stadt am Ufer zum ersten Mal die neue Brücke, die von den Arbeitern einen Monat früher als geplant übergeben wurde. Tausende Fußgänger sind schon darüber gegangen, und im Herbst wird sie für Autos geöffnet. Der Architekt erzählte, dass der Fluss selbst ihm die Form der Pfeiler gezeigt habe: Sie erinnern an Wellen, die ans Ufer laufen. Am Abend leuchtet die Brücke, und ihre Lichter spiegeln sich im Wasser.';
const HE = 'באביב של השנה שעברה ראו תושבי העיר שלנו בפעם הראשונה את הגשר החדש שהבנאים מסרו חודש לפני המועד. אלפי הולכי רגל כבר עברו עליו (כולל ילדים) ובסתיו ייפתח הגשר גם למכוניות. האדריכל סיפר שהנהר עצמו לימד אותו את צורת העמודים והם דומים לגלים שרצים אל החוף. בערב הגשר מאיר והאורות שלו משתקפים במים. תיירים באים לכאן לצלם תמונות יפות ובני המקום קובעים כאן פגישות. בטקס הפתיחה ניגנה תזמורת העיר והאנשים לא מיהרו ללכת הביתה. בקיץ הבא ייפתח לידו פארק עם 3 מגרשים לילדים ושדרה ארוכה ומזח לסירות.';

/** Набрать текст колонкой шириной w: буква 5 точек, пробел 3 */
function fill(text: string, x: number, y: number, w: number): LayerWord[] {
  let [at, by] = [x, y];
  return text.split(' ').map((t) => {
    const width = t.length * 5;
    if (at > x && at + width > x + w) [at, by] = [x, by + 13];
    const word = { text: t, x: at, y: by - 8, w: width, h: 10, by, size: 10 };
    at += width + 3;
    return word;
  });
}
/** Тот же текст в несколько колонок с просветом 20 точек: words — сколько слов в каждой, down — на сколько она ниже первой */
function columns(text: string, words: number[], down: number[] = []): LayerWord[][] {
  const list = text.split(' ');
  const w = (495 - 20 * (words.length - 1)) / words.length;
  return words.map((n, i) => fill(list.splice(0, n).join(' '), 50 + i * (w + 20), 100 + (down[i] ?? 0), w));
}
const mirrored = (words: LayerWord[]) => words.map((w) => ({ ...w, x: 595 - w.x - w.w }));
/** Лист читают полосами: слова строки подряд, из какой бы колонки они ни были */
const byRows = (words: LayerWord[], back = false) => [...words].sort((a, b) => a.by! - b.by! || (back ? b.x - a.x : a.x - b.x));
/** Два слова в конце каждой строки и два в начале следующей */
const overEnds = (flow: LayerWord[]) => flow.flatMap((w, i) => (i > 1 && w.by! > flow[i - 1].by! ? [flow.slice(i - 2, i + 2).map((v) => v.text).join(' ')] : []));

/** Каких фраз не нашёл поиск после распознавания */
async function missing(words: LayerWord[], phrases: string[], rotate = 0): Promise<string[]> {
  const blank = await makePdf({ pages: 1, text: () => [], rotate, size: rotate % 180 ? [842, 595] : [595, 842] });
  const { bytes } = await applyOcr(blank, { pages: [{ index: 0, words, trust: 95 }], replace: false });
  return withPdfium({ name: 'x', bytes }, (d) => phrases.filter((p) => !d.find(0, p).length));
}

describe('порядок слов в слое распознавания', () => {
  const SHEETS: Record<string, LayerWord[][]> = {
    'две колонки': columns(RU, [46, 47]),
    'правая колонка ниже на полстроки': columns(RU, [46, 47], [0, 6.5]),
    'три колонки': columns(RU, [31, 31, 31]),
    'четыре колонки': columns(`${RU} ${DE}`, [42, 42, 42, 42]),
    'колонки разной высоты под общим заголовком': [fill('Новый мост открыли раньше срока', 210, 70, 200), ...columns(RU, [60, 33])],
    'колонки на двух языках': [fill(RU, 50, 100, 235), fill(DE, 310, 100, 235)],
    'немецкие колонки, где много слов с заглавной': columns(DE, [38, 37]),
  };
  it.each(Object.entries(SHEETS))('%s: фраза через конец строки находится поиском', async (_, flows) => {
    const phrases = flows.flatMap(overEnds);
    expect(phrases.length).toBeGreaterThan(8);
    expect(await missing(byRows(flows.flat()), phrases)).toEqual([]);
  });

  it('на повёрнутой странице колонки читаются так же', async () => {
    const flows = columns(RU, [46, 47]);
    expect(await missing(byRows(flows.flat()), flows.flatMap(overEnds), 90)).toEqual([]);
  });

  it('письмо справа налево: находятся слова, скобки и фразы через конец строки, а правая колонка идёт первой', async () => {
    const flows = [fill(HE.split(' ').slice(0, 44).join(' '), 130, 100, 160), fill(HE.split(' ').slice(44).join(' '), 310, 100, 160)].map(mirrored);
    const words = byRows(flows.flat(), true);
    expect(await missing(words, [...HE.split(' '), '(כולל ילדים)', ...flows.flatMap(overEnds)])).toEqual([]);
    expect(inOrder(words, 595).map((w) => w.text).join(' ')).toBe(HE);
  });

  const cells = (rows: string[][], x: number[], y: number, step: number) => rows.map((r, i) => r.flatMap((c, k) => fill(c, x[k], y + i * step, 400)));
  const GOODS = [['Наименование товара', 'Количество', 'Цена', 'Сумма'], ['Стол письменный угловой', '12', '1 450 000', '17 400 000'], ['Кресло офисное с подголовником', '24', '890 000', '21 360 000'], ['Шкаф для документов', '6', '2 100 000', '12 600 000'], ['Тумба выкатная', '12', '640 000', '7 680 000'], ['Лампа настольная', '24', '185 000', '4 440 000'], ['Доставка и сборка мебели', '1', '900 000', '900 000']];
  const ROWS: Record<string, LayerWord[][]> = {
    анкета: cells([['Полное наименование организации', 'Общество с ограниченной ответственностью'], ['Сокращённое наименование организации', 'ООО «Садовый дом»'], ['Юридический адрес организации', 'город Ташкент, улица Навои, дом 12'], ['Почтовый адрес для писем', 'город Ташкент, улица Навои, дом 14'], ['Руководитель и его должность', 'Каримов Рустам Анварович, директор'], ['Главный бухгалтер организации', 'Юсупова Дилором Шавкатовна'], ['Телефон для связи с бухгалтерией', '+998 90 123-45-67'], ['Банк, в котором открыт счёт', 'АКБ «Банк развития» города Ташкента'], ['Расчётный счёт организации', '20208000900123456001'], ['Основание, на котором действует', 'Устав, утверждённый 12 марта 2019 года'], ['Вид деятельности организации', 'торговля мебелью и товарами для дома'], ['Дата заполнения этой анкеты', '14 сентября 2026 года']], [50, 310], 100, 22),
    счёт: cells(GOODS, [50, 300, 380, 470], 100, 18),
    оглавление: cells(Array.from({ length: 14 }, (_, i) => [`${i + 1}. ${['Предмет договора', 'Цена и порядок расчётов', 'Сроки и условия поставки', 'Права и обязанности сторон'][i % 4]} ${'.'.repeat(40)}`, String(i * 3 + 2)]), [50, 530], 100, 16),
  };
  it.each(Object.entries(ROWS))('%s: слова остаются строка за строкой', (_, flows) => {
    expect(inOrder(byRows(flows.flat()), 595).map((w) => w.text).join(' ')).toBe(flows.flat().map((w) => w.text).join(' '));
  });

  it('таблица под колонками читается по строкам, а колонки по очереди', () => {
    const flows = [...columns(RU, [46, 47]), ...cells(GOODS, [50, 300, 380, 470], 300, 18)];
    const words = byRows(flows.flat());
    expect(inOrder(words, 595).map((w) => w.text).join(' ')).toBe(flows.flat().map((w) => w.text).join(' '));
  });
});

it('китайскую анкету, где в клетке одно слово, не принимает за лист, снятый под углом', () => {
  const rows = [['姓名', '王小明和他的妻子李美丽'], ['出生日期地点', '北京市'], ['职业', '花园用品公司的销售经理'], ['工作单位名称', '花园社'], ['地址', '北京市朝阳区建国路十二号'], ['联系电话号码', '一三八零'], ['备注', '每月至少帮忙两个小时以上'], ['申请提交日期', '九月']];
  const words = rows.flatMap((r, i) => r.map((text, k) => ({ text, x: 50 + k * 100, y: 91 + i * 16, w: text.length * 11, h: 11, by: 100 + i * 16, size: 11 })));
  expect(layerText(words, 595).split('\n')).toEqual(rows.map((r) => r.join('\t')));
});
