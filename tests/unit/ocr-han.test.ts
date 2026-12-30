import { describe, expect, it } from 'vitest';
import { parted, tongues } from '@/core/ocr/han';
import type { Letter } from '@/core/ocr/letters';
import { read, sheet, type Row } from './ocr-page';

describe('Иероглифы рядом с другим письмом', () => {
  it('решает, кому какие языки: латиницу модель знает сама, а остальным оставляет их', () => {
    expect(tongues(['jpn', 'eng'])).toEqual({ han: true, rest: [] });
    expect(tongues(['chi_sim', 'rus', 'eng'])).toEqual({ han: true, rest: ['rus', 'eng'] });
    expect(tongues(['rus', 'eng'])).toEqual({ han: false, rest: ['rus', 'eng'] });
    expect(tongues(['chi_tra', 'kor'])).toEqual({ han: true, rest: ['kor'] });
  });

  it('надпись кончается у пробела, который прочла модель, и соседнее слово остаётся целым', () => {
    const rows: Row[] = [{ text: '本契約書,телефон', x: 100, y: 200 }];
    const { strips: [s] } = sheet(rows);
    const [{ letters }] = read(s, rows, 0.98);
    const [comma, next] = [letters[4], letters[5]];
    const gap = (comma.x1 + next.x0) / 2;
    const { words, bare } = parted([...letters.slice(0, 5), { c: ' ', p: 0.9, x0: gap - 2, x1: gap + 2 }], s);
    expect(words.map((w) => w.text)).toEqual(['本契約書,']);
    const left = (l: Letter) => bare.look.top.subarray(Math.ceil(l.x0) + 1, Math.floor(l.x1) - 1).every((v) => v !== 255);
    expect(letters.map(left)).toEqual([false, false, false, false, false, true, true, true, true, true, true, true]);
  });
});
