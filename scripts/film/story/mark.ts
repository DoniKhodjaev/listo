// «Отметьте»: маркер размером с дерево проводит по слову, жёлтый разливается по студии, и на нём встаёт окно программы.
import { both, Clip, into, line, mix, out, seg, track, type Cue } from '../kit';
import { WHITE } from './burst';
import { drawn, Page } from './sheet';
import { between, enter, hand, hold, type Near, type Part } from './stage';
import { marker, Panel } from './things';
import { framed, type Look } from './world';

export const YELLOW = '#ffd21f';
const SAY = {
  ru: { word: 'Отметьте.', more: ['Маркер, заметки', 'и ответы на полях.'] },
  en: { word: 'Mark it up.', more: ['Highlighter,', 'notes and replies', 'in the margin.'] },
};
/** Полоса бумаги с одним словом и во сколько раз маркер больше настоящего */
const STRIP: [number, number] = [8.4, 3.2];
const BIG = 7.2;
const CUT = 3.5;

export const mark: Part = {
  from: 35, to: 45,
  async make(p) {
    const { world, size, by, lang, tall } = p;
    const text = SAY[lang].word;
    await document.fonts.load('720 100px Inter', text);
    const px = 975;
    const box = { x: 0, y: 0, w: 0, h: 0 };
    const map = drawn(STRIP[0] * px, STRIP[1] * px, (g) => {
      const [w, h] = [STRIP[0] * px, STRIP[1] * px];
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#161618';
      const font = 1.36 * px;
      g.font = `720 ${font}px Inter`;
      g.letterSpacing = `${-0.045 * font}px`;
      const long = g.measureText(text).width - 0.045 * font;
      const k = Math.min(1, (6.9 * px) / long);
      g.font = `720 ${font * k}px Inter`;
      g.letterSpacing = `${-0.045 * font * k}px`;
      const x = (w - long * k) / 2;
      g.fillText(text, x, h / 2 + font * k * 0.36);
      Object.assign(box, { x: x / w - 0.012, y: 0.5 - (font * k * 0.4) / h, w: (long * k) / w + 0.03, h: (font * k * 0.82) / h });
    });
    const strip = new Page(world, { ...p.ink, map, size: STRIP, parts: [2, 2] }, { rough: 0.9 });
    const m = marker(world, '#ffd60a', 0.12);
    const clip = await Clip.open(tall ? `phone-read-${lang}` : `marker-${lang}`);
    const win = tall ? new Panel(world, clip, [1.6, 3.2], { radius: 0.2, depth: 0.14, body: '#1d1d1f', finger: true, rim: 0.05 }) : new Panel(world, clip, [3.2, 2]);
    const f = (name: string) => clip.mark(name);
    const frame = (t: number) => (tall
      ? track(t, [[CUT, 0], [4.4, 20, line], [5.4, f('near') + 4, line], [6.4, f('tool') + 6, line], [8, f('marked') + 4, line], [9.4, clip.length - 1, line]])
      : track(t, [[CUT, f('tool') + 8], [4.95, f('first') + 2, line], [5.35, f('pink') - 14, line], [5.8, f('pink') + 4, line], [7, f('second') + 6, line], [7.4, f('card') + 4, line], [9.2, f('typed') + 8, line], [10, clip.length - 1, line]]));
    const near = (): [number, Near][] => {
      if (tall) {
        const c = hand(clip, 'marked', -60, 20);
        return [[CUT, [195, 330, 760, -34, 10]], [4.8, [195, 330, 690, -22, 7]], [5.6, [195, 380, 520, -12, 5]], [6.6, [...c, 400, -4, 4]], [8, [c[0], c[1] + 20, 330, 5, 3]], [10, [c[0], c[1] + 10, 316, 12, 3]]];
      }
      const [a, b, c] = [hand(clip, 'first', -60, 10), hand(clip, 'second', lang === 'ru' ? -60 : -190, 6), lang === 'ru' ? [410, 590] : [790, 580]];
      return [[CUT, [130, 370, 2100, -34, 9]], [5.05, [190, 382, 1880, -26, 7]], [5.8, [a[0], a[1] + 20, 620, -13, 5]], [6, [a[0], a[1] + 22, 610, -12, 5]], [6.9, [b[0], b[1], 600, 2, 5]], [7.25, [b[0], b[1] + 6, 590, 3, 5]], [7.95, [c[0], c[1], 580, 9, 5]], [10, [c[0], c[1] + 6, 520, 14, 5]]];
    };
    return {
      load: (t) => (t >= CUT ? win.load(frame(t)) : Promise.resolve()),
      pose(t): Look {
        const open = t >= CUT;
        strip.mesh.visible = m.visible = !open;
        win.group.visible = open;
        if (!open) {
          strip.pose({ at: [0, 0.004, 0], turn: [-Math.PI / 2, 0, 0] });
          const go = both(seg(t, 0.42, 1.42));
          // Жёлтый не умещается в строке и заливает всё
          const spill = into(seg(t, 2.85, 3.4));
          strip.ink({ rows: [{ at: [mix(box.x, -0.1, spill), mix(box.y, -0.1, spill), mix(box.w, 1.2, spill), mix(box.h, 1.2, spill)], color: YELLOW, go: Math.max(go, 0.0001) }] });
          const tip = strip.spot(box.x + box.w * go, box.y + box.h * 0.52, 0.004 + 1.6 * (1 - out(seg(t, 0, 0.4))) + 5 * into(seg(t, 1.5, 2.1)));
          m.visible = t < 2.1;
          hold(m, [tip[0] + 2.4 * into(seg(t, 1.5, 2.1)), tip[1], tip[2]], [0.5, 1, 0.16], 0, BIG);
          const eye = strip.spot(box.x + box.w * mix(0.12, 0.84, both(seg(t, 0.3, 1.5))), 0.52);
          const low = framed(size, [eye[0], by(0.5, 0.7), eye[2]], by([3.9, 2.2], [2.5, 4.4]), [mix(-30, -14, seg(t, 0, 1.6)), 24], { lens: 0.05, focus: [tip[0], 0, tip[2]] });
          const top = framed(size, [0, 0, 0], by([8.4 - 0.25 * seg(t, 1.6, 3.4), 4.4], [7.7 - 0.2 * seg(t, 1.6, 3.4), 9]), [0, 78], { fov: 24 });
          return {
            shot: between(low, top, both(seg(t, 1.45, 2.35))), light: { power: 0.82, sky: 0.42, key: [-3.4, 7.5, 5] },
            air: { back: WHITE, flood: { color: YELLOW, x: 0, z: 0, r: spill * 16 } }, reach: 6,
          };
        }
        return { shot: enter(p, win, t - CUT, by(1.35, 1.85), track<number[]>(t, near()) as Near), light: { power: 0.74, sky: 0.46, key: [-3.4, 6.5, 6] }, air: { back: YELLOW, mirror: 0.12, far: 40, tint: 0.45 }, reach: 4.2 };
      },
    };
  },
  cues({ by }) {
    const app: Cue[] = by<Cue[]>(
      [{ at: 4.5, what: 'marker', long: 0.45, gain: 0.5 }, { at: 5.45, what: 'click', gain: 0.8 }, { at: 6.2, what: 'marker', long: 0.8, gain: 0.5 }, { at: 7.3, what: 'pop', pitch: 9, gain: 0.7 }, { at: 7.6, what: 'type', long: 1.55, gain: 0.8 }],
      [{ at: 4.5, what: 'whoosh', long: 0.8, gain: 0.3 }, { at: 6.35, what: 'tap' }, { at: 7.2, what: 'marker', long: 0.78, gain: 0.55 }],
    );
    return [
      { at: 0.42, what: 'marker', long: 1, gain: 1.25 }, { at: 1.55, what: 'whoosh', long: 0.55, gain: 0.5, pan: 0.4 },
      { at: 2.8, what: 'whoosh', long: 0.6, gain: 0.7 }, { at: CUT, what: 'slide' }, ...app,
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    return [{ from: CUT + 0.25, to: by(5.2, 4.95), text: s.more, size: by(80, 92), x: by(0.05, 0.5), y: by(0.5, 0.13), align: by('left', 'center'), color: '#1d1d1f', weight: 660, step: 0.05 }];
  },
};
