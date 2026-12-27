import { lang, type Lang } from '@/i18n';
import { addBytes, useDesk } from './desk';
import { toastError } from './toast';

/** Образец договора: попробовать инструменты, не доставая свои документы. Имена и адреса придуманы. */
export const SAMPLES: Record<Lang, { title: string; html: string }> = {
  ru: { title: /* ru */ 'Договор поставки № 18', html: /* ru */ `
<h1 class="center">Договор поставки № 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">г. Тверь</td><td style="border:0;padding:0;text-align:right">24 декабря 2026 г.</td></tr></table>
<p style="text-align:justify">ООО «Мастерская „Лист“», именуемое в дальнейшем «Поставщик», в лице директора Петровой Анны Сергеевны, действующей на основании Устава, с одной стороны, и ИП Орлов Михаил Юрьевич, именуемый в дальнейшем «Покупатель», с другой стороны, заключили настоящий Договор о нижеследующем.</p>
<h2>1. Предмет договора</h2>
<p style="text-align:justify">1.1. Поставщик обязуется передать в собственность Покупателя бумагу и расходные материалы, а Покупатель обязуется принять товар и оплатить его в порядке, установленном Договором.</p>
<p style="text-align:justify">1.2. Наименование, количество и цена товара указаны в таблице.</p>
<table><tr><th>Наименование</th><th>Количество</th><th>Цена, ₽</th><th>Сумма, ₽</th></tr><tr><td>Бумага А4, 80 г/м²</td><td>120 пачек</td><td>390,00</td><td>46 800,00</td></tr><tr><td>Картон для обложек</td><td>40 листов</td><td>52,50</td><td>2 100,00</td></tr><tr><td>Краска штемпельная синяя</td><td>6 флаконов</td><td>310,00</td><td>1 860,00</td></tr><tr><th>Итого</th><th></th><th></th><th>50 760,00</th></tr></table>
<h2>2. Сроки и порядок поставки</h2>
<p style="text-align:justify">2.1. Поставка осуществляется в течение десяти рабочих дней после получения предоплаты в размере 30% от суммы Договора.</p>
<p style="text-align:justify">2.2. Товар доставляется по адресу: г. Тверь, ул. Примерная, д. 5. Контактный телефон: +7 900 000-00-00, почта: sklad@example.com.</p>
<h2>3. Ответственность сторон</h2>
<p style="text-align:justify">3.1. За нарушение сроков поставки Поставщик уплачивает пеню в размере 0,1% от стоимости не поставленного в срок товара за каждый день просрочки.</p>
<p style="text-align:justify">3.2. Стороны освобождаются от ответственности, если неисполнение обязательств вызвано обстоятельствами непреодолимой силы.</p>
<h2>4. Заключительные положения</h2>
<p style="text-align:justify">4.1. Договор вступает в силу с момента подписания и действует до полного исполнения обязательств. Споры решаются путём переговоров, а при недостижении согласия передаются в суд.</p>
<p style="text-align:justify">4.2. Договор составлен в двух экземплярах, имеющих одинаковую юридическую силу, по одному для каждой из сторон.</p>
<h2>5. Подписи сторон</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Поставщик</b><br>ООО «Мастерская „Лист“»<br>ИНН 0000000000<br><br><br>______________ / А. С. Петрова<br><br>М.П.</td><td style="border:0;padding:0"><b>Покупатель</b><br>ИП Орлов М. Ю.<br>ИНН 000000000000<br><br><br>______________ / М. Ю. Орлов<br><br>М.П.</td></tr></table>` },
  en: { title: 'Supply Agreement No. 18', html: `
<h1 class="center">Supply Agreement No. 18</h1>
<table style="margin-bottom:1.2em"><tr><td style="border:0;padding:0">Bristol</td><td style="border:0;padding:0;text-align:right">24 December 2026</td></tr></table>
<p style="text-align:justify">Linden Paper Workshop Ltd, represented by its director Grace Linden (the “Supplier”), and Thomas Reed, trading as Reed Bindery (the “Buyer”), have agreed as follows.</p>
<h2>1. Subject of the agreement</h2>
<p style="text-align:justify">1.1. The Supplier will deliver paper and consumables to the Buyer, and the Buyer will accept the goods and pay for them as set out in this Agreement.</p>
<p style="text-align:justify">1.2. The goods, quantities and prices are listed in the table.</p>
<table><tr><th>Item</th><th>Quantity</th><th>Price, $</th><th>Amount, $</th></tr><tr><td>A4 paper, 80 g/m²</td><td>120 reams</td><td>4.90</td><td>588.00</td></tr><tr><td>Cover board</td><td>40 sheets</td><td>1.25</td><td>50.00</td></tr><tr><td>Blue stamp ink</td><td>6 bottles</td><td>7.50</td><td>45.00</td></tr><tr><th>Total</th><th></th><th></th><th>683.00</th></tr></table>
<h2>2. Delivery</h2>
<p style="text-align:justify">2.1. The goods are delivered within ten working days after the Supplier receives a deposit of 30% of the total amount.</p>
<p style="text-align:justify">2.2. Delivery address: 5 Sample Street, Bristol. Phone: +44 20 7946 0000, email: stock@example.com.</p>
<h2>3. Liability</h2>
<p style="text-align:justify">3.1. For late delivery the Supplier pays a penalty of 0.1% of the value of the undelivered goods for each day of delay.</p>
<p style="text-align:justify">3.2. Neither party is liable for a failure to perform caused by circumstances beyond its reasonable control.</p>
<h2>4. Final provisions</h2>
<p style="text-align:justify">4.1. This Agreement takes effect on the date of signature and remains in force until both parties have met their obligations. Disputes are settled by negotiation and, if no agreement is reached, by the courts.</p>
<p style="text-align:justify">4.2. This Agreement is made in two copies of equal legal force, one for each party.</p>
<h2>5. Signatures</h2>
<table style="margin-top:1em"><tr><td style="border:0;width:50%;padding:0 1em 0 0"><b>Supplier</b><br>Linden Paper Workshop Ltd<br>Company No. 00000000<br><br><br>______________ / Grace Linden<br><br>Seal</td><td style="border:0;padding:0"><b>Buyer</b><br>Thomas Reed, Reed Bindery<br>Company No. 00000000<br><br><br>______________ / Thomas Reed<br><br>Seal</td></tr></table>` },
};

async function make(after?: Promise<unknown>): Promise<void> {
  const { title, html } = SAMPLES[lang()];
  const name = `${title}.pdf`;
  useDesk.setState((s) => ({ loading: s.loading + 1 }));
  try {
    await after;
    if (useDesk.getState().files.some((f) => f.name === name)) return;
    const { htmlToPdf } = await import('@/services/dom2pdf');
    const bytes = await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: true, title }, { progress() {} });
    addBytes([{ name, bytes }]);
  } catch (e) {
    toastError(e);
  } finally {
    useDesk.setState((s) => ({ loading: s.loading - 1 }));
  }
}

let making: Promise<void> | undefined;
/** Положить образец на стол, если нужно, после чего-то ещё. Нажали дважды — он всё равно один. */
export const addSample = (after?: Promise<unknown>): Promise<void> => (making ??= make(after).finally(() => { making = undefined; }));
