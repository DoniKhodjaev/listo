// «Исправьте»: буквы встают с бумаги и уходят, на их место падают другие, а строка смыкается.
import { Color, PlaneGeometry } from 'three';
import { both, Clip, into, line, mix, out, pop, seg, track } from '../kit';
import { DEED } from './deed';
import { Letters } from './letters';
import { drawn } from './sheet';
import { between, enter, type Near, type Part } from './stage';
import { Panel } from './things';
import { framed, type Look } from './world';

const PALE = '#dff3e6';
const GREEN = '#17b26a';
const SAY = {
  ru: { fix: ['Исправьте.'], more: ['Текст правится', 'прямо в PDF.'] },
  en: { fix: ['Fix it.'], more: ['Edit the text', 'right in the PDF.'] },
};
const SERIF = '/fonts/pdf/LiberationSerif-Regular.ttf';
const BLACK = '#17171a';
const CUT = 3.5;
/** Когда уходят старые буквы и с какого мига падают новые */
const [OUT, IN] = [1, 1.5];

export const fix: Part = {
  from: 57, to: 67,
  async make(p) {
    const { world, size, by, lang } = p;
    const { mark, word: [was, now] } = DEED[lang];
    const [before, after] = mark.split(was);
    const font = new FontFace('Deed', `url(${SERIF})`);
    document.fonts.add(await font.load());
    // Три куска строки: слева, само слово и справа. Правый потом подъедет
    const px = 460;
    const text = (s: string) => {
      const m = document.createElement('canvas').getContext('2d')!;
      m.font = `${px}px Deed`;
      m.fontKerning = 'none';
      const w = m.measureText(s).width / px;
      const map = drawn(Math.ceil(w * px) + 40, px * 1.4, (g) => { g.font = `${px}px Deed`; g.fontKerning = 'none'; g.fillStyle = BLACK; g.fillText(s, 20, px); });
      const mesh = world.mesh(new PlaneGeometry(w + 40 / px, 1.4).translate(w / 2, 0.3, 0).rotateX(-Math.PI / 2), { map, lift: 0.00002 });
      world.box.add(mesh);
      return { mesh, w };
    };
    const [left, right] = [text(before), text(after)];
    const kind = { size: 1, depth: 0.34, bevel: 0.006, track: 0, font: SERIF, left: true };
    // Сверху буквы напечатаны, а бока зелёные: иначе чёрное сливается с чёрным
    const paint = { color: BLACK, rough: 0.42, shine: 0.3, uniforms: { uSide: { value: new Color(GREEN) } }, extra: `uniform vec3 uSide; void extra(inout vec3 body, vec3 n, bool front) { body = mix(uSide, body, step(${kind.depth.toFixed(3)}, vPaper.z)); }` };
    const old = await Letters.make(world, was, kind, paint);
    const fresh = await Letters.make(world, now, kind, paint);
    const x0 = -old.width / 2;
    const paper = world.mesh(new PlaneGeometry(22, 5.2).rotateX(-Math.PI / 2), { color: '#ffffff', rough: 0.9 });
    const chosen = world.mesh(new PlaneGeometry(1, 1.12).translate(0.5, 0.3, 0).rotateX(-Math.PI / 2), { color: '#a9cfff', lift: 0.00001 });
    world.box.add(paper, chosen);
    left.mesh.position.set(x0 - left.w, 0.012, 0);
    paper.position.set(0, 0.004, -0.3);
    chosen.position.set(x0 - 0.03, 0.009, 0);

    const clip = await Clip.open(`edit-${lang}`);
    const win = new Panel(world, clip, [3.2, 2]);
    const f = (name: string) => clip.mark(name);
    const frame = (t: number) => track(t, [[CUT, f('open') - 62], [5.75, f('open') - 2, line], [6.05, f('open') + 12, line], [6.85, f('typed'), line], [8.4, f('typed') + 40, line], [10, clip.length - 1, line]]);
    const near: [number, Near][] = by<[number, Near][]>(
      [[CUT, [110, 380, 2100, -34, 9]], [5.1, [180, 386, 1880, -26, 7]], [5.9, [560, 290, 620, -9, 5]], [7, [575, 292, 560, -2, 5]], [7.7, [890, 330, 860, 12, 5]], [8.5, [900, 336, 840, 15, 5]], [10, [640, 400, 1330, 21, 6]]],
      [[CUT, [430, 330, 1150, -30, 8]], [5.1, [470, 330, 1000, -20, 6]], [5.9, [560, 300, 420, -7, 4]], [7, [570, 300, 390, 0, 4]], [7.8, [1010, 330, 470, 10, 4]], [8.6, [1030, 340, 460, 13, 4]], [10, [700, 380, 800, 19, 5]]],
    );
    return {
      load: (t) => (t >= CUT ? win.load(frame(t)) : Promise.resolve()),
      pose(t): Look {
        const open = t >= CUT;
        win.group.visible = open;
        for (const m of [left.mesh, right.mesh, old.mesh, fresh.mesh, paper, chosen]) m.visible = !open;
        if (!open) {
          const lie: [number, number, number] = [-Math.PI / 2, 0, 0];
          old.pose({ at: [x0, 0.01, 0], turn: lie, hide: t > 2.3 });
          fresh.pose({ at: [x0, 0.01, 0], turn: lie, hide: t < IN - 0.4 });
          for (let i = 0; i < old.n; i++) {
            // Буква встаёт с листа, а потом прыгает мимо камеры
            const up = pop(t - 0.55 - i * 0.05, 2.6, 9);
            const d = Math.max(0, t - OUT - i * 0.055);
            const side = i - (old.n - 1) / 2;
            old.put(i, { x: side * 0.7 * d + d * 2.9, y: -d * 1.1, z: d * (6.4 + (i % 3) * 1.3) - d * d * 1.5, rx: d * (3 + (i % 2) * 2.4), ry: d * (i % 2 ? 3.4 : -2.6), rz: d * side * 0.7, d: mix(0.014, 1, Math.max(0, up)) });
          }
          const calm = both(seg(t, 2.62, 2.95));
          for (let i = 0; i < fresh.n; i++) {
            const at = IN + i * 0.125;
            const fall = seg(t, at - 0.3, at);
            const s = t < at ? 0 : Math.exp(-(t - at) * 10) * Math.sin((t - at) * 32) * 0.12;
            fresh.put(i, { x: t < at ? 2.2 * (1 - fall * fall) : 0, z: t < at ? 5 * (1 - fall * fall) : Math.abs(s) * 0.7, s: t < at - 0.3 ? 0 : 1, rz: t < at ? (1 - fall) * (i % 2 ? 0.7 : -0.7) : s * 0.3, rx: t < at ? (1 - fall) * 0.9 : 0, d: mix(1, 0.014, calm) });
          }
          // Строка смыкается, когда новое слово уже стоит
          const shut = pop(t - 2.12, 1.5, 9);
          const w = mix(old.width, fresh.width, shut);
          right.mesh.position.set(x0 + w, 0.012, 0);
          const grab = both(seg(t, 0.3, 0.6));
          chosen.scale.set(Math.max(0.001, (w + 0.06) * grab * (1 - both(seg(t, 2.72, 3)))), 1, 1);
          const close = framed(size, [x0 + old.width * mix(0.42, 0.5, seg(t, 0, 2)), by(0.12, 0.3), by(-0.38, -0.3)], by([5.1 - 0.5 * seg(t, 0, 2.2), 2.9], [3.3 - 0.25 * seg(t, 0, 2.2), 5.6]), [mix(-20, -5, seg(t, 0, 2.4)), mix(33, 40, seg(t, 0, 2.4))], { lens: 0.03, focus: [x0 + old.width / 2, 0, -0.3] });
          const mid = x0 + (fresh.width + right.w - left.w) / 2;
          const whole = framed(size, [by(mid, x0 + (fresh.width + right.w) / 2), 0, by(-0.75, -0.9)], by([left.w + fresh.width + right.w + 1.6, 6], [fresh.width + right.w + 0.7, 8]), [0, 62], { lens: 0.02 });
          return { shot: between(close, whole, both(seg(t, 2.25, 3.2))), light: { power: 0.82, sky: 0.43, key: [-3.4, 6.5, 4.6] }, air: { back: PALE }, reach: 6 };
        }
        return { shot: enter(p, win, t - CUT, by(1.35, 1.5), track<number[]>(t, near) as Near), light: { power: 0.74, sky: 0.46, key: [-3.4, 6.5, 6] }, air: { back: GREEN, mirror: 0.12, far: 40, tint: 0.35 }, reach: 4.2 };
      },
    };
  },
  cues() {
    return [
      { at: 0.28, what: 'slide', gain: 0.8 }, ...Array.from({ length: 5 }, (_, i) => ({ at: 0.55 + i * 0.05, what: 'pop', pitch: i * 2, gain: 0.5, pan: i * 0.12 - 0.2 })),
      { at: 0.98, what: 'whoosh', long: 0.6, gain: 0.7, pan: 0.5 },
      ...Array.from({ length: 4 }, (_, i) => ({ at: 1.5 + i * 0.125, what: 'thump', gain: 0.4 })), { at: 2.1, what: 'slide', gain: 0.7 }, { at: 2.75, what: 'pat' },
      { at: CUT, what: 'slide' }, { at: 5.75, what: 'click' }, { at: 6.05, what: 'type', long: 0.8, gain: 0.95 }, { at: 7.1, what: 'whoosh', long: 0.7, gain: 0.25, pan: 0.4 },
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    return [
      { from: 0.1, to: 3.4, end: 'cut', text: s.fix, size: by(170, 168), x: by(0.06, 0.08), y: by(0.2, 0.14), align: 'left', color: '#1d1d1f' },
      { from: CUT + 0.25, to: by(5.2, 5.1), text: s.more, size: by(88, 104), x: by(0.05, 0.08), y: by(0.5, 0.14), align: 'left', color: '#fff', weight: 660, step: 0.05 },
    ];
  },
};
export { into, out };
