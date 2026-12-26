/**
 * Экранная клавиатура. Она ложится поверх страницы, и сама страница от этого не меняется: ни её высота, ни dvh.
 * Сколько закрыто снизу, знает только visualViewport. Держим это в --keys, и всё, что прибито к нижнему краю, встаёт над клавиатурой.
 */
let covered = 0;
const heard = new Set<() => void>();
const isField = (x: EventTarget | null): x is HTMLElement => x instanceof HTMLElement && x.matches('input, textarea, select, [contenteditable="true"]');

/** Сколько точек снизу закрыто клавиатурой */
export const keysNow = () => covered;
export const onKeys = (fn: () => void) => {
  heard.add(fn);
  return () => void heard.delete(fn);
};

export function watchKeyboard(): void {
  const seen = window.visualViewport;
  const measure = () => {
    // Страницу приблизили пальцами: видно меньше, но клавиатура тут ни при чём. А на несколько десятков точек меняет высоту адресная строка
    const hidden = seen!.scale > 1.01 ? 0 : Math.round(innerHeight - seen!.offsetTop - seen!.height);
    const now = hidden > 60 ? hidden : 0;
    if (now === covered) return;
    covered = now;
    document.documentElement.style.setProperty('--keys', `${now}px`);
    document.documentElement.toggleAttribute('data-keys', now > 0);
    heard.forEach((fn) => fn());
    // Места стало меньше, и поле могло уйти за край своей панели
    const field = document.activeElement;
    if (!now || !isField(field)) return;
    field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // Когда прокручивается сама страница, нижним краем считается край экрана, а не клавиатуры. Браузер обычно поднимает поле сам, и тогда добавить нечего.
    const { top, bottom } = field.getBoundingClientRect();
    scrollBy(0, Math.max(0, Math.min(bottom + 12 - innerHeight + covered, top - 60)));
  };
  seen?.addEventListener('resize', measure);
  seen?.addEventListener('scroll', measure);

  // Вслед за касанием Android присылает ещё и «нажатие мыши». Если от касания уже открылось поле с курсором, оно увело бы курсор обратно на лист
  let finger = false;
  let opened: HTMLElement | null = null;
  addEventListener('pointerdown', (e: PointerEvent) => { finger = e.pointerType === 'touch'; opened = null; }, true);
  addEventListener('focusin', (e) => { if (finger && isField(e.target)) opened = e.target; }, true);
  addEventListener('mousedown', (e) => {
    if (opened && opened === document.activeElement && !opened.contains(e.target as Node)) e.preventDefault();
    finger = false;
    opened = null;
  }, true);
}
