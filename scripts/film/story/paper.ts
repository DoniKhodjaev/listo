// Лист на столе: упал в луч света, на нём отметили, подписали, поставили печать и отдали.
import type { Mesh, RawShaderMaterial } from 'three';
import { both, clamp, into, mix, out, seg, track } from '../kit';
import { DEED } from './deed';
import { Page } from './sheet';
import { between, hold, mixed, shake, shift, type Part, type Props } from './stage';
import { beam, marker, pen, place, stamper } from './things';
import { framed, type Light, type Look, type V3 } from './world';

export const SAY = {
  ru: { sheet: ['Это лист.'], easy: ['На бумаге', 'всё просто.'], mark: ['Отметить.'], sign: ['Подписать.'], stamp: ['Поставить', 'печать.'], give: ['Отдать.'] },
  en: { sheet: ['This is a sheet of paper.'], easy: ['On paper,', 'it’s all easy.'], mark: ['Mark it.'], sign: ['Sign it.'], stamp: ['Stamp it.'], give: ['Hand it over.'] },
};
export const DARK = '#26262b';
export const INK = '#1b2f9c';
export const YELLOW_ROW = '#ffe14d';

/** Лист падает, как осенний: качается, а у самого стола ложится на воздух */
export function fall(k: number, high = 6.6): { at: V3; tip: [number, number]; wave: [number, number, number, number] } {
  const left = 1 - clamp(k);
  const w = 2 * Math.PI * 1.55 * clamp(k) + 0.6;
  return {
    at: [Math.sin(w) * 0.95 * left ** 0.75, 0.004 + high * left ** 1.55, Math.cos(w * 0.8) * 0.35 * left],
    tip: [Math.cos(w) * 0.62 * left ** 0.6, Math.sin(w * 1.25 + 0.8) * 0.3 * left ** 0.7],
    wave: [0.085 * left ** 0.55, 1.7, k * 9, 0.7],
  };
}

const YAW = -0.1;
const LIE: V3 = [-Math.PI / 2, YAW, 0];

export const paper: Part = {
  from: 0, to: 16,
  make(p: Props) {
    const { world, deed, size, by, lang } = p;
    const a = new Page(world, p.ink);
    const [m, q, s] = [marker(world), pen(world), stamper(world)];
    const lamp = beam(world, 2.5, 9.5, 0.3);
    const air = (l: Mesh, k: number) => { l.visible = k > 0.01; (l.material as RawShaderMaterial).uniforms.uAlpha.value = 0.05 * k; };
    const row = deed.find(DEED[lang].mark, 0, [2.5, 2]);
    const dark = { back: DARK, far: 13, mirror: 0.12 };
    /** Узкий луч на одно место: остальная бумага уходит в темноту */
    const spot = (at: V3, k = 1, from: V3 = [-1.6, 4.6, 1.4], cone: [number, number] = [5.5, 11]): Light => ({ key: [at[0] + from[0], from[1], at[2] + from[2]], aim: at, size: 0.35, power: 1.02 * k, sky: 0.045, cone });
    return {
      pose(t): Look {
        for (const o of [m, q, s]) o.visible = false;
        if (t < 6) {
          const f = fall(seg(t, 0.75, 3.75));
          a.ink({ print: 0 });
          a.pose({ at: f.at, turn: [-Math.PI / 2, YAW + 0.5 * (1 - out(seg(t, 0.75, 4.1))), 0], tip: f.tip, wave: f.wave });
          // Лампа включается не сразу: мигнула и загорелась
          const on = t < 0.4 ? 0 : t < 0.46 ? 0.7 : t < 0.54 ? 0.12 : mix(0.75, 1, out(seg(t, 0.54, 1.2)));
          air(lamp, on);
          place(lamp, {});
          const k = seg(t, 0, 6);
          return {
            shot: framed(size, [0, by(0.95, 0.9) - 0.3 * both(k), 0], by([5.9 - 0.8 * k, 3.7 - 0.5 * k], [3.3 - 0.3 * k, 5.4 - 0.4 * k]), [mix(-5, 4, k), mix(15, 21, both(k))], { lens: 0.02, fov: 26 }),
            light: { key: [0, 9.4, 0.01], aim: [0, 0, 0], size: 0.4, power: 1.05 * on, sky: 0.03 * on, cone: [10.5, 15] }, air: dark,
          };
        }
        lamp.visible = false;
        a.pose({ at: [0, 0.004, 0], turn: LIE });
        if (t < 8) {
          const k = seg(t, 6, 8.2);
          a.ink({ print: seg(t, 6.05, 7.5) });
          return {
            shot: framed(size, by([-1.15, 0, 0.1], [0, 0, -0.95]), by([4.5 - 0.4 * k, 3.5 - 0.3 * k], [2.65 - 0.2 * k, 4.6 - 0.3 * k]), [mix(-20, -12, k), mix(44, 50, k)], { lens: 0.02 }),
            light: { key: [0.4, 9, 1.4], aim: [0, 0, 0], size: 0.45, power: 1, sky: 0.05, cone: [11, 15.5] }, air: dark,
          };
        }
        const drawn = both(seg(t, 8.22, 9.25));
        const signed = seg(t, 10.12, 11.5);
        const hit = 12.5;
        a.ink({
          rows: [{ at: row, color: '#ffe14d', go: drawn }], pens: [{ at: deed.sign, color: INK, go: signed }],
          seal: { ...deed.seal, go: t >= hit ? 1 : 0 },
        });
        if (t < 10) {
          const tip = a.spot(row[0] + row[2] * drawn, row[1] + row[3] * 0.62, 0.004 + 0.35 * (1 - out(seg(t, 7.9, 8.2))) + 0.5 * into(seg(t, 9.3, 9.9)));
          m.visible = true;
          hold(m, tip, [0.62, 1, 0.5], -0.6);
          const mid = mixed(a.spot(row[0] + row[2] * 0.3, row[1]), a.spot(row[0] + row[2] * 0.72, row[1]), both(seg(t, 8, 9.6)));
          return { shot: framed(size, [mid[0], by(0.12, 0.2), mid[2] - by(0.02, 0.2)], by([1.3, 0.75], [0.8, 1.3]), [mix(-30, -16, seg(t, 8, 10)), 24], { lens: 0.016, focus: tip }), light: spot(mid), air: dark, reach: 1.6 };
        }
        if (t < 12) {
          const w = p.stroke(signed);
          const tip = a.spot(w.x, w.y, 0.003 + (w.down ? 0 : 0.05) + 0.6 * (1 - out(seg(t, 9.95, 10.12))) + 0.7 * into(seg(t, 11.5, 12)));
          q.visible = true;
          hold(q, tip, [0.95, 1, 0.1]);
          const mid = a.spot(deed.sign[0] + deed.sign[2] * 0.55, deed.sign[1] + deed.sign[3] * 0.6);
          return { shot: framed(size, [mid[0] - by(0.24, 0), by(0.1, 0.12), mid[2] - by(0, 0.12)], by([1.05, 0.62], [0.72, 1.15]), [mix(20, 6, seg(t, 10, 12)), 30], { lens: 0.014, focus: mid }), light: spot(mid, 1, [-1.4, 4.4, 1.2]), air: dark, reach: 1.4 };
        }
        const place0 = a.spot(deed.seal.x, deed.seal.y);
        if (t < 14) {
          const y = t < hit ? 2.6 * (1 - seg(t, 12.02, hit) ** 2.4) : 2.6 * into(seg(t, 13.05, 13.6)) + 0.03 * out(seg(t, 12.95, 13.05));
          s.visible = true;
          place(s, { at: [place0[0], y + 0.003, place0[2]], turn: [0, 0.4, 0] });
          // Рябь поднимает лист ровно настолько, чтобы он не уходил под стол
          const ripple = t < hit ? 0 : 0.012 * Math.exp(-(t - hit) * 6);
          a.pose({ at: [0, 0.004 + ripple, 0], turn: LIE, wave: ripple ? [ripple, 9, (t - hit) * 40, 5] : undefined });
          return {
            shot: shift(framed(size, [place0[0] - by(0.3, 0), by(0.3, 0.42), place0[2]], by([1.75, 0.98], [1.05, 1.9]), [mix(-22, -34, seg(t, 12, 14)), mix(17, 24, seg(t, 12, 14))], { lens: 0.02, focus: place0 }), shake(t - hit, 0.03)),
            light: spot([place0[0], 0, place0[2]], 1, [-1.2, 5, 2.2], [6.5, 12]), air: dark, reach: 1.9,
          };
        }
        // Отдать: лист скользит через стол и улетает из света
        const go = seg(t, 14.25, 15.35);
        const far = into(go) * 0.4 + go ** 2.2 * 0.6;
        a.pose({ at: [far * 9.5, 0.006 + 0.25 * far, -far * 1.6], turn: [-Math.PI / 2, YAW - 0.5 * far, 0], folds: [{ x: 0.35, y: -0.2, to: -0.35, radius: 0.9, turn: 0.75 * Math.sin(Math.PI * clamp(go * 1.15)) }] });
        const k = seg(t, 14, 16);
        air(lamp, 1);
        return {
          shot: between(framed(size, [0.3, 0.1, 0], by([5, 3.1], [3, 4.9]), [-16, 26], { lens: 0.02 }), framed(size, [0.6, 0.1, 0], by([5.6, 3.4], [3.3, 5.2]), [-20, 23], { lens: 0.02 }), track(k, [[0, 0], [1, 1, out]])),
          light: { key: [0, 9.4, 0.01], aim: [0, 0, 0], size: 0.4, power: 1.05, sky: 0.04, cone: [10.5, 15] }, air: dark, reach: 6,
        };
      },
    };
  },
  cues() {
    return [
      { at: 0.4, what: 'lamp' },
      ...[0.95, 1.65, 2.35, 3].map((at, i) => ({ at, what: 'flutter', long: 0.62, pan: i % 2 ? 0.45 : -0.45, gain: 0.7 + i * 0.12 })), { at: 3.72, what: 'pat', gain: 0.8 },
      { at: 6.05, what: 'print', long: 1.45 },
      { at: 7.9, what: 'slide', gain: 0.5 }, { at: 8.22, what: 'marker', long: 1.03 },
      { at: 10.12, what: 'pen', long: 1.38 },
      { at: 12.5, what: 'stamp' }, { at: 13.02, what: 'flutter', long: 0.4, gain: 0.5 },
      { at: 14.3, what: 'paper', long: 0.45, pan: -0.1 }, { at: 14.45, what: 'whoosh', long: 0.85, gain: 0.6, pan: 0.6 },
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const at = by({ x: 0.07, y: 0.2, align: 'left' as const, size: 170 }, { x: 0.08, y: 0.17, align: 'left' as const, size: 158 });
    return [
      { from: 3.1, to: 5.6, text: s.sheet, size: by(150, lang === 'ru' ? 150 : 96), x: 0.5, y: by(0.2, 0.2) },
      { from: 6.1, to: 7.75, text: s.easy, size: by(150, 150), x: by(0.06, 0.08), y: by(0.48, 0.17), align: 'left' },
      { from: 8.02, to: 10, end: 'cut', text: s.mark, ...at },
      { from: 10.02, to: 12, end: 'cut', text: s.sign, ...at },
      { from: 12.02, to: 14, end: 'cut', text: s.stamp, ...at },
      { from: 14.02, to: 15.7, text: s.give, ...at },
    ];
  },
};
