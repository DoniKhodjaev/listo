// Лист, о котором длинный ролик: договор на одной странице. Имена и адреса вымышлены.
import type { Lang } from '@/i18n';

interface Deed {
  html: string;
  title: string;
  /** Что отметят маркером */
  mark: string;
  /** Какое слово заменят и на какое */
  word: [from: string, to: string];
  /** Перед какими словами стоит черта для подписи и где место печати */
  names: [string, string];
  seal: string;
}

const line = '______________';
const cell = 'style="border:0;width:50%;padding:0 1em 0 0"';
const plain = 'style="border:0;padding:0"';
const right = 'style="border:0;padding:0;text-align:right"';
const wide = 'style="text-align:justify"';

const SHEETS: Record<'ru' | 'en', Deed> = {
  ru: {
    html: `<h1 class="center" style="margin-bottom:.9em">Договор поставки № 18</h1>
<table style="margin-bottom:1.3em"><tr><td ${plain}>г. Тверь</td><td ${right}>24 декабря 2026 г.</td></tr></table>
<p ${wide}>ООО «Мастерская „Лист“» (Поставщик) и ИП Орлов М. Ю. (Покупатель) заключили этот договор.</p>
<h2>1. Предмет</h2>
<p ${wide}>Поставщик передаёт Покупателю бумагу и картон, а Покупатель принимает их и оплачивает.</p>
<h2>2. Сроки</h2>
<p ${wide}>Товар поставляется в течение десяти рабочих дней после оплаты.</p>
<h2>3. Ответственность</h2>
<p ${wide}>За каждый день просрочки Поставщик платит 0,1% от стоимости товара.</p>
<p ${wide}>Договор составлен в двух экземплярах, по одному для каждой стороны.</p>
<table style="margin-top:3.4em"><tr><td ${cell}><b>Поставщик</b><br><br><br>${line} / А. С. Петрова<br><br>М.П.</td><td ${plain}><b>Покупатель</b><br><br><br>${line} / М. Ю. Орлов<br><br>М.П.</td></tr></table>`,
    title: 'Договор', mark: 'в течение десяти рабочих дней', word: ['десяти', 'пяти'], names: ['А. С. Петрова', 'М. Ю. Орлов'], seal: 'М.П.',
  },
  en: {
    html: `<h1 class="center" style="margin-bottom:.9em">Supply Agreement No. 18</h1>
<table style="margin-bottom:1.3em"><tr><td ${plain}>Bristol</td><td ${right}>24 December 2026</td></tr></table>
<p ${wide}>Linden Paper Workshop Ltd (the Supplier) and Thomas Reed, trading as Reed Bindery (the Buyer), have made this agreement.</p>
<h2>1. Subject</h2>
<p ${wide}>The Supplier delivers paper and cardboard to the Buyer, and the Buyer accepts and pays for them.</p>
<h2>2. Delivery</h2>
<p ${wide}>The goods are delivered within ten working days of payment.</p>
<h2>3. Liability</h2>
<p ${wide}>For each day of delay the Supplier pays 0.1% of the value of the goods.</p>
<p ${wide}>This agreement is made in two copies, one for each party.</p>
<table style="margin-top:3.4em"><tr><td ${cell}><b>Supplier</b><br><br><br>${line} / Grace Linden<br><br>Seal</td><td ${plain}><b>Buyer</b><br><br><br>${line} / Thomas Reed<br><br>Seal</td></tr></table>`,
    title: 'Agreement', mark: 'within ten working days', word: ['ten', 'five'], names: ['Grace Linden', 'Thomas Reed'], seal: 'Seal',
  },
};

/** Ролики сняты на двух языках, для остальных берём английский лист */
export const DEED: Record<Lang, Deed> = { ...SHEETS, de: SHEETS.en, es: SHEETS.en, fr: SHEETS.en, pt: SHEETS.en };
