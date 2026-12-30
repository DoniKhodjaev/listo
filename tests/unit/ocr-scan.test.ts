import { beforeAll, describe, expect, it } from 'vitest';
import { viewClose, viewOpen, viewScan } from '@/worker/session';
import { makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

describe('Снимок страницы для чтения', () => {
  beforeAll(installNodeEnv);

  it('отдаёт яркость точек без перевода в картинку', async () => {
    await viewOpen('gray', await makePdf({ pages: 1 }));
    try {
      const { bitmap, gray } = await viewScan('gray', 0, 144, true, { gray: true });
      expect(bitmap).toBeNull();
      expect(gray).toMatchObject({ width: 1191, height: 1684 });
      expect(gray!.data).toHaveLength(1191 * 1684);
      const dark = gray!.data.filter((v) => v < 110).length;
      // Три строки текста на белом листе
      expect(dark).toBeGreaterThan(2000);
      expect(dark).toBeLessThan(40_000);
      expect(gray!.data[0]).toBeGreaterThan(250);
    } finally {
      await viewClose('gray');
    }
  });

  it('подчёркивание под буквами остаётся для чтения полосами, а линейка таблицы стирается', async () => {
    await viewOpen('rules', await makePdf({
      pages: 1, text: () => [],
      draw: async (doc, book) => {
        const page = doc.getPage(0);
        page.drawText('Договор от 15 ноября 2026 года', { x: 60, y: 700, size: 14, font: await book.file('LiberationSerif-Regular.ttf') });
        page.drawRectangle({ x: 60, y: 698, width: 190, height: 0.8 });
        page.drawRectangle({ x: 60, y: 640, width: 400, height: 0.8 });
      },
    }));
    /** Сколько столбцов на этой высоте листа закрыто краской */
    const wide = async (y: number, o: { under?: boolean }) => {
      const { gray } = await viewScan('rules', 0, 300, true, { gray: true, ...o });
      const row = Math.round(((842 - y) * 300) / 72);
      let n = 0;
      for (let x = 0; x < gray!.width; x++) if ([-1, 0, 1].some((d) => gray!.data[(row + d) * gray!.width + x] < 128)) n++;
      return n;
    };
    try {
      // 190 пунктов черты — это 790 точек
      expect(await wide(698.4, { under: true })).toBeGreaterThan(780);
      expect(await wide(698.4, {})).toBeLessThan(300);
      for (const o of [{ under: true }, {}]) expect(await wide(640.4, o)).toBe(0);
    } finally {
      await viewClose('rules');
    }
  });
});
