import { useCallback, useLayoutEffect, useRef } from 'react';

/** Сколько кнопок в каждом ряду, сверху вниз */
function rows(bar: Element) {
  const out: { y: number; n: number }[] = [];
  for (const b of bar.querySelectorAll('button')) {
    const r = b.getBoundingClientRect(), y = r.top + r.height / 2;
    if (!r.width) continue;
    const row = out.find((x) => Math.abs(x.y - y) < 8);
    if (row) row.n++;
    else out.push({ y, n: 1 });
  }
  return out.map((r) => r.n);
}
/** Все кнопки стоят в один ряд, и заголовок рядом с ними */
export const inLine = (bar: HTMLElement) => rows(bar).length < 2 && [...bar.children].every((x) => { const r = x.getBoundingClientRect(), b = bar.getBoundingClientRect(); return !r.height || Math.abs(r.top + r.height / 2 - b.top - b.height / 2) < 8; });
/** Рядов может быть несколько, но ни одна кнопка не осталась на строке без соседей */
export const inCompany = (bar: HTMLElement) => !rows(bar).includes(1);

/**
 * Строка кнопок сама решает, чем поступиться в тесноте. Сначала в ней стоит всё. Не поместилось — к ней по одной
 * прибавляются ступени, data-fit="1 2 3", пока не станет свободно. Что убирает каждая ступень, написано в стилях.
 * Поэтому раскладка не зависит ни от длины слов на выбранном языке, ни от шрифта.
 */
export function useFit(last: number, roomy: (bar: HTMLElement, step: number) => boolean) {
  const bar = useRef<HTMLElement | null>(null);
  const fit = useCallback(() => {
    const el = bar.current;
    if (!el) return;
    for (let step = 0, on = ''; step <= last; step++, on += ` ${step}`) {
      if (step) el.dataset.fit = on.trim();
      else delete el.dataset.fit;
      if (roomy(el, step)) return;
    }
  }, [last, roomy]);
  // Подписи и сами кнопки меняются вместе с тем, что на экране
  useLayoutEffect(fit);
  return useCallback((el: HTMLElement | null) => {
    bar.current = el;
    if (!el) return;
    // Не в тот же миг: иначе новая высота строки снова разбудила бы наблюдателя
    let was = 0;
    const watch = new ResizeObserver(([e]) => { if (e.contentRect.width !== was) { was = e.contentRect.width; requestAnimationFrame(fit); } });
    watch.observe(el);
    void document.fonts.ready.then(fit);
    return () => { bar.current = null; watch.disconnect(); };
  }, [fit]);
}
