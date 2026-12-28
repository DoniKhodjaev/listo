// «Прочитайте скан» и «Переведите»: свет проходит по фотографии, слова оживают и встают ровно, а потом говорят на чужих языках.
import { PlaneGeometry } from 'three';
import { both, line, mix, out, pop, seg, track } from '../kit';
import { count, INTO, noun, READS, WORDS } from '../tongues';
import { Letters, turnOver } from './letters';
import { drawn, Page, picture } from './sheet';
import { between, mixed, type Part, type Props, type Say } from './stage';
import { atlas, Cards, leaf, names, seat, tile } from './things';
import { framed, type Look, type V3 } from './world';

const NAVY = '#0c1836';
export const VIOLET = '#5a3df0';
/** У каждого числа языков рядом свой глагол, читает или переводит: без него числа спорят друг с другом */
const SAY = {
  ru: { read: ['Прочитайте', 'скан.'], reads: 'Читает', turn: ['И переведите', `на ${count(INTO, 'ru')}.`], here: ['Прямо на вашем', 'компьютере.'] },
  en: { read: ['Read a scan.'], reads: 'Reads', turn: ['And translate it', `into ${count(INTO, 'en')}.`], here: ['Right on your', 'computer.'] },
};
/** На этих языках слово стоит во весь кадр. С последнего камера отъезжает, и видно, что это одна карточка из многих */
const FIRST = { ru: ['Русский', 'English', 'Deutsch', 'Français', 'Español'], en: ['English', 'Русский', 'Deutsch', 'Français', 'Español'] };
const BACKS = [VIOLET, '#0a6cf0', '#f2542d', '#0f9f6e', '#e0307a', '#d47a00', '#7a2ff0', '#0b8fb3', '#d6304a', '#2f9e44', '#3b5bfd', '#e8590c', '#ae3ec9', '#1098ad'];
/** Границы: стена языков, слово, страница */
const [WALL, WORD, PAGE] = [4, 8, 12];
/** Слово меняется на каждый удар. Цвет и подпись меняются посреди переворота и между кадрами, иначе в одном кадре видны и прежние, и новые */
const FLIPS = [0.5, 1, 1.5, 2].map((v) => v + WORD);
const MID = 0.045;
/** Последний переворот: пол за словом становится карточкой */
const MANY = FLIPS.at(-1)! + MID;
/** Обе стены складываются к удару */
const LAND = { reads: WALL + 1.5, tells: WORD + 3 };
const [TW, TH] = [1, 0.56];

/** Плитки рядами: нижний ряд стоит на полу. Волна идёт от ближних к дальним, и последняя плитка показывает лицо в удар */
function rows(n: number, cols: number, far: (col: number, row: number) => number, from: number, hit: number): { at: V3; when: number; pan: number; pitch: number }[] {
  const all = Array.from({ length: n }, (_, i) => {
    const [col, row] = seat(i, n, cols);
    return { at: [(col - (cols - 1) / 2) * 1.09, 0.32 + (Math.ceil(n / cols) - 1 - row) * 0.65, 0] as V3, when: far(col, row), pan: (col / (cols - 1)) * 1.2 - 0.6, pitch: col + row };
  });
  const most = Math.max(...all.map((x) => x.when));
  return all.map((x) => ({ ...x, when: mix(from, hit - 0.2, x.when / most) }));
}
const reads = (by: Props['by']) => rows(READS.length, by(10, 6), (col, row) => col * 0.85 + row, WALL + 0.12, LAND.reads);
/** Карточки со словом «договор»: та, с которой отъезжает камера, стоит посередине, и волна расходится от неё */
function tells({ by, lang }: Props) {
  const cols = by(8, 5);
  const [c, r] = [cols, Math.ceil(INTO.length / cols)].map((n) => Math.floor((n - 1) / 2));
  const mid = r * cols + c;
  const star = FIRST[lang].at(-1)!;
  const list = INTO.filter((x) => x !== star);
  list.splice(mid, 0, star);
  return rows(INTO.length, cols, (col, row) => Math.hypot((col - c) * 1.09, (row - r) * 0.65), WORD + 2.2, LAND.tells)
    .map((x, i) => ({ ...x, name: list[i], color: BACKS[(i - mid + 4 + BACKS.length * 9) % BACKS.length], star: i === mid }));
}
/** Скан лежит криво: на столько повёрнут */
const SKEW = -0.038;
const SCAN = [1, 3];
const [SW, SH] = [2.1, 2.97];
const STRIPS = 33;

export const scan: Part = {
  from: 67, to: 83,
  async make(p) {
    const { world, size, by, lang, deed } = p;
    /* Скан, свет и слова */
    const old = new Page(world, { ...p.ink, map: p.photo }, { rough: 0.9 });
    const clean = new Page(world, p.ink, { rough: 0.9 });
    const [W, H] = deed.size;
    const words = new Cards(world, deed.words.length, new PlaneGeometry(1, 1), { map: p.page, rough: 0.9 });
    const fade = (g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, stops: [number, string][]) => { const f = g.createLinearGradient(x0, y0, x1, y1); stops.forEach(([k, c]) => f.addColorStop(k, c)); g.fillStyle = f; g.fillRect(0, 0, g.canvas.width, g.canvas.height); };
    // Полоса света на листе, занавес света над ним и сама нить
    const spill = world.mesh(new PlaneGeometry(SW + 0.1, 0.62), { map: drawn(8, 256, (g) => fade(g, 0, 0, 0, 256, [[0, 'rgb(90 160 255 / 0)'], [0.47, 'rgb(90 160 255 / 0.5)'], [0.5, 'rgb(190 225 255 / 0.95)'], [0.53, 'rgb(90 160 255 / 0.5)'], [1, 'rgb(90 160 255 / 0)']])), glow: 1.6, lift: 0.0002 });
    const veil = world.mesh(new PlaneGeometry(SW + 0.5, 0.75).translate(0, 0.375, 0).rotateX(Math.PI / 2), { map: drawn(256, 256, (g) => { fade(g, 0, 0, 0, 256, [[0, 'rgb(110 175 255 / 0)'], [0.6, 'rgb(110 175 255 / 0.1)'], [1, 'rgb(140 195 255 / 0.55)']]); g.globalCompositeOperation = 'destination-in'; fade(g, 0, 0, 256, 0, [[0, 'rgb(0 0 0 / 0)'], [0.16, '#000'], [0.84, '#000'], [1, 'rgb(0 0 0 / 0)']]); }), glow: 1.4 });
    const thread = world.mesh(new PlaneGeometry(SW + 0.5, 0.018), { map: drawn(256, 8, (g) => fade(g, 0, 0, 256, 0, [[0, 'rgb(255 255 255 / 0)'], [0.12, '#fff'], [0.88, '#fff'], [1, 'rgb(255 255 255 / 0)']])), glow: 9, lift: 0.0003 });
    [spill, veil, thread].forEach((m, i) => { m.renderOrder = 10 + i; old.mesh.add(m); });

    /* Стена языков */
    const plates = await names(READS, [512, 288], 114, '#141a33');
    const wall = new Cards(world, READS.length, tile(TW, TH, 0.1, 0.07), { map: plates.map, rough: 0.55, shine: 0.2 });
    const spots = reads(by);

    /* Слово на всех языках: сначала огромное, потом на своей карточке */
    const cards = tells(p);
    const hero = cards.find((x) => x.star)!;
    const board = atlas(cards.length, [900, 504], (g, i) => {
      g.fillStyle = cards[i].color;
      g.fillRect(0, 0, 900, 504);
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.font = '600 76px Inter';
      g.fillText(cards[i].name, 450, 420);
    });
    const many = new Cards(world, cards.length, tile(TW, TH, 0.07, 0.07), { map: board.map, rough: 0.5, shine: 0.2 });
    const giant = new Map<string, Letters>();
    const EM = by(1.75, 0.98);
    for (const n of INTO) giant.set(n, await Letters.make(world, WORDS[n], { size: EM, depth: by(0.34, 0.2), bevel: 0.018, fine: FIRST[lang].includes(n) ? 14 : 4 }, { color: '#ffffff', rough: 0.35, shine: 0.35 }));
    const fit = (g: Letters) => Math.min(1, by(6.7, 2.95) / g.width);
    /** Где стоит огромное слово и во сколько раз оно меньше на карточке */
    const [HOME, SMALL] = [[0, by(0.5, 0.29), 0] as V3, by(0.12, 0.28)];
    /** Слово держится на лице карточки и поворачивается вместе с ней: at — середина карточки, a — поворот. Короткое слово не крупнее остальных */
    const onCard = (g: Letters, at: V3, a = 0): { at: V3; turn: V3; s: number } => {
      const s = Math.min(fit(g) * SMALL, 0.22 / EM);
      const [y, z] = [0.045 - g.mid[0][1] * s, 0.035];
      return { at: [at[0], at[1] + y * Math.cos(a) - z * Math.sin(a), at[2] + y * Math.sin(a) + z * Math.cos(a)], turn: [a, 0, 0], s };
    };

    /* Страница, у которой каждая строка переворачивается */
    const other = await picture(`/media/takes/tongue-${lang}/page.png`);
    const done = new Page(world, { ...p.ink, map: other }, { rough: 0.9 });
    const strip = leaf(SW, SH / STRIPS, 0.004);
    const [front, back] = [p.page, other].map((map) => new Cards(world, STRIPS, strip, { map, rough: 0.9 }));

    return {
      pose(t): Look {
        const [scanning, walls, wording] = [t < WALL, t >= WALL && t < WORD, t >= WORD && t < PAGE];
        old.mesh.visible = scanning && t < 3.86;
        clean.mesh.visible = scanning && t >= 3.86;
        done.mesh.visible = false;
        words.mesh.visible = scanning && t < 3.86;
        wall.mesh.visible = walls;
        many.mesh.visible = wording && t >= MANY;
        front.mesh.visible = back.mesh.visible = false;
        giant.forEach((g) => { g.mesh.visible = false; });

        if (scanning) {
          const come = pop(t, 1.05, 5.5);
          const at: V3 = by<V3>([1.05 + 2.2 * (1 - come), 1.72, 0], [0, 1.62 - 2.6 * (1 - come), 0]);
          const turn: V3 = [-0.12, by(-0.3, -0.16) + 1.1 * (1 - come) + 0.07 * Math.sin(t * 0.9), 0.02];
          old.pose({ at, turn });
          clean.pose({ at, turn });
          clean.ink({});
          words.mesh.position.set(...at);
          words.mesh.rotation.set(turn[0], turn[1], turn[2], 'YXZ');
          const go = mix(-0.05, 1.06, seg(t, SCAN[0], SCAN[1]));
          old.ink({ wipe: go });
          const on = seg(t, SCAN[0] - 0.2, SCAN[0]) * (1 - seg(t, SCAN[1], SCAN[1] + 0.2));
          for (const m of [spill, veil, thread]) { m.visible = on > 0.01; m.position.set(0, (0.5 - go) * SH, m === veil ? 0.004 : 0.008); m.scale.set(on, 1, 1); }
          let n = 0;
          for (const [i, w] of deed.words.entries()) {
            const [x, y] = [((w.x + w.w / 2) / W - 0.5) * SW, (0.5 - (w.y + w.h / 2) / H) * SH];
            const [cx, cy] = [x * Math.cos(SKEW) - y * Math.sin(SKEW), x * Math.sin(SKEW) + y * Math.cos(SKEW)];
            // Строку на скане нить встречает там, где она лежит на самом деле
            const when = SCAN[0] + ((0.5 - cy / SH + 0.05) / 1.11) * (SCAN[1] - SCAN[0]);
            const k = t - when;
            if (k < 0) { words.put(i, { at: [0, 0, -1], s: 0.0001 }); continue; }
            n++;
            const high = out(seg(k, 0, 0.16)) * (1 - both(seg(k, 0.26, 0.74)));
            const even = both(seg(k, 0.12, 0.6));
            const [bw, bh] = [((w.w + 1.2) / W) * SW, ((w.h + 1.2) / H) * SH];
            const lit = 1 - seg(k, 0.05, 0.6);
            words.put(i, {
              at: [mix(cx, x, even), mix(cy, y, even), 0.005 + high * (0.24 + 0.1 * ((i * 37) % 10) / 10)], turn: [high * 0.5 * Math.sin(i * 2.1), high * 0.4 * Math.sin(i * 1.3), mix(SKEW, 0, even)], s: bh, w: bw / bh,
              look: [(w.x - 0.6) / W, 1 - (w.y + w.h + 0.6) / H, (w.w + 1.2) / W, (w.h + 1.2) / H], ink: [1 + 0.1 * lit, 1 + 0.45 * lit, 1 + 1.3 * lit, 1],
            });
          }
          words.flush(n ? deed.words.length : 0);
          const k = seg(t, 0, WALL);
          // Камера подходит к листу и спускается вместе с нитью
          const wide = framed(size, by<V3>([-0.1, 1.68, 0], [0, 2.02, 0]), by([6.1, 3.45], [2.75, 4.95]), [mix(-8, 9, k), mix(4, 7, k)], { lens: 0.02, focus: at });
          const y = at[1] + track(t, [[1.2, 0.72], [3, by(-0.5, 0.35), line]]);
          const near = framed(size, by<V3>([at[0] - 0.98, y, 0], [at[0], y + 0.35, 0]), by([3.75, 2.1], [1.95, 3.4]), [mix(-14, 12, seg(t, 1, 3)), mix(12, 7, seg(t, 1, 3))], { lens: 0.02, focus: [at[0], y, 0] });
          return {
            shot: between(wide, near, track(t, [[0.7, 0], [1.5, 1], [2.75, 1], [3.55, 0]])),
            light: { power: 0.62, sky: 0.4, key: [-3.2, 6.5, 6] }, air: { back: NAVY, mirror: 0.14, tint: 0.7 }, reach: 4.6,
          };
        }
        if (walls) {
          const d = t - WALL;
          spots.forEach(({ at, when }, i) => {
            const k = both(seg(t, when, when + 0.42));
            const nod = 0.03 * Math.sin(d * 1.7 + i * 0.9);
            wall.put(i, { at: [at[0], at[1], at[2] + Math.sin(k * Math.PI) * 0.35], turn: [0, Math.PI * (1 - k) + nod * k, 0], look: plates.look(i), ink: k > 0.5 ? [1, 1, 1, 1] : [0.28, 0.42, 0.95, 1] });
          });
          wall.flush();
          const k = seg(d, 0, 4);
          const near = framed(size, by<V3>([-3.4, 2.4, 0], [-1.3, 4.1, 0]), by([4, 2.3], [2.6, 4.6]), [-34, 6], { fov: 30, lens: 0.03 });
          const far = framed(size, by<V3>([mix(-0.55, -0.3, k), 2.45, 0], [-0.13, 4.2, 0]), by([12.4 - 0.5 * k, 6.7], [7.15 - 0.2 * k, 10.6]), [by(mix(-20, -7, k), mix(-22, -13, k)), 3], { fov: 30, lens: 0.02 });
          return { shot: between(near, far, both(seg(d, 0.05, 1.15))), light: { power: 0.72, sky: 0.44, key: [-4.5, 8.5, 8] }, air: { back: NAVY, mirror: 0.16, tint: 0.7 }, reach: 8 };
        }
        if (wording) {
          const n = FLIPS.filter((f) => t >= f).length;
          const k = seg(t, WORD, PAGE);
          const kick = Math.exp(-(t - (n ? FLIPS[n - 1] : WORD)) * 9) * 0.12;
          const lone = framed(size, [0, by(0.98, 0.5), 0], by([7.7 - 0.7 * k - kick, 4.2], [3.4 - 0.25 * k - kick, 6]), [mix(-15, 13, k), 9], { fov: 26, lens: 0.02 });
          const lamp: V3 = [-3.6, 6.5, 5.5];
          const words = FIRST[lang].map((x) => giant.get(x)!);
          const small = t >= MANY;
          const to = small ? onCard(words.at(-1)!, hero.at).at : HOME;
          if (small) {
            cards.forEach(({ at: [x, y], when, name, star }, i) => {
              const k = star ? 1 : both(seg(t, when, when + 0.42));
              const at: V3 = [x, y, Math.sin(k * Math.PI) * 0.35];
              const a = Math.PI * (k - 1);
              many.put(i, { at, turn: [a, 0, 0], look: board.look(i), ink: k > 0.5 ? [1, 1, 1, 1] : [0.5, 0.5, 0.5, 1] });
              const g = giant.get(name)!;
              g.pose({ ...onCard(g, at, a), hide: k < 0.5 });
              turnOver(g, 1);
            });
            many.flush();
          }
          words.forEach((g, i) => {
            const [came, left] = [i ? FLIPS[i - 1] : -1, FLIPS[i] ?? 99];
            if (t < came || t >= left + 0.24) return;
            g.pose({ at: to, s: fit(g) * (small ? SMALL : 1) });
            turnOver(g, i ? seg(t, came, came + 0.24) : 1, seg(t, left, left + 0.24));
          });
          const light = { power: 0.8, sky: 0.44, key: lamp };
          if (!small) return { shot: lone, light, air: { back: BACKS[FLIPS.filter((f) => t >= f + MID).length], mirror: 0.06, tint: 0.4 }, reach: 5 };
          // Тот же кадр в мире карточек: всё вокруг слова во столько же раз меньше
          const here = (v: V3): V3 => [0, 1, 2].map((j) => to[j] + (v[j] - HOME[j]) * SMALL) as V3;
          const near = { ...lone, eye: here(lone.eye), at: here(lone.at), lens: 0.02 * SMALL };
          const far = framed(size, by<V3>([0.3, 1.9, 0], [0.04, 3.05, 0]), by([10.4 - 0.6 * k, 5.6], [6.3 - 0.4 * k, 9.9]), [mix(-15, 13, k), 4], { fov: 30, lens: 0.02 });
          const go = both(seg(t, MANY, LAND.tells + 0.1));
          return {
            shot: between(near, far, go), light: { power: mix(0.8, 0.74, go), sky: 0.44, key: mixed(here(lamp), [-4.5, 8.5, 8], go), size: mix(1.5 * SMALL, 1.5, go) },
            air: { back: NAVY, mirror: 0.16, tint: 0.5 }, reach: mix(5 * SMALL, 8, go),
          };
        }
        /* Страница переворачивается построчно */
        const d = t - PAGE;
        const come = pop(d + 0.08, 1.3, 7);
        const at: V3 = by<V3>([1.1, 1.72 - 2.4 * (1 - come), 0], [0, 1.6 - 2.4 * (1 - come), 0]);
        const turn: V3 = [-0.08, by(-0.26, -0.14) + 0.25 * seg(d, 0, 4), 0];
        const [start, lag, long] = [0.62, 0.026, 0.62];
        const end = start + STRIPS * lag + long;
        const still = d < start || d > end;
        clean.pose({ at, turn, hide: d >= start });
        done.pose({ at, turn, hide: d <= end });
        clean.ink({});
        done.ink({});
        for (const c of [front, back]) { c.mesh.visible = !still; c.mesh.position.set(...at); c.mesh.rotation.set(turn[0], turn[1], turn[2], 'YXZ'); }
        if (!still) {
          for (let i = 0; i < STRIPS; i++) {
            const a = Math.PI * both(seg(d, start + i * lag, start + i * lag + long));
            const y = (0.5 - (i + 0.5) / STRIPS) * SH;
            const up = Math.sin(a) * 0.12;
            const look: [number, number, number, number] = [0, 1 - (i + 1) / STRIPS, 1, 1 / STRIPS];
            front.put(i, { at: [0, y, up], turn: [a, 0, 0], s: a < Math.PI / 2 ? 1 : 0.0001, look });
            back.put(i, { at: [0, y, up], turn: [a - Math.PI, 0, 0], s: a >= Math.PI / 2 ? 1 : 0.0001, look });
          }
          front.flush();
          back.flush();
        }
        const k = seg(d, 0, 4);
        return {
          shot: framed(size, by<V3>([-0.05, 1.68, 0], [0, 2.05, 0]), by([6 - 0.8 * k, 3.5 - 0.42 * k], [2.7 - 0.15 * k, 4.9 - 0.3 * k]), [mix(-9, 7, k), 4], { lens: 0.02, focus: at }),
          light: { power: 0.76, sky: 0.45, key: [-3.4, 6.5, 6] }, air: { back: VIOLET, mirror: 0.12, tint: 0.35 }, reach: 4.6,
        };
      },
    };
  },
  cues(p) {
    return [
      { at: 0.95, what: 'scan', long: 2.05, gain: 1.3 }, { at: 1.35, what: 'print', long: 2, gain: 0.8 },
      ...reads(p.by).map(({ when, pan, pitch }) => ({ at: when + 0.05, what: 'flap', gain: 0.42, pan, pitch })),
      { at: LAND.reads, what: 'hit', gain: 0.7 },
      ...FLIPS.flatMap((at, i) => [{ at: at - 0.03, what: 'flaps', long: 0.2, pitch: 7, gain: 0.6 }, { at, what: 'hit', gain: 0.35 + i * 0.02 }]),
      { at: MANY + 0.1, what: 'whoosh', long: 0.7, gain: 0.7 },
      ...tells(p).filter((x) => !x.star).map(({ when, pan, pitch }) => ({ at: when + 0.05, what: 'flap', gain: 0.38, pan, pitch })),
      { at: LAND.tells, what: 'hit', gain: 0.7 },
      { at: PAGE + 0.6, what: 'flaps', long: 1.5, pitch: 34, gain: 0.5 },
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const side = by({ x: 0.06, align: 'left' as const }, { x: 0.08, align: 'left' as const });
    const when = reads(by).map((x) => x.when);
    const last = Math.max(...when);
    const live = (from: number) => (t: number) => String(when.filter((w) => from + t >= w + 0.16).length);
    const [n, langs] = [String(READS.length), noun(READS.length, lang)];
    return [
      { from: 0.15, to: 3.6, text: s.read, size: by(lang === 'ru' ? 136 : 128, 150), y: by(0.5, 0.13), ...side },
      ...by<Say[]>(
        [{ from: WALL + 0.9, to: WORD, end: 'cut', text: [`${s.reads} ${n} ${langs}`], live: live(WALL + 0.9), nth: 1, late: [0, 0.07, last - WALL - 0.85], size: lang === 'ru' ? 184 : 176, y: 0.152, weight: 700 }],
        [
          { from: WALL + 0.45, to: WORD, end: 'cut', text: [s.reads], size: 124, y: 0.066, ...side },
          { from: WALL + 0.8, to: WORD, end: 'cut', text: [n], live: live(WALL + 0.8), size: 300, y: 0.163, weight: 720, ...side },
          { from: last, to: WORD, end: 'cut', text: [langs], size: 124, y: 0.252, ...side },
        ],
      ),
      { from: WORD, to: PAGE, start: 'cut', end: 'cut', text: by<string[]>([s.turn.join(' ')], s.turn), size: by(lang === 'ru' ? 110 : 104, lang === 'ru' ? 124 : 112), y: by(0.13, 0.17), color: '#fff' },
      { from: WORD, to: MANY, start: 'cut', end: 'cut', text: [FIRST[lang][0]], live: (t) => FIRST[lang][FLIPS.filter((f) => t + WORD >= f + MID).length], size: by(160, 90), y: by(0.837, 0.602), color: 'rgb(255 255 255 / 0.9)', weight: 600 },
      { from: PAGE + 0.2, to: 16, end: 'cut', text: s.here, size: by(108, 124), y: by(0.5, 0.13), ...side },
    ];
  },
};
