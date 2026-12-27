// «Хватит»: таблички и стекло разлетаются, лист свободен, и на белом встаёт имя программы.
import { dice, into, mix, out, pop, seg } from '../kit';
import { DEED } from './deed';
import { demands, face, pile, PILE } from './demands';
import { Letters } from './letters';
import { INK } from './paper';
import { Page } from './sheet';
import { GLASS, MID } from './slab';
import { between, type Part } from './stage';
import { Cards, shard } from './things';
import { framed, type Look, type V3 } from './world';

export const WHITE = '#f3f3f6';
export const BLUE = '#0a6cf0';
const SAY = { ru: { stop: ['Хватит.'], all: ['Всё для PDF.', 'В одной программе.'] }, en: { stop: ['Enough.'], all: ['Everything for PDF.', 'In one app.'] } };
/** Взрыв и появление имени */
const BANG = 2;
const NAME = 4;
const SHARDS = 170;

export const burst: Part = {
  from: 27, to: 35,
  async make(p) {
    const { world, deed, size, by, lang, tall } = p;
    const a = new Page(world, p.ink, { rough: 0.9 });
    a.ink({ rows: [{ at: deed.find(DEED[lang].mark, 0, [2.5, 2]), color: '#ffe14d', go: 1 }], pens: [{ at: deed.sign, color: INK, go: 1 }], seal: { ...deed.seal, go: 1 } });
    const cards = await demands(world, lang);
    const spots = pile(tall);
    const roll = dice(77);
    const any = (n: number) => (roll() - 0.5) * 2 * n;
    const flies = spots.map(({ at: [x, y] }) => {
      const d: V3 = [x * 1.1 + any(0.5), (y - MID) * 1.3 + 0.35 + any(0.4), 0.12 + roll() * 0.42];
      const l = Math.hypot(...d);
      return { d: d.map((v) => v / l) as V3, v: 9 + roll() * 11, spin: [any(5), any(5), any(4)] as V3 };
    });
    // Стекло разбилось на осколки там, где стояло
    const bits = new Cards(world, SHARDS, shard(), { cut: false, color: '#e4edff', alpha: 0.13, defines: { GLASS: 1 } });
    bits.mesh.renderOrder = 25;
    const parts = Array.from({ length: SHARDS }, () => {
      const at: V3 = [any(GLASS[0] / 2), MID + any(GLASS[1] / 2), any(0.15)];
      const d: V3 = [at[0] + any(0.7), (at[1] - MID) * 0.8 + any(0.7) + 0.25, any(0.9) + 0.45];
      const l = Math.hypot(...d);
      return { at, d: d.map((v) => v / l) as V3, v: 5 + roll() * 15, s: 0.09 + roll() ** 2 * 0.42, turn: [any(3), any(3), any(3)] as V3, spin: [any(6), any(6), any(6)] as V3 };
    });
    const word = await Letters.make(world, 'Listo', { size: by(1.95, 1.3), depth: by(0.42, 0.3), bevel: 0.022, base: true }, { color: BLUE, rough: 0.32, shine: 0.55 });
    /** Сколько пролетело: рывок, а дальше почти невесомость */
    const drift = (d: number) => (1 - Math.exp(-3 * d)) / 3 + d * 0.03;
    const move = (at: V3, d: V3, v: number, k: number, d2: number): V3 => [at[0] + d[0] * v * k, at[1] + d[1] * v * k - 0.12 * d2 * d2, at[2] + d[2] * v * k];
    return {
      pose(t): Look {
        const named = t >= NAME;
        const bang = t >= BANG && !named;
        a.mesh.visible = bang;
        word.mesh.visible = named;
        if (t < BANG) { cards.flush(0); bits.flush(0); return { shot: framed(size, [0, 1, 0], [5, 3]), light: { power: 0, sky: 0 }, air: { back: '#000000' } }; }
        if (bang) {
          const d = t - BANG;
          const k = drift(d);
          spots.forEach(({ at, turn }, i) => {
            const f = flies[i];
            cards.put(i, { at: move(at, f.d, f.v, k, d), turn: [turn[0] + f.spin[0] * k, turn[1] + f.spin[1] * k, turn[2] + f.spin[2] * k], look: face(i, lang) });
          });
          cards.flush(PILE);
          parts.forEach((b, i) => bits.put(i, { at: move(b.at, b.d, b.v, k, d), turn: [b.turn[0] + b.spin[0] * k, b.turn[1] + b.spin[1] * k, b.turn[2] + b.spin[2] * k], s: b.s }));
          bits.flush();
          // Лист висит в воздухе, и камера ныряет в его чистое поле
          const calm = out(seg(d, 0, 1.4));
          a.pose({ at: [0, MID + 0.12 * calm, 0.05], turn: [-0.16 * calm, mix(0, 0.3, calm), 0.05 * calm], wave: [0.05 * Math.exp(-d * 1.1) + 0.012, 2.2, d * 6, 0.8] });
          const [x, y, z] = a.spot(0.6, 0.9, 0);
          const dive = into(seg(d, 1.12, 1.98));
          const wide = framed(size, [0, MID + 0.1, 0], by([mix(4.2, 6.9, out(seg(d, 0, 0.9))), mix(2.36, 3.95, out(seg(d, 0, 0.9)))], [mix(1.9, 3.3, out(seg(d, 0, 0.9))), mix(3.38, 5.6, out(seg(d, 0, 0.9)))]), [mix(3, 15, calm), mix(2, 5, calm)], { fov: 32, lens: 0.03 });
          const near = framed(size, [x, y, z], by([0.34, 0.19], [0.17, 0.3]), [18, 9], { fov: 32 });
          return { shot: between(wide, near, dive), light: { power: 0.82, sky: 0.45 }, air: { back: WHITE, mirror: 0.1 }, exposure: 1 + 3.2 * Math.exp(-d * 13) + 0.25 * dive, reach: 5.5 };
        }
        cards.flush(0);
        bits.flush(0);
        const d = t - NAME;
        for (let i = 0; i < word.n; i++) {
          // Буквы падают по одной и чуть приседают от удара
          const at = i * 0.125;
          const f = seg(d, at - 0.26, at);
          const s = d < at ? 0 : Math.exp(-(d - at) * 9) * Math.sin((d - at) * 30) * 0.09;
          word.put(i, { y: d < at ? 5.4 * (1 - f * f) : Math.abs(s) * 0.5, s: d < at - 0.26 ? 0 : 1, rz: d < at ? (1 - f) * 0.5 * (i % 2 ? 1 : -1) : s * 0.4 });
        }
        const k = seg(d, 0, 4);
        word.pose({ at: [0, 0, 0] });
        return {
          shot: framed(size, [0, by(0.35, 0.05), 0], by([6.5 - 0.5 * k, 3.6 - 0.28 * k], [3.35 - 0.25 * k, 5.9 - 0.4 * k]), [mix(-11, 7, k), mix(9, 12, k)], { fov: 26, lens: 0.02 }),
          light: { power: 0.8, sky: 0.44, key: [-3.6, 6.5, 5.5] }, air: { back: WHITE, mirror: 0.16 }, exposure: 1 + 0.25 * Math.exp(-d * 8),
        };
      },
    };
  },
  cues() {
    return [
      { at: 0.5, what: 'tap', gain: 1.6 },
      { at: BANG, what: 'boom', gain: 1.1 }, { at: BANG, what: 'glass' }, { at: BANG, what: 'drop', gain: 0.6 },
      { at: 3.05, what: 'suck', long: 0.93, gain: 0.8 },
      ...[...'Listo'].map((_, i) => ({ at: NAME + i * 0.125, what: 'hit', gain: 0.7 })),
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    return [
      { from: 0.5, to: 1.8, text: s.stop, size: by(230, 200), start: 'cut', end: 'cut' },
      { from: NAME + 1, to: 7.75, text: by(s.all, s.all), size: by(92, 92), y: by(0.8, 0.745), color: '#1d1d1f', weight: 620 },
    ];
  },
};
export { pop };
