// Картинки: записи для Instagram, обложки коротких роликов и значок страницы.
import { strokeOutline } from '@/core/shapes';
import { SIGNATURES } from '../shots/signature';
import { Clip, el, logo, mark, pose, Screen, svg, Words, type Camera } from './kit';
import { posts } from './line/posts';
import { cover } from './promo/cloud';

type Lang = 'ru' | 'en';
type Size = [number, number];
export interface Still { size: Size; draw(root: HTMLElement): unknown }

const INK = '#1f2a7a';

const TEXT = {
  ru: { cover: ['Одна', 'программа', 'для PDF'], finger: ['Подпишите PDF', 'пальцем'] },
  en: { cover: ['One app', 'for everything', 'PDF'], finger: ['Sign a PDF', 'with your finger'] },
} as const;

const inside = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };

export async function stills(lang: Lang): Promise<Record<string, Still>> {
  const T = TEXT[lang];
  const ru = lang === 'ru';
  const open = (name: string) => Clip.open(`${name}-${lang}`);
  const [sign, phone] = await Promise.all(['sign', 'phone-sign'].map(open));
  const spot = (c: Clip, name: string, dx = 0, dy = 0): [number, number] => { const f = c.take.frames[Math.min(c.length - 1, c.mark(name))]; return [f[1] + dx, f[2] + dy]; };

  const paint = (root: HTMLElement, color: string, ink = '#1d1d1f') => Object.assign(root.style, { background: color, color: ink });
  const say = (root: HTMLElement, lines: readonly string[], top: number, size: number) => {
    const w = new Words(root, [...lines]);
    Object.assign(w.box.style, { top: `${top}px`, fontSize: `${size}px`, translate: 'none' });
    w.rise(9);
    return w;
  };
  /** Кусок настоящей программы на листе */
  const panel = async (root: HTMLElement, clip: Clip, [x, y, w, h]: [number, number, number, number], frame: number, at: Camera, o: { hand?: number; radius?: number; finger?: boolean } = {}) => {
    const box = el(root, 'div.pane');
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${o.radius ?? 34}px` });
    const inner = el(box, 'div.pane-in');
    inner.style.borderRadius = 'inherit';
    await new Screen(inner, clip, { size: [w, h], radius: 0, finger: o.finger }).show(frame, at, undefined, o.hand ?? 0);
    return box;
  };
  const autograph = (root: HTMLElement, width: number) => svg(root, `<svg class="ink" viewBox="0 0 300 130" width="${width}" height="${(width * 130) / 300}"><g fill="${INK}">${SIGNATURES.anna.map((s) => `<path d="${strokeOutline(s as [number, number, number][], 3.4, false)}"/>`).join('')}</g></svg>`);

  // Имя картинки станет именем файла
  return {
    ...posts(lang),
    /** Круг обрежет углы, поэтому значок без своей плитки */
    avatar: {
      size: [1080, 1080],
      draw(root) {
        root.style.background = 'linear-gradient(rgb(58 155 255), rgb(0 98 224))';
        pose(mark(root, 1080), { x: 0, y: 0 });
      },
    },
    'cover-pc': {
      size: [1920, 1080],
      async draw(root) {
        paint(root, '#f5f5f7');
        const L = 118;
        pose(logo(root, L), { x: 110, y: 130 });
        const word = el(root, 'div.mark', 'Listo');
        Object.assign(word.style, { fontSize: '124px', left: `${110 + L + 26}px`, top: `${130 + L / 2 - 66}px` });
        const w = say(root, T.cover, 400, ru ? 160 : 150);
        Object.assign(w.box.style, { textAlign: 'left', left: '104px' });
        const [x, y] = spot(sign, 'stamped', 60, -70);
        await panel(root, sign, [1030, 120, 1000, 1060], sign.length - 1, [x, y, 2.05]);
      },
    },
    /** В сетке профиля от обложки видна только середина: 1080 на 1440 */
    'cover-phone': {
      size: [1080, 1920],
      async draw(root) {
        paint(root, '#fff');
        const w = say(root, T.finger, 330, ru ? 134 : 132);
        const r = inside(w.lines[1]);
        pose(autograph(root, 720), { x: 250, y: r.y - 24, r: -5 });
        const wide = 700;
        // Сверху место под часы телефона
        const box = await panel(root, phone, [540 - wide / 2, 790, wide, 1300], phone.length - 1, [195, 1300 / 2 / (wide / 390) - 40, wide / 390], { radius: 92, finger: true });
        box.classList.add('phone');
      },
    },
    // Обложки ролика с голосом. Они для сайта: npm run film site
    'film-light': cover([1920, 1080], false),
    'film-dark': cover([1920, 1080], true),
    'film-phone-light': cover([1080, 1920], false),
    'film-phone-dark': cover([1080, 1920], true),
  };
}
