import { describe, expect, it } from 'vitest';
import { rank } from '@/app/find';
import { PLACES, TOOLS } from '@/tools/registry';

const list = [...PLACES, ...TOOLS].map((t) => ({ title: t.title, lead: t.lead, words: t.words ?? '' }));
const top = (q: string, n = 1) => rank(list, q).slice(0, n).map((x) => x.title);

describe('поиск инструмента', () => {
  it.each([
    ['склеить', 'Объединить'], ['соединить', 'Объединить'], ['сжать', 'Сжать'], ['уменьшить', 'Сжать'], ['повернуть', 'Повернуть'], ['ворд', 'Word, Excel, PowerPoint в PDF'],
    ['распознать', 'Распознать текст'], ['ocr', 'Распознать текст'], ['водяной знак', 'Водяной знак'], ['пароль', 'Поставить пароль'], ['нумерация', 'Номера страниц'], ['qr', 'QR-код и штрихкод'], ['сравнить', 'Сравнить два файла'],
  ])('%s → %s', (q, title) => expect(top(q)).toEqual([title]));

  it('ё и е равны, регистр не важен, окончания не мешают', () => {
    expect(top('ЧЕРНО-БЕЛЫЙ', 3)).toEqual(top('чёрно-белый', 3));
    expect(rank(list, 'печати').map((x) => x.title)).toContain('Печать и подпись');
  });

  it('все слова запроса должны совпасть', () => expect(rank(list, 'пароль жираф')).toEqual([]));
  it('пустой запрос отдаёт всё', () => expect(rank(list, '  ')).toHaveLength(list.length));
});
