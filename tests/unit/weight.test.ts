import { beforeAll, describe, expect, it } from 'vitest';
import { FontBook, newPdf, type Face } from '@/core/doc';
import { bodyOf, boldOf, type Weighed } from '@/core/scan/weight';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

describe('жирность по количеству краски', () => {
  const SIZE = 11;
  let [thin, fat]: Face[] = [];
  beforeAll(async () => {
    const book = new FontBook(await newPdf());
    [thin, fat] = [await book.face('arial'), await book.face('arial', { bold: true })];
  });
  /** Строка, краска которой расплылась на столько пунктов за край буквы. Слова со звёздочкой жирные. */
  const row = (text: string, soak: number, light = false): Weighed[] => text.split(' ').map((t) => {
    const word = t.replace('*', '');
    const [a, b] = [bodyOf(thin, word, SIZE), bodyOf(fat, word, SIZE)];
    const own = t === word ? a : b;
    return { letters: word.length, mass: own.area + (light ? -soak : soak) * own.edge, thin: a, fat: b, light };
  });
  const plain = ['Поставщик обязуется передать Покупателю товар', 'надлежащего качества согласно условиям договора', 'а Покупатель обязуется принять его и оплатить'];
  const marks = (text: string) => text.split(' ').map((t) => t.includes('*'));

  it.each([['чистый скан', 0], ['копия: краска расплылась', 0.12], ['бледный снимок: краски не хватает', -0.06]])('%s: жирные слова узнаются, обычные остаются обычными', (_, soak) => {
    const mixed = 'Срок поставки: *десять *рабочих *дней со дня оплаты';
    expect(boldOf([...plain, mixed].map((t) => row(t, soak)))).toEqual([...plain, mixed].map(marks));
  });

  it('белые буквы от расплывшейся краски не толстеют, а худеют', () => {
    const head = '*Наименование *товара *Цена *Сумма';
    const [, , , got] = boldOf([...plain.map((t) => row(t, 0.12)), row(head, 0.12, true)]);
    expect(got).toEqual(marks(head));
    const [, , , calm] = boldOf([...plain.map((t) => row(t, 0.12)), row(head.replaceAll('*', ''), 0.12, true)]);
    expect(calm).toEqual([false, false, false, false]);
  });

  it('одно слово, на котором лежит печать, жирным не становится', () => {
    const [line, ...rest] = plain.map((t) => row(t, 0));
    line[2] = { ...line[2], mass: line[2].mass * 3.5 };
    expect(boldOf([line, ...rest]).flat()).not.toContain(true);
  });
});
