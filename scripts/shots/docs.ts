// Документы-образцы для снимков экрана на сайте и в README. Все имена, номера и адреса вымышлены.
import { SAMPLES } from '@/app/samples';
import type { PdfFile } from '@/core/env';
import { lang, type Lang } from '@/i18n';
import { htmlToPdf } from '@/services/dom2pdf';
import { call } from '@/worker/client';
import { PAPERS } from './papers';

const quiet = { progress() {} };
const pdf = async (name: string, html: string, o: Partial<Parameters<typeof htmlToPdf>[1]> = {}): Promise<PdfFile> => ({
  name: `${name}.pdf`,
  bytes: await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: false, title: name, ...o }, quiet),
});

const plain = 'style="border:0;padding:0"';
const right = 'style="border:0;padding:0;text-align:right"';
const wide = 'style="text-align:justify"';
const swatches = (words: { code: string; weight: string; size: string; pack: string }) => (name: string, code: string, color: string, ink = '#1d1d1f') =>
  `<table style="margin:0 0 6mm"><tr><td style="background:${color};color:${ink};border:0;width:62%;height:62mm;padding:5mm;font-size:17pt"><b>${name}</b></td><td style="border:0;padding:4mm 6mm">${words.code} ${code}<br>${words.weight}<br>${words.size}<br>${words.pack}</td></tr></table>`;

const ruSwatch = swatches({ code: 'Артикул', weight: 'Плотность 120 г/м²', size: 'Лист 70 × 100 см', pack: 'Пачка 100 листов' });
const enSwatch = swatches({ code: 'Item', weight: 'Weight 120 g/m²', size: 'Sheet 70 × 100 cm', pack: 'Ream of 100 sheets' });

type Paper = [title: string, html: string];
export interface Papers {
  invoice: Paper;
  act: Paper;
  catalog: Paper;
  proxy: Paper;
  scan: string;
  seal: string;
  second: string;
  names: readonly [string, string];
  ring: { ring: string; ring2: string; center: string };
  stampName: string;
}

const TEXTS: Record<Lang, Papers> = {
  ...PAPERS,
  ru: {
    invoice: ['Счёт № 42', `
<table style="margin-bottom:1.6em"><tr><td ${plain}><b style="font-size:20pt;color:#0062c6">ЛИСТ</b><br>Мастерская бумаги</td><td ${right}>г. Тверь, ул. Примерная, д. 5<br>+7 900 000-00-00<br>sklad@example.com</td></tr></table>
<h1>Счёт на оплату № 42</h1>
<p>от 24 декабря 2026 г.</p>
<p><b>Плательщик:</b> ИП Орлов М. Ю., ИНН 000000000000</p>
<table><tr><th>№</th><th>Наименование</th><th>Кол-во</th><th>Цена, ₽</th><th>Сумма, ₽</th></tr>
<tr><td>1</td><td>Бумага А4, 80 г/м²</td><td>120</td><td>390,00</td><td>46 800,00</td></tr>
<tr><td>2</td><td>Картон для обложек</td><td>40</td><td>52,50</td><td>2 100,00</td></tr>
<tr><td>3</td><td>Краска штемпельная синяя</td><td>6</td><td>310,00</td><td>1 860,00</td></tr>
<tr><td>4</td><td>Доставка</td><td>1</td><td>1 200,00</td><td>1 200,00</td></tr></table>
<p style="text-align:right;font-size:14pt"><b>Итого: 51 960,00 ₽</b></p>
<p>Всего к оплате: пятьдесят одна тысяча девятьсот шестьдесят рублей 00 копеек. Без НДС.</p>
<p>Счёт действителен в течение пяти банковских дней. Товар отпускается после поступления денег на счёт поставщика.</p>
<p style="margin-top:3em">Директор ______________ / А. С. Петрова</p>
<p style="margin-top:1em">М.П.</p>`],
    act: ['Акт приёма-передачи', `
<h1 class="center">Акт приёма-передачи</h1>
<p class="center">к Договору поставки № 18 от 24 декабря 2026 г.</p>
<p ${wide}>ООО «Мастерская „Лист“» передало, а ИП Орлов Михаил Юрьевич принял следующий товар:</p>
<table><tr><th>Наименование</th><th>Количество</th><th>Состояние</th></tr><tr><td>Бумага А4, 80 г/м²</td><td>120 пачек</td><td>упаковка целая</td></tr><tr><td>Картон для обложек</td><td>40 листов</td><td>без замечаний</td></tr><tr><td>Краска штемпельная синяя</td><td>6 флаконов</td><td>без замечаний</td></tr></table>
<p ${wide}>Количество и качество товара соответствуют условиям Договора. Стороны претензий друг к другу не имеют.</p>
<p ${wide}>Акт составлен в двух экземплярах, по одному для каждой из сторон.</p>
<table style="margin-top:3em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Сдал</b><br><br><br>______________ / А. С. Петрова<br><br>М.П.</td><td ${plain}><b>Принял</b><br><br><br>______________ / М. Ю. Орлов<br><br>М.П.</td></tr></table>`],
    catalog: ['Каталог бумаги', `
<div style="background:#0062c6;color:#ffffff;padding:22mm 14mm;height:210mm"><h1 style="font-size:40pt;color:#ffffff">Цветная бумага</h1><p style="font-size:16pt">Каталог мастерской «Лист», зима 2027</p></div>
<div style="page-break-before:always"><h2>Тёплые цвета</h2>${ruSwatch('Кирпич', 'Т-01', '#bf3420', '#ffffff')}${ruSwatch('Одуванчик', 'Т-02', '#ffe066')}${ruSwatch('Персик', 'Т-03', '#f4b393')}</div>
<div style="page-break-before:always"><h2>Холодные цвета</h2>${ruSwatch('Чернила', 'Х-01', '#2b3fa8', '#ffffff')}${ruSwatch('Мята', 'Х-02', '#9fd3bd')}${ruSwatch('Туман', 'Х-03', '#c9d6da')}</div>
<div style="page-break-before:always"><h2>Как заказать</h2><p>Напишите на sklad@example.com артикул и количество пачек. Счёт пришлём в тот же день.</p><p>Самовывоз: г. Тверь, ул. Примерная, д. 5, с 10 до 18 часов.</p></div>`],
    proxy: ['Доверенность', `
<h1 class="center">Доверенность № 7</h1>
<table style="margin-bottom:1.2em"><tr><td ${plain}>г. Тверь</td><td ${right}>24 декабря 2026 г.</td></tr></table>
<p ${wide}>ООО «Мастерская „Лист“» в лице директора Петровой Анны Сергеевны, действующей на основании Устава, доверяет Соколову Илье Андреевичу получить на складе бумагу и картон по счёту № 42 и подписать накладные.</p>
<table><tr><th>Наименование</th><th>Количество</th></tr><tr><td>Бумага А4, 80 г/м²</td><td>120 пачек</td></tr><tr><td>Картон для обложек</td><td>40 листов</td></tr><tr><td>Краска штемпельная синяя</td><td>6 флаконов</td></tr></table>
<p ${wide}>Доверенность выдана без права передоверия и действует до 31 января 2027 года.</p>
<p style="margin-top:2.4em">Подпись Соколова И. А. ______________ удостоверяю.</p>
<p style="margin-top:2.4em">Директор ______________ / А. С. Петрова</p>
<p style="margin-top:1em">М.П.</p>`],
    scan: 'Скан, ',
    seal: 'М.П.',
    second: '2. Сроки и порядок поставки',
    names: ['А. С. Петрова', 'М. Ю. Орлов'],
    ring: { ring: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ', ring2: 'МАСТЕРСКАЯ БУМАГИ * ГОРОД ТВЕРЬ', center: '«ЛИСТ»' },
    stampName: 'Мастерская «Лист»',
  },
  en: {
    invoice: ['Invoice 42', `
<table style="margin-bottom:1.6em"><tr><td ${plain}><b style="font-size:20pt;color:#0062c6">LINDEN</b><br>Paper Workshop</td><td ${right}>5 Sample Street, Bristol<br>+44 20 7946 0000<br>stock@example.com</td></tr></table>
<h1>Invoice No. 42</h1>
<p>24 December 2026</p>
<p><b>Bill to:</b> Thomas Reed, Reed Bindery</p>
<table><tr><th>No.</th><th>Item</th><th>Quantity</th><th>Price, $</th><th>Amount, $</th></tr>
<tr><td>1</td><td>A4 paper, 80 g/m²</td><td>120</td><td>4.90</td><td>588.00</td></tr>
<tr><td>2</td><td>Cover board</td><td>40</td><td>1.25</td><td>50.00</td></tr>
<tr><td>3</td><td>Blue stamp ink</td><td>6</td><td>7.50</td><td>45.00</td></tr>
<tr><td>4</td><td>Delivery</td><td>1</td><td>16.00</td><td>16.00</td></tr></table>
<p style="text-align:right;font-size:14pt"><b>Total: $699.00</b></p>
<p>Amount due: six hundred ninety-nine dollars and 00 cents.</p>
<p>This invoice is valid for five banking days. Goods are released once the payment has arrived.</p>
<p style="margin-top:3em">Director ______________ / Grace Linden</p>
<p style="margin-top:1em">Seal</p>`],
    act: ['Delivery Note', `
<h1 class="center">Delivery Note</h1>
<p class="center">to Supply Agreement No. 18 of 24 December 2026</p>
<p ${wide}>Linden Paper Workshop Ltd has handed over, and Thomas Reed, trading as Reed Bindery, has accepted the following goods:</p>
<table><tr><th>Item</th><th>Quantity</th><th>Condition</th></tr><tr><td>A4 paper, 80 g/m²</td><td>120 reams</td><td>packaging intact</td></tr><tr><td>Cover board</td><td>40 sheets</td><td>no remarks</td></tr><tr><td>Blue stamp ink</td><td>6 bottles</td><td>no remarks</td></tr></table>
<p ${wide}>The quantity and quality of the goods meet the terms of the Agreement. Neither party has any claims against the other.</p>
<p ${wide}>This note is made in two copies, one for each party.</p>
<table style="margin-top:3em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Handed over by</b><br><br><br>______________ / Grace Linden<br><br>Seal</td><td ${plain}><b>Accepted by</b><br><br><br>______________ / Thomas Reed<br><br>Seal</td></tr></table>`],
    catalog: ['Paper Catalog', `
<div style="background:#0062c6;color:#ffffff;padding:22mm 14mm;height:210mm"><h1 style="font-size:40pt;color:#ffffff">Colored paper</h1><p style="font-size:16pt">Linden Paper Workshop, winter 2027</p></div>
<div style="page-break-before:always"><h2>Warm colors</h2>${enSwatch('Brick', 'W-01', '#bf3420', '#ffffff')}${enSwatch('Dandelion', 'W-02', '#ffe066')}${enSwatch('Peach', 'W-03', '#f4b393')}</div>
<div style="page-break-before:always"><h2>Cool colors</h2>${enSwatch('Ink', 'C-01', '#2b3fa8', '#ffffff')}${enSwatch('Mint', 'C-02', '#9fd3bd')}${enSwatch('Mist', 'C-03', '#c9d6da')}</div>
<div style="page-break-before:always"><h2>How to order</h2><p>Write to stock@example.com with the item number and the number of reams. We send the invoice the same day.</p><p>Collection: 5 Sample Street, Bristol, 10 am to 6 pm.</p></div>`],
    proxy: ['Letter of Authority', `
<h1 class="center">Letter of Authority No. 7</h1>
<table style="margin-bottom:1.2em"><tr><td ${plain}>Bristol</td><td ${right}>24 December 2026</td></tr></table>
<p ${wide}>Linden Paper Workshop Ltd, represented by its director Grace Linden, authorizes Oliver Hayes to collect paper and board from the warehouse under invoice No. 42 and to sign the delivery notes.</p>
<table><tr><th>Item</th><th>Quantity</th></tr><tr><td>A4 paper, 80 g/m²</td><td>120 reams</td></tr><tr><td>Cover board</td><td>40 sheets</td></tr><tr><td>Blue stamp ink</td><td>6 bottles</td></tr></table>
<p ${wide}>This authority may not be passed on to anyone else and is valid until 31 January 2027.</p>
<p style="margin-top:2.4em">Signature of Oliver Hayes ______________ confirmed.</p>
<p style="margin-top:2.4em">Director ______________ / Grace Linden</p>
<p style="margin-top:1em">Seal</p>`],
    scan: 'Scan, ',
    seal: 'Seal',
    second: '2. Delivery',
    names: ['Grace Linden', 'Thomas Reed'],
    ring: { ring: 'LINDEN PAPER WORKSHOP LIMITED', ring2: 'PAPER AND BOARD * BRISTOL', center: 'LINDEN' },
    stampName: 'Linden Workshop',
  },
};
export const words = () => TEXTS[lang()];

const make = (k: 'invoice' | 'act' | 'catalog' | 'proxy', o?: Partial<Parameters<typeof htmlToPdf>[1]>) => pdf(words()[k][0], words()[k][1], o);
export const contract = () => pdf(SAMPLES[lang()].title, SAMPLES[lang()].html, { numbers: true });
export const invoice = () => make('invoice');
export const act = () => make('act');
export const catalog = () => make('catalog', { margin: 15, font: 'arial' });
export const proxy = () => make('proxy');

/** Скан: лист лёг криво, бумага серая, края тёмные */
export async function scanOf(f: PdfFile, tilt = 1.4): Promise<PdfFile> {
  const [r] = await call('rasterize', [f, { dpi: 200, look: 'scan', quality: 0.82, keepText: false, tilt, noise: 0.45, grayScan: true }]);
  // Названия документов на других языках и после запятой остаются с большой буквы
  const name = lang() === 'ru' ? f.name[0].toLowerCase() + f.name.slice(1) : f.name;
  return { name: words().scan + name, bytes: r.bytes };
}

export async function stamp(wear = 0.3, seed = 11, dpi = 600): Promise<{ png: Uint8Array; width: number; height: number }> {
  const ring = { shape: 'round' as const, color: '#2b3fa8', size: 40, big: true, border: 2 as const, star: true, bold: true, font: 'arial', ...words().ring };
  return call('wornStamp', [await call('makeStamp', [ring]), { strength: wear, seed, dpi }]);
}
