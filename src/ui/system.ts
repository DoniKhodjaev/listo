/** На какой системе открыт Listo: от неё зависят подсказки, команды и файл, который предложит сайт */
export type System = 'windows' | 'mac' | 'linux' | 'other';

/**
 * Хромбук называет себя Linux, но программы для Linux сами в нём не открываются: ему, как и телефону, лучше браузер.
 * @param fingers сколько касаний различает экран. iPad называет себя компьютером Mac, но у Mac такого экрана нет
 */
export function guessSystem(platform: string, agent: string, fingers = 0): System {
  if (/android|iphone|ipad|cros/i.test(agent)) return 'other';
  if (/mac/i.test(platform)) return fingers > 1 ? 'other' : 'mac';
  return /win/i.test(platform) ? 'windows' : /linux/i.test(platform) ? 'linux' : 'other';
}

const { platform = '', userAgent = '', maxTouchPoints = 0 } = (typeof navigator === 'undefined' ? {} : navigator) as Partial<Navigator>;
export const system = guessSystem(platform, userAgent, maxTouchPoints);
export const systemName = { windows: 'Windows', mac: 'macOS', linux: 'Linux', other: '' }[system];
/** Телефон или планшет: перетаскивать на нём нечем */
export const touch = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
const under = typeof matchMedia === 'function' ? matchMedia('(max-width: 760px), (max-width: 900px) and (max-height: 599px)') : null;
/** Настройки стоят под образцом, а не справа от него: так на телефоне. То же условие записано в стилях */
export const stacked = () => !!under?.matches;
export const onStacked = (f: () => void) => {
  under?.addEventListener('change', f);
  return () => under?.removeEventListener('change', f);
};
/** Человек просил систему обходиться без лишнего движения */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Клавиатура Apple с клавишей ⌘: у Mac и у iPad */
export const apple = /mac|iphone|ipad/i.test(platform);
