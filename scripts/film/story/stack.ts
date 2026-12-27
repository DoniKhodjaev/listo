// «Соберите. Или разберите.»: вихрь страниц складывается в стопку, а стопка раздаётся по столу, как колода.
import { both, Clip, dice, line, mix, out, pop, seg, track } from '../kit';
import { between, enter, type Near, type Part, type Props } from './stage';
import { Cards, leaf, Panel } from './things';
import { framed, type Look, type Shot, type V3 } from './world';

export const ORANGE = '#f4511e';
const SAY = {
  ru: { make: ['Соберите.'], more: ['Страницы из любых', 'файлов в одном PDF.'], split: ['Или разберите.'] },
  en: { make: ['Put it together.'], more: ['Pages from any file,', 'all in one PDF.'], split: ['Or take it apart.'] },
};
const [CUT, APART] = [3.5, 8.5];
/** Листов ровно столько, сколько инструментов: в следующей главе они ими станут */
export const COUNT = 95;
export const LEAF: [number, number] = [1.05, 1.485];
const THICK = 0.0062;
/** Ряды на столе: последний лист в угол не помещается */
const table = ({ by }: Pick<Props, 'by'>) => by<[number, number]>([16, 6], [8, 12]);
export const cell = (p: Pick<Props, 'by'>, i: number): V3 => {
  const [cols, rows] = table(p);
  return [((i % cols) - (cols - 1) / 2) * 1.19, 0.006, (Math.floor(i / cols) - (rows - 1) / 2) * 1.625];
};
/** Какая страница на листе. Последний в стопке, верхний, — сам договор */
export const face = (i: number): [number, number, number, number] => {
  const n = i === COUNT - 1 ? 0 : (i * 7 + 3) % 11;
  return [(n % 6) / 6, 1 - (Math.floor(n / 6) + 1) / 2, 1 / 6, 1 / 2];
};
/** Какой лист на какое место ляжет: дальние места раздаются первыми, начиная с верхнего листа */
export const deal = (p: Pick<Props, 'by'>): number[] => {
  const roll = dice(95);
  const far = Array.from({ length: COUNT }, (_, i) => Math.hypot(cell(p, i)[0], cell(p, i)[2]) + (roll() - 0.5) * 3);
  return far.map((_, i) => i).sort((a, b) => far[a] - far[b]);
};
/** Стол сверху: с этого кадра начинается следующая глава */
export const above = (p: Props, k = 1): Shot => framed(p.size, [0, 0, 0], p.by([16.6 - 0.5 * k, 8.6], [8.6 - 0.25 * k, 14]), [0, 84], { fov: 24 });

export const stack: Part = {
  from: 83, to: 95,
  async make(p) {
    const { world, size, by, lang, leaves } = p;
    const roll = dice(83);
    const cards = new Cards(world, COUNT, leaf(LEAF[0], LEAF[1], THICK * 0.8), { map: leaves, rough: 0.85 });
    const order = deal(p);
    const sheets = Array.from({ length: COUNT }, (_, j) => ({
      come: 0.3 + 2.4 * (j / (COUNT - 1)) ** 0.82, spin: roll() * Math.PI * 2, far: 0.75 + roll() * 0.6, dir: roll() * Math.PI * 2, off: [(roll() - 0.5) * 0.17, (roll() - 0.5) * 0.17, (roll() - 0.5) * 0.34] as V3, wag: roll() * 6,
      go: 9.65 + ((COUNT - 1 - j) / (COUNT - 1)) * 1.1, to: order[j],
    }));
    const clip = await Clip.open(`pages-${lang}`);
    const win = new Panel(world, clip, [3.2, 2]);
    const f = (name: string) => clip.mark(name);
    const frame = (t: number) => track(t, [[CUT, 0], [5.55, f('dropped'), line], [6.9, f('merged'), line], [APART, clip.length - 1, line]]);
    const near: [number, Near][] = by<[number, Near][]>(
      [[CUT, [130, 380, 2100, -34, 9]], [4.95, [190, 386, 1880, -26, 7]], [5.5, [230, 285, 640, -12, 5]], [6.2, [320, 250, 700, -7, 5]], [7, [520, 300, 1080, 6, 6]], [APART, [560, 320, 1160, 13, 6]]],
      [[CUT, [330, 330, 1000, -30, 8]], [4.9, [320, 330, 900, -20, 6]], [5.5, [230, 290, 440, -8, 4]], [6.2, [280, 270, 520, -2, 4]], [7, [420, 330, 860, 8, 5]], [APART, [520, 340, 1000, 15, 5]]],
    );
    return {
      load: (t) => (t >= CUT && t < APART ? win.load(frame(t)) : Promise.resolve()),
      pose(t): Look {
        const open = t >= CUT && t < APART;
        win.group.visible = open;
        cards.mesh.visible = !open;
        const light = { power: 0.78, sky: 0.45, key: [-4, 8, 5] as V3 };
        if (open) return { shot: enter(p, win, t - CUT, by(1.35, 1.5), track<number[]>(t, near) as Near), light: { power: 0.74, sky: 0.46, key: [-3.4, 6.5, 6] }, air: { back: ORANGE, mirror: 0.12, far: 40, tint: 0.4 }, reach: 4.2 };
        if (t < CUT) {
          // Удар о стол: края выравниваются
          const even = both(seg(t, 2.93, 3.05));
          const jump = Math.max(0, Math.sin(seg(t, 2.72, 3) * Math.PI)) * 0.34;
          const turn = 0.5 - 0.16 * t;
          sheets.forEach((s, j) => {
            const u = s.come - t;
            const y = (j + 1) * THICK;
            if (u > 0) {
              const r = s.far * (2.5 * (1 - Math.exp(-1.7 * u)) + 0.3 * u);
              const a = s.spin + 3.1 * (1 - Math.exp(-0.9 * u)) * 1.6;
              const loose = Math.min(1, u * 2.2);
              cards.put(j, { at: [Math.cos(a) * r, y + 1.7 * (1 - Math.exp(-1.5 * u)) + 0.42 * u, Math.sin(a) * r], turn: [-Math.PI / 2 + loose * 0.75 * Math.sin(u * 5 + s.wag), s.dir - u * 2.4, turn - s.dir + s.off[2] + loose * 2 * Math.sin(u * 2 + s.wag)], look: face(j) });
            } else {
              const k = 1 - even;
              cards.put(j, { at: [s.off[0] * k, y * (1 + jump * 0.5) + jump, s.off[1] * k], turn: [-Math.PI / 2, turn + s.off[2] * k, 0], look: face(j) });
            }
          });
          cards.flush();
          const k = seg(t, 0, CUT);
          const thud = Math.exp(-Math.max(0, t - 3) * 10) * (t >= 3 ? 1 : 0);
          return {
            shot: framed(size, by<V3>([-1.15, 0.72 - 0.2 * k, 0], [0, 1.15 - 0.3 * k, 0]), by([6.4 - 1.5 * both(k) - 0.12 * thud, 3.4 - 0.7 * both(k)], [3.1 - 0.55 * both(k) - 0.06 * thud, 5.4]), [mix(-24, 14, k), mix(30, 20, k)], { fov: 30, lens: 0.02, focus: [0, 0.5, 0] }),
            light, air: { back: ORANGE, mirror: 0.1, tint: 0.4 }, reach: 5.5,
          };
        }
        const d = t - APART;
        sheets.forEach((s, j) => {
          const u = seg(t, s.go, s.go + 0.62);
          const [x, , z] = cell(p, s.to);
          const e = out(u);
          const lift = Math.sin(Math.min(1, u) * Math.PI) * 1.5;
          const settle = pop(t - s.go - 0.45, 2.2, 10);
          cards.put(j, { at: [x * e, mix((j + 1) * THICK, 0.006, seg(u, 0.4, 1)) + lift, z * e], turn: [-Math.PI / 2 + Math.sin(u * Math.PI) * 0.7, mix(0.62 - 0.1 * d, 0, both(seg(u, 0, 0.8))) + (u > 0 && u < 1 ? Math.sin(u * Math.PI) * 0.8 * (s.to % 2 ? 1 : -1) : 0) + (u >= 1 ? (1 - settle) * 0.03 : 0), 0], look: face(j) });
        });
        cards.flush();
        const low = framed(size, by<V3>([0, 0.42, 0], [0, 0.62, 0]), by([5.6 - 0.5 * d, 3.1], [2.9 - 0.2 * d, 5]), [mix(-26, -10, seg(d, 0, 2)), 24], { fov: 30, lens: 0.02 });
        return { shot: between(low, above(p, seg(d, 2.2, 3.5)), both(seg(d, 1.05, 2.7))), light: { ...light, key: [-3.5, 9, 4.5] }, air: { back: ORANGE, mirror: 0.1 * (1 - seg(d, 1, 2.4)), tint: 0.4 }, reach: mix(5, 10, seg(d, 0.9, 2.2)) };
      },
    };
  },
  cues() {
    return [
      { at: 0, what: 'swarm', long: 2.7, gain: 1.1 }, { at: 3, what: 'thump', gain: 1.1 },
      { at: CUT, what: 'slide' }, { at: 4.95, what: 'paper', long: 0.3 }, { at: 5.55, what: 'pat' }, { at: 6.35, what: 'click', gain: 0.8 },
      ...[6.5, 6.62, 6.74, 6.86].map((at, i) => ({ at, what: 'pat', gain: 0.6, pan: i * 0.3 - 0.4 })),
      { at: APART, what: 'thump', gain: 0.45 }, { at: 9.62, what: 'deal', long: 1.5, gain: 1.2 },
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const left = { align: 'left' as const, x: by(0.055, 0.08) };
    return [
      { from: by(1.35, 1.95), to: 3.5, end: 'cut', text: s.make, size: by(lang === 'ru' ? 150 : 124, lang === 'ru' ? 168 : 138), y: by(0.5, 0.15), ...left },
      { from: CUT + 0.2, to: by(4.85, 4.9), text: s.more, size: by(74, 100), y: by(0.5, 0.14), weight: 660, step: 0.05, ...left },
      { from: APART + 0.05, to: 9.7, text: s.split, size: by(150, lang === 'ru' ? 126 : 126), y: by(0.17, 0.17) },
    ];
  },
};
