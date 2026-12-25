import { texts } from '@/i18n';

import type { Choice } from '@/ui/kit';

/** Наложения из стандарта PDF: так их понимают все программы */
export const BLENDS: { title: string; options: Choice[] }[] = texts([
  { title: 'Основные', options: [['normal', 'Обычное'], ['multiply', 'Умножение: как чернила на бумаге']] },
  { title: 'Темнее', options: [['darken', 'Затемнение'], ['color-burn', 'Затемнение основы']] },
  { title: 'Светлее', options: [['screen', 'Экран'], ['lighten', 'Осветление'], ['color-dodge', 'Осветление основы']] },
  { title: 'Контраст', options: [['overlay', 'Перекрытие'], ['soft-light', 'Мягкий свет'], ['hard-light', 'Жёсткий свет']] },
  { title: 'Разница', options: [['difference', 'Разница'], ['exclusion', 'Исключение']] },
  { title: 'Цвет', options: [['hue', 'Цветовой тон'], ['saturation', 'Насыщенность'], ['color', 'Цветность'], ['luminosity', 'Яркость']] },
]);
