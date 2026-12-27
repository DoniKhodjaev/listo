// Конец: вопрос о цене превращается в ноль, камера пролетает сквозь нули, лист снова на столе, и «Готово.» переворачивается в «Listo.»
import { CircleGeometry, Color, Group, type Mesh, type RawShaderMaterial } from 'three';
import { both, into, mix, out, pop, seg } from '../kit';
import { ADDRESS } from '../pc';
import { BLUE, WHITE } from './burst';
import { DEED } from './deed';
import { Letters, turnOver } from './letters';
import { INK } from './paper';
import { Page } from './sheet';
import { between, hold, shake, shift, type Part } from './stage';
import { marker, pen, place, Sign, stamper } from './things';
import { framed, type Look, type Shot, type V3 } from './world';

const SAY = {
  ru: { ask: ['Сколько', 'это стоит'], coin: '₽', free: ['Без регистрации.', 'Без рекламы.', 'Без водяных знаков.', 'Открытый код.'], easy: ['Теперь просто', 'и в файле.'], done: 'Готово', note: '«Готово» по-испански', where: 'В браузере, на Windows, macOS и Linux' },
  en: { ask: ['What does', 'it cost'], coin: '$', free: ['No sign-up.', 'No ads.', 'No watermarks.', 'Open source.'], easy: ['Now it’s easy', 'in a file, too.'], done: 'Done', note: 'Spanish for “done”', where: 'In your browser, on Windows, macOS and Linux' },
};
/** Знак вопроса стал нулём; камера прошла сквозь нули; лист на столе; слово; другое слово; точка стала знаком */
export const [ZERO, PASS, TABLE, DONE, LISTO, JUMP, CARD] = [2.5, [4.5, 6, 7.5, 9, 10.5], 10.5, 14.5, 16, 18.5, 19];
/** Цвет, в который попадаем за каждым нулём */
const WORLDS = [BLUE, '#e2304c', '#0a8f82', '#17181c', WHITE];
const RINGS = ['#ffffff', '#4a95ff', '#ff6d80', '#3fc2b3', '#4b4d57'];
const GAP = 10;
/** Внутренний радиус нуля и сдвиг колец в стороны, чтобы полёт не был прямым */
const HOLE = 4.7 / 10.2;
const ZERO_HOLE = 0.5;
const SWAY: [number, number][] = [[0, 0], [0.9, 0.15], [-0.8, 0.3], [0.7, 0], [0, 0.1]];
const CAP = 0.727;
const SLIM = 0.8;

const blend = (a: string, b: string, k: number) => `#${new Color(a).lerp(new Color(b), k).getHexString()}`;

export const end: Part = {
  from: 123, to: 147,
  async make(p) {
    const { world, size, by, lang, deed } = p;
    const s = SAY[lang];
    const { box } = world;
    const white = { color: '#ffffff', rough: 0.35, shine: 0.35 };
    const blue = { color: BLUE, rough: 0.32, shine: 0.55 };

    /* Вопрос и ноль */
    const high = 2.5;
    const kind = { size: high / CAP, depth: 0.62, bevel: 0.03, base: true };
    const ask = await Letters.make(world, '?', kind, blue);
    const coin = await Letters.make(world, s.coin, kind, blue);
    const R = high / 2;
    // В долларах знак стоит перед числом, в рублях после
    const side = lang === 'ru' ? 1 : -1;
    const total = coin.width + 2 * R * SLIM + 0.42;
    const zx = -side * (total / 2 - R * SLIM);
    const cx = side * (total / 2 - coin.width / 2);
    const rings = RINGS.map((color, i) => {
      const g = new Group();
      box.add(g);
      world.box = g;
      const ring = new Sign(world, i ? { color, rough: 0.35, shine: 0.3 } : blue, i ? { color } : blue, 0.5);
      ring.shape(0, i ? HOLE : ZERO_HOLE, 0);
      world.box = box;
      // За нулём уже следующий мир: круг его цвета, который не зависит от света
      const next = world.mesh(new CircleGeometry((i ? HOLE : ZERO_HOLE) * 1.03, 96), { color: WORLDS[i], glow: 80 });
      ((next.material as RawShaderMaterial).uniforms.uColor.value as Color).multiplyScalar(1 / 80);
      g.add(next);
      return { g, next };
    });
    const spot = (i: number): V3 => (i ? [zx + SWAY[i][0], R + 0.06 + SWAY[i][1], -GAP * i] : [zx, R, 0]);

    /* Лист, на котором всё сделано */
    const a = new Page(world, p.ink, { rough: 0.9 });
    const [m, q, st] = [marker(world), pen(world), stamper(world)];
    const row = deed.find(DEED[lang].mark, 0, [2.5, 2]);

    /* Слово, которое переворачивается. Точка в конце — будущий знак */
    const word = { size: by(1.75, lang === 'ru' ? 0.86 : 1.2), depth: 0.36, bevel: 0.02, base: true };
    const done = await Letters.make(world, s.done, word, white);
    const name = await Letters.make(world, 'Listo', { ...word, size: by(1.75, 1.3) }, blue);
    const dot = new Sign(world, { ...white }, { color: '#9cc4ff', rough: 0.4 }, 0.36);
    const skin = (dot.group.children[0] as Mesh).material as RawShaderMaterial;
    const small = by(0.19, 0.13);
    const big = by(0.72, 0.95);
    const group = 2 * big + 0.42 + name.width;

    return {
      pose(t): Look {
        const [asking, flying, table, last] = [t < ZERO, t < TABLE, t >= TABLE && t < DONE, t >= DONE];
        ask.mesh.visible = asking;
        coin.mesh.visible = !asking && t < PASS[0];
        rings.forEach(({ g }) => { g.visible = false; });
        a.mesh.visible = table;
        m.visible = q.visible = st.visible = false;
        done.mesh.visible = name.mesh.visible = dot.group.visible = last;

        if (flying) {
          // Вопрос раскручивается, а останавливается уже ноль
          const wind = into(seg(t, 1.55, ZERO));
          const calm = pop(t - ZERO, 1.25, 5.5);
          ask.pose({ at: [by(1.7, 0), 0, 0], turn: [0, -0.42 + 0.22 * Math.sin(t * 1.4) + wind * Math.PI * 4.42, 0], hide: !asking });
          const thud = t < 2.95 ? 0 : Math.exp(-(t - 2.95) * 9) * Math.sin((t - 2.95) * 30) * 0.08;
          coin.pose({ at: [cx, t < 2.95 ? 6 * (1 - seg(t, 2.62, 2.95) ** 2) : Math.abs(thud), 0], turn: [0, 0, thud * 0.4], hide: t < 2.62 });
          const n = PASS.filter((x) => t >= x).length;
          rings.forEach(({ g, next }, i) => {
            const mine = i === n;
            g.visible = mine && !asking;
            if (!g.visible) return;
            const born = i ? pop(t - PASS[i - 1], 1.6, 8) : 1;
            const [x, y, z] = spot(i);
            const u = seg(t, i ? PASS[i - 1] : ZERO, PASS[i]);
            const slide = i ? 0 : by(1.7, 0) * (1 - both(seg(t, ZERO, ZERO + 0.5)));
            g.position.set(x + slide * (i ? 0 : 1), y, z);
            // Первый ноль уже круга, чтобы читался цифрой
            const s = R * Math.max(0.001, born) * (i ? 0.86 : 1);
            g.scale.set(s * (i ? 1 : SLIM), s, s);
            g.rotation.set(0, i ? (i % 2 ? 1 : -1) * 1.05 * (1 - both(seg(u, 0.05, 0.72))) : (1 - calm) * 2.6, 0);
            next.visible = i > 0 || t > 3.1;
          });
          const still = framed(size, by<V3>([-0.35 + 0.35 * both(seg(t, 2.3, 3)), 1.3, 0], [0, 1.9 - 0.4 * both(seg(t, 2.3, 3)), 0]), by([7.8 - 0.25 * t, 4.3], [mix(4.6, total + 0.7, both(seg(t, 2.2, 3))), 7.6 - 0.2 * t]), [mix(-12, 6, seg(t, 0, 4)), 7], { fov: 30, lens: 0.02 });
          // Полёт: у самого кольца быстро, между кольцами медленно
          let z = 8.4 * (1 - seg(t, 3.25, PASS[0]) ** 1.65);
          let here = spot(0);
          if (n) {
            const u = seg(t, PASS[n - 1], PASS[n]);
            const w = 2 * u - 1;
            z = -GAP * (n - 1 + 0.36 * u + 0.64 * (0.5 + 0.5 * Math.sign(w) * Math.abs(w) ** 1.9));
            const [from, to] = [spot(n - 1), spot(Math.min(n, 4))];
            const k = both(seg(u, 0.1, 0.85));
            here = [mix(from[0], to[0], k), mix(from[1], to[1], k), 0];
          }
          const run: Shot = { at: [here[0], here[1], z - 6], eye: [here[0], here[1], z], fov: by(46, 58), tilt: n ? (SWAY[Math.min(n, 4)][0] - SWAY[n - 1][0]) * 5 * Math.sin(Math.PI * seg(t, PASS[n - 1], PASS[n])) : 0, lens: 0 };
          return {
            shot: n ? run : between(still, run, both(seg(t, 3.15, 4.1))),
            light: { power: 0.8, sky: 0.45, key: [here[0] - 3.4, 6.5, (n ? z : 0) + 5.5], aim: [here[0], 1.2, n ? -GAP * n : 0] },
            air: { back: n ? WORLDS[n - 1] : WHITE, mirror: n ? 0.1 : 0.14, tint: 0.35 }, reach: 4,
          };
        }

        if (table) {
          const lie: V3 = [-Math.PI / 2, -0.1, 0];
          const d = t - TABLE;
          const drawn = both(seg(d, 0.2, 0.95));
          const signed = seg(d, 0.75, 1.75);
          const hit = 2;
          const ripple = d < hit ? 0 : 0.012 * Math.exp(-(d - hit) * 6);
          a.pose({ at: [0, 0.004 + ripple, 0], turn: lie, wave: ripple ? [ripple, 9, (d - hit) * 40, 5] : undefined });
          a.ink({ rows: [{ at: row, color: '#ffe14d', go: drawn }], pens: [{ at: deed.sign, color: INK, go: signed }], seal: { ...deed.seal, go: d >= hit ? 1 : 0 } });
          m.visible = d < 1.5;
          hold(m, a.spot(row[0] + row[2] * drawn, row[1] + row[3] * 0.62, 0.004 + 1.6 * into(seg(d, 1, 1.5))), [0.62, 1, 0.5], -0.6);
          q.visible = d > 0.45 && d < 2.3;
          const w = p.stroke(signed);
          hold(q, a.spot(w.x, w.y, 0.003 + (w.down ? 0 : 0.05) + 1.2 * (1 - out(seg(d, 0.45, 0.75))) + 1.8 * into(seg(d, 1.75, 2.3))), [0.95, 1, 0.1]);
          const spot0 = a.spot(deed.seal.x, deed.seal.y);
          place(st, { at: [spot0[0], 0.003 + (d < hit ? 3.4 * (1 - seg(d, 1.45, hit) ** 2.2) : 3.4 * into(seg(d, 2.45, 3.1))), spot0[2]], turn: [0, 0.4, 0], hide: d < 1.4 || d > 3.2 });
          const k = seg(d, 0, 4);
          return {
            shot: shift(framed(size, by<V3>([-1.05 + 0.1 * k, 0, 0.05], [0, 0, -0.75]), by([5 - 0.45 * k, 3.35 - 0.2 * k], [2.85 - 0.15 * k, 4.9]), [mix(-16, -5, k), mix(46, 54, k)], { lens: 0.02 }), shake(d - hit, 0.025)),
            light: { power: 0.84, sky: 0.42, key: [-3, 7.5, 4.5] }, air: { back: WHITE }, reach: 4.5,
          };
        }

        /* «Готово.» и «Listo.» */
        const come = seg(t, DONE, DONE + 0.65);
        const turn = seg(t, LISTO, LISTO + 0.62);
        turnOver(done, come, turn);
        turnOver(name, seg(t, LISTO + 0.03, LISTO + 0.68));
        const k = both(seg(t, JUMP, CARD));
        const land = t < CARD ? 0 : Math.exp(-(t - CARD) * 7) * Math.sin((t - CARD) * 22);
        const wordAt: V3 = by<V3>([(group / 2 - name.width / 2) * k, 0, 0], [0, 0, 0]);
        done.pose({ at: [-0.18, 0, 0], hide: t > LISTO + 0.7 });
        name.pose({ at: wordAt, hide: t < LISTO });
        const cap = by(1.75, 1.3) * CAP;
        const goal: V3 = by<V3>([-group / 2 + big, cap / 2, 0], [0, cap + 0.5 + big, 0]);
        const bounce = t < DONE + 0.75 ? 4.5 * (1 - seg(t, DONE + 0.45, DONE + 0.75) ** 2) : Math.abs(Math.exp(-(t - DONE - 0.75) * 6) * Math.sin((t - DONE - 0.75) * 11)) * 0.7;
        const from: V3 = [mix(done.width / 2 - 0.18, name.width / 2, both(turn)) + small + 0.1, small + bounce, 0];
        const u = seg(t, JUMP, CARD);
        const grow = both(seg(u, 0.25, 1));
        const crouch = 1 - 0.25 * Math.sin(Math.PI * seg(t, JUMP - 0.25, JUMP));
        dot.shape(both(seg(t, JUMP + 0.3, CARD + 0.08)), mix(0.015, HOLE, both(seg(t, JUMP + 0.2, CARD))), t > JUMP + 0.42 ? 1 : 0);
        dot.group.visible = t > DONE + 0.42;
        dot.group.position.set(mix(from[0], goal[0], u), mix(from[1], goal[1], u) + Math.sin(Math.PI * u) * by(1.9, 1.1), Math.sin(Math.PI * u) * 0.8);
        const s0 = mix(small, big, grow);
        dot.group.scale.set(s0 * (1 + land * 0.12) * (2 - crouch), s0 * (1 - land * 0.12) * crouch, mix(0.55, 0.9, grow));
        dot.group.rotation.set(0, Math.PI * 2 * both(u) * -1, 0);
        (skin.uniforms.uColor.value as Color).set('#ffffff').lerp(new Color(BLUE), both(seg(t, LISTO, LISTO + 0.4)));
        const wide = framed(size, [0, by(0.62, 0.3), 0], by([done.width + small * 2 + 1.9, 4], [done.width + 0.8, 6]), [mix(-14, 0, seg(t, DONE, LISTO)), 8], { fov: 26, lens: 0.02 });
        const mid = framed(size, by<V3>([0.1, 0.4, 0], [0.1, 0.2, 0]), by([name.width + 3.3, 3.6], [name.width + 0.9, 6]), [mix(-3, 8, seg(t, LISTO, JUMP)), 8], { fov: 26, lens: 0.02 });
        const card = framed(size, by<V3>([0, 0.05, 0], [0, 0.55, 0]), by([group + 3.4 - 0.5 * seg(t, CARD, 24), 4], [name.width + 1.5 - 0.2 * seg(t, CARD, 24), 6]), [mix(8, 0, seg(t, JUMP, 24)), 6], { fov: 26, lens: 0.02 });
        return {
          shot: between(between(wide, mid, both(seg(t, LISTO, LISTO + 0.8))), card, both(seg(t, JUMP, CARD + 0.4))),
          light: { power: 0.8, sky: 0.45, key: [-3.6, 6.5, 5.5] }, air: { back: blend(BLUE, WHITE, both(seg(t, LISTO + 0.22, LISTO + 0.62))), flood: { color: WHITE, x: 0, z: 0, r: Math.max(0, t - LISTO - 0.02) * 22 }, mirror: 0.15, tint: 0.4 }, reach: 5,
          exposure: 1 + 0.12 * Math.exp(-Math.max(0, t - CARD) * 8) * (t >= CARD ? 1 : 0),
        };
      },
    };
  },
  cues() {
    return [
      { at: 0.02, what: 'pop', pitch: 2 }, { at: 1.5, what: 'whirl', long: 0.98 }, { at: ZERO, what: 'boom', gain: 0.8 }, { at: ZERO, what: 'bell', pitch: 81, gain: 0.8 }, { at: 2.95, what: 'coin' },
      ...PASS.map((at) => ({ at, what: 'pass', gain: 0.9 })),
      { at: TABLE + 0.2, what: 'marker', long: 0.75, gain: 0.8 }, { at: TABLE + 0.75, what: 'pen', long: 1, gain: 0.9 }, { at: TABLE + 2, what: 'stamp' },
      { at: DONE + 0.05, what: 'flaps', long: 0.5, pitch: 9, gain: 0.8 }, ...[0.75, 1.04, 1.32].map((d, i) => ({ at: DONE + d, what: 'bounce', gain: 0.9 / (i * 1.6 + 1), pan: 0.4 })),
      { at: LISTO, what: 'flaps', long: 0.55, pitch: 11, gain: 0.8 }, { at: LISTO, what: 'boom', gain: 0.6 },
      { at: JUMP, what: 'whoosh', long: 0.5, gain: 0.6 }, { at: CARD, what: 'thump', gain: 0.9 }, { at: CARD, what: 'boom', gain: 0.7 },
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const left = { align: 'left' as const, x: by(0.07, 0.08) };
    return [
      { from: 0.15, to: ZERO, end: 'cut', text: s.ask, size: by(150, 160), y: by(0.5, 0.15), color: '#1d1d1f', step: 0.09, ...left },
      ...s.free.map((text, i) => ({ from: PASS[i] + 0.12, to: PASS[i + 1] - 0.55, text: [text], size: by(124, lang === 'ru' ? 104 : 124), y: by(0.88, 0.8), step: 0.05 })),
      { from: TABLE + 0.35, to: DONE, end: 'cut' as const, text: s.easy, size: by(118, lang === 'ru' ? 132 : 132), y: by(0.5, 0.15), color: '#1d1d1f', ...left },
      { from: LISTO + 0.75, to: JUMP - 0.1, text: [s.note], size: by(60, 62), y: by(0.84, 0.66), color: '#6e6e73', weight: 560, step: 0.05 },
      { from: CARD + 0.25, to: 30, text: [ADDRESS], size: by(112, 124), y: by(0.79, 0.66), color: '#1d1d1f' },
      { from: CARD + 0.75, to: 30, text: [s.where], size: by(46, 44), y: by(0.905, 0.735), color: '#6e6e73', weight: 520, step: 0.03 },
    ];
  },
};
