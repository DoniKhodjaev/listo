/** Языки переводчика. Словари лежат в mt-models.json, и каждый связывает язык с английским. */
import { lang, texts } from '@/i18n';

const NAMES: [code: string, title: string][] = texts([
  ['en', 'Английский'], ['ru', 'Русский'], ['de', 'Немецкий'], ['fr', 'Французский'], ['es', 'Испанский'], ['it', 'Итальянский'], ['pt', 'Португальский'],
  ['pl', 'Польский'], ['uk', 'Украинский'], ['nl', 'Нидерландский'], ['ro', 'Румынский'], ['tr', 'Турецкий'], ['vi', 'Вьетнамский'], ['id', 'Индонезийский'],
  ['zh', 'Китайский'], ['ja', 'Японский'], ['ko', 'Корейский'],
]);
const only = (codes: string) => NAMES.filter(([c]) => codes.split(' ').includes(c));

/** Арабского нет: в PDF он хранится слева направо, и порядок слов восстановить не получается */
export const MT_FROM = only('en ru de fr es it pt zh ja ko');
export const MT_TO = only('en ru de fr es it pt pl uk nl ro tr vi id');

export const title = (code: string) => NAMES.find(([c]) => c === code)?.[1] ?? code;
/** Название языка посреди фразы: по-русски оно пишется с маленькой буквы */
export const within = (code: string) => (lang() === 'ru' ? title(code).toLowerCase() : title(code));
