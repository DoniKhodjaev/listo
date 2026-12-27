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
  es: {
    marks: { 'en un plazo de diez días hábiles': '#ffe066', '0,1\u00a0% del valor de la mercancía no entregada': '#ffc9de', 'causas de fuerza mayor': 'underline' },
    about: '0,1\u00a0% del valor de la mercancía no entregada',
    talk: ['Pongamos un 0,2\u00a0%, como en el contrato anterior.', 'De acuerdo, lo cambio antes de firmar.'],
  },
  de: {
    marks: { 'innerhalb von zehn Werktagen': '#ffe066', '0,1\u00a0% des Werts der nicht gelieferten Ware': '#ffc9de', 'auf höherer Gewalt beruht': 'underline' },
    about: '0,1\u00a0% des Werts der nicht gelieferten Ware',
    talk: ['Nehmen wir 0,2\u00a0%, wie im letzten Vertrag.', 'Gut, ich ändere es vor der Unterschrift.'],
  },
  fr: {
    marks: { 'dans un délai de dix jours ouvrés': '#ffe066', '0,1\u00a0% de la valeur des marchandises non livrées': '#ffc9de', 'un cas de force majeure': 'underline' },
    about: '0,1\u00a0% de la valeur des marchandises non livrées',
    talk: ['Mettons 0,2\u00a0%, comme dans notre dernier contrat.', 'D’accord, je corrige avant la signature.'],
  },
  pt: {
    marks: { 'em até dez dias úteis': '#ffe066', '0,1% do valor das mercadorias não entregues': '#ffc9de', 'motivo de força maior': 'underline' },
    about: '0,1% do valor das mercadorias não entregues',
    talk: ['Vamos pôr 0,2%, como no último contrato.', 'Certo, corrijo antes de assinar.'],
  },
};
