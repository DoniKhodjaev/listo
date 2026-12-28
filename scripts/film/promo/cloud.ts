// Все инструменты сразу: облако плиток с пустой серединой. В ролике оно крутится вокруг числа, на сайте служит ролику обложкой.
import { pictogramArt } from '@/ui/pictograms';
import { TOOLS } from '@/tools/registry';
import { dice, el, mix, svg } from '../kit';
import { TONE } from '../story/tools';
import { group, place, space, type Place, type Size } from './glass';
import { sky } from './sky';

/** Подсолнух: ровно и без рядов. hollow — какая доля круга в середине пуста, seed решает, какая плитка ближе */
export function spots([w, h]: Size, hollow = 0.2, seed = 95): Place[] {
  const roll = dice(seed);
  const [wide, high] = w > h ? [0.72, 0.72] : [0.86, 0.6];
  return TOOLS.map((_, i) => {
    const r = Math.sqrt(hollow + ((1 - hollow) * (i + 0.5)) / TOOLS.length);
    const a = i * 2.39996;
    return { x: Math.cos(a) * r * w * wide, y: Math.sin(a) * r * h * high, z: mix(-520, 420, roll()), rz: mix(-14, 14, roll()), ry: mix(-24, 24, roll()), rx: mix(-14, 14, roll()) };
  });
}
export const tiles = (world: HTMLElement): HTMLElement[] => TOOLS.map((x) => {
  const d = el(world, 'div.tool');
  d.style.setProperty('--c', TONE[x.group]);
  svg(d, `<svg viewBox="0 0 32 32">${pictogramArt(x.id)}</svg>`);
  return d;
});
/** Резкость стоит на середине облака: ближние и дальние плитки размыты */
export const haze = (z: number): number => Math.max(0, z - 200) * 0.028 + Math.max(0, -z - 240) * 0.014;

const DEPTH = 1500;
/** Обложка ролика на сайте. Слов на ней нет: она одна на все языки, а кнопку поверх кладёт сама страница */
export const cover = (size: Size, night: boolean) => ({
  size,
  async draw(root: HTMLElement) {
    // Стили ролика нужны только обложкам: у других картинок свои
    await import('./promo.css');
    root.classList.toggle('night', night);
    sky(root, size, [[0, night ? 'night' : 'day']])(17);
    const world = group(space(root, DEPTH));
    world.style.transform = 'rotateY(8deg) rotateX(-3deg)';
    // При этом числе соседние плитки стоят на разной глубине и не врезаются друг в друга
    const at = spots(size, size[0] > size[1] ? 0.1 : 0.17, 7911);
    // Ближняя плитка не только крупнее, но и дальше от середины. Здесь её место держим, иначе плитки сбиваются в кучи
    tiles(world).forEach((d, i) => {
      const { x = 0, y = 0, z = 0, ...turn } = at[i];
      const near = DEPTH / (DEPTH - z);
      place(d, { ...turn, x: x / near, y: y / near, z, blur: haze(z) });
    });
  },
});
