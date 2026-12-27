// Лист стал файлом: он внутри толстого стекла. Маркер, ручка и печать до него не достают, зато липнут чужие требования.
import { both, dice, into, mix, out, seg, track } from '../kit';
import { DEED } from './deed';
import { demands, face, LANDS, pile, PILE } from './demands';
import { DARK, INK } from './paper';
import { Page } from './sheet';
import { between, hold, shake, shift, type Part } from './stage';
import { glass, marker, pen, place, stamper } from './things';
import { framed, type Look, type V3 } from './world';

export const MID = 1.72;
export const GLASS: [number, number, number] = [2.52, 3.4, 0.34];
const HIT = 1;
const SAY = { ru: { file: ['Потом', 'он стал', 'файлом.'], hard: ['И всё', 'усложнилось.'] }, en: { file: ['Then', 'it became', 'a file.'], hard: ['And it all got', 'complicated.'] } };

/** Отскочить и упасть, кувыркаясь: где вещь через d секунд */
const thrown = (from: V3, v: V3, d: number): V3 => [from[0] + v[0] * d, from[1] + v[1] * d - 9 * d * d, from[2] + v[2] * d];
const spun = (dir: V3, a: number): V3 => { const [c, s] = [Math.cos(a), Math.sin(a)]; return [dir[0] * c - dir[1] * s, dir[0] * s + dir[1] * c, dir[2] * c]; };

export const slab: Part = {
  from: 16, to: 27,
  async make(p) {
    const { world, deed, size, by, lang, tall } = p;
    const a = new Page(world, p.ink, { rough: 0.9 });
    const g = glass(world, ...GLASS);
    const [m, q, s] = [marker(world), pen(world), stamper(world)];
    const cards = await demands(world, lang);
    const spots = pile(tall);
    const roll = dice(5);
    // Влетают из-за края кадра, а не из камеры: так они её не заслоняют
    const comes = spots.map(({ at: [x, y] }) => { const w = Math.atan2((y - MID) * by(1.8, 0.7) + (roll() - 0.5), x + (roll() - 0.5) * 1.2); return [Math.cos(w) * by(5.4, 3.4), Math.sin(w) * by(3.4, 5), (roll() - 0.5) * 1.8]; });
    const row = deed.find(DEED[lang].mark, 0, [2.5, 2]);
    a.ink({ rows: [{ at: row, color: '#ffe14d', go: 1 }], pens: [{ at: deed.sign, color: INK, go: 1 }], seal: { ...deed.seal, go: 1 } });
    return {
      pose(t): Look {
        // Падает тяжело: разгон, удар и мелкая дрожь
        const y = t < HIT ? 9 * (1 - seg(t, 0.28, HIT) ** 2) : 0.05 * Math.abs(Math.sin((t - HIT) * 22)) * Math.exp(-(t - HIT) * 11);
        // Каждый удар таблички чуть качает стекло
        const sway = LANDS.reduce((sum, at) => sum + (t > at ? Math.sin((t - at) * 46) * Math.exp(-(t - at) * 13) : 0), 0) * 0.006;
        a.pose({ at: [0, MID + y, 0], turn: [sway, 0, sway * 0.6] });
        place(g, { at: [0, MID + y, 0], turn: [sway, 0, sway * 0.6] });

        const front = GLASS[2] / 2 + 0.005;
        const on = (x: number, yy: number): V3 => [(x - 0.5) * 2.1, MID + (0.5 - yy) * 2.97, front];
        // Маркер скользит по стеклу и срывается
        const slip = 3.55;
        m.visible = t > 2.55 && t < 5;
        const w = both(seg(t, 3, slip));
        const at = on(row[0] + row[2] * w, row[1] + row[3] * 0.6);
        if (t < slip) hold(m, [at[0] + 1.1 * (1 - out(seg(t, 2.6, 3))), at[1] + 0.5 * (1 - out(seg(t, 2.6, 3))), at[2] + 1.6 * (1 - out(seg(t, 2.6, 3)))], [0.8, 0.5, 0.75], -0.6);
        else hold(m, thrown(at, [1.3, 0.9, 1.6], t - slip), spun([0.8, 0.5, 0.75], -(t - slip) * 7), -0.6);
        // Ручка ударяется остриём и отлетает
        q.visible = t > 3.6 && t < 5.5;
        const nib = on(deed.sign[0] + deed.sign[2] * 0.7, deed.sign[1] + deed.sign[3] * 0.4);
        if (t < 4) { const k = 1 - seg(t, 3.66, 4) ** 1.4; hold(q, [nib[0] + 1.6 * k, nib[1] + 1.1 * k, nib[2] + 3.4 * k], [0.55, 0.45, 1]); }
        else hold(q, thrown(nib, [1.9, 1.7, 1.5], t - 4), spun([0.55, 0.45, 1], (t - 4) * 9));
        // И печать тоже
        s.visible = t > 4.05 && t < 6;
        const seal = on(deed.seal.x, deed.seal.y);
        if (t < 4.5) { const k = 1 - seg(t, 4.1, 4.5) ** 1.6; hold(s, [seal[0] - 0.8 * k, seal[1] + 0.9 * k, seal[2] + 4.2 * k], [-0.08, 0.1, 1]); }
        else hold(s, thrown(seal, [-1.2, 1.5, 2.1], t - 4.5), spun([-0.08, 0.1, 1], (t - 4.5) * 1.5).map((v, i) => v + (i === 1 ? (t - 4.5) * 2.4 : 0)) as V3);

        let n = 0;
        for (let i = 0; i < PILE; i++) {
          const left = LANDS[i] - t;
          if (left > 0.24) continue;
          const { at: [x, yy, z], turn: [rx, ry, rz] } = spots[i];
          const [cx, cy, cr] = comes[i];
          const k = left > 0 ? (left / 0.24) ** 0.85 : 0;
          const ring = left > 0 ? 0 : Math.sin(-left * 38) * Math.exp(left * 12) * 0.05;
          cards.put(n++, { at: [x + cx * k, yy + cy * k, z + 1.7 * k + ring * 0.4], turn: [rx - 0.5 * k * Math.sign(cy) + ring, ry + 0.7 * k * Math.sign(cx), rz + cr * k + ring], look: face(i, lang) });
        }
        cards.flush(n);

        const wide = framed(size, by([-1.62, 1.55, 0], [0, 2.15, 0]), by([5.6, 4.1], [3.05, 5.4]), [mix(-17, -8, seg(t, 0, 5)), 5], { fov: 28, lens: 0.02 });
        const full = framed(size, [0, MID, 0.8], by([4.2, 2.36], [1.9, 3.38]), [3, 2], { fov: 32 });
        const near = track(t, [[0, 0.02], [5.2, 0.12, (x) => x], [8, 0.42], [10.9, 1, (x) => x]]);
        const jolt = LANDS.reduce<V3>((sum, x) => { const d = shake(t - x, 0.018); return [sum[0] + d[0], sum[1] + d[1], 0]; }, shake(t - HIT, 0.1));
        return {
          shot: shift(between(wide, full, near), jolt), reach: 5.5,
          light: { key: [2.6, 7.4, 7.5], aim: [0, 1.6, 0], size: 0.7, power: 0.98, sky: mix(0.05, 0.12, into(seg(t, 6, 11))), cone: [15, 23] }, air: { back: DARK, far: 14, mirror: 0.22 },
        };
      },
    };
  },
  cues() {
    return [
      { at: HIT, what: 'slam' },
      { at: 3, what: 'skid', long: 0.5 }, { at: 3.55, what: 'pat', gain: 0.4, pan: 0.3 },
      { at: 4, what: 'clack', pitch: 5, pan: 0.2 }, { at: 4.17, what: 'clack', pitch: 6, gain: 0.4, pan: 0.3 },
      { at: 4.5, what: 'clack', pitch: 0, gain: 1.4, pan: 0.2 }, { at: 4.74, what: 'clack', pitch: 1, gain: 0.5, pan: 0.3 },
      ...LANDS.map((at, i) => ({ at, what: 'nag', pitch: i * 3 + (i % 2), gain: i < 8 ? 1 : i < 16 ? 0.75 : 0.6, pan: ((i * 5) % 9) / 6 - 0.7 })),
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const at = by({ x: 0.06, y: 0.5, align: 'left' as const, size: 150 }, { x: 0.08, y: 0.13, align: 'left' as const, size: 124 });
    return [
      { from: 1.25, to: 3.3, text: by<string[]>(s.file, [s.file.slice(0, 2).join(' '), s.file[2]]), ...at },
      { from: 5, to: 6.4, text: s.hard, ...at, size: by(lang === 'ru' ? 126 : 138, lang === 'ru' ? 138 : 128) },
    ];
  },
};
