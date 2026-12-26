// Пометки в договоре-образце: ими занят живой лист на сайте, и они же видны на снимках просмотра.
import type { Lang } from '@/i18n';

interface Reading {
  /** Слова из пунктов 2 и 3 и чем они отмечены: цвет маркера или линия */
  marks: Record<string, string>;
  /** Слова, о которых переписка: первым пишет покупатель, ему отвечает поставщик */
  about: string;
  talk: [string, string];
}

export const READING: Record<Lang, Reading> = {
  en: {
    marks: { 'within ten working days': '#ffe066', '0.1% of the value of the undelivered goods': '#ffc9de', 'circumstances beyond its reasonable control': 'underline' },
    about: '0.1% of the value of the undelivered goods',
    talk: ['Let’s make it 0.2%, as in our last agreement.', 'Fine, I’ll change it before we sign.'],
  },
  ru: {
    marks: { 'в течение десяти рабочих дней': '#ffe066', '0,1% от стоимости не поставленного в срок товара': '#ffc9de', 'обстоятельствами непреодолимой силы': 'underline' },
    about: '0,1% от стоимости не поставленного в срок товара',
    talk: ['Давайте 0,2%, как в прошлом договоре.', 'Хорошо, исправлю до подписания.'],
  },
};
