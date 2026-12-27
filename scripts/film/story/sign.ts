// «Подпишите», «Поставьте печать»: лента чернил ложится росчерком, печать падает прямо в камеру, а подпись снимается с фотографии.
import { CatmullRomCurve3, PlaneGeometry, Vector3, type RawShaderMaterial } from 'three';
import { both, clamp, Clip, dice, into, line, mix, out, pop, seg, track, type Cue } from '../kit';
import { SIGNATURES } from '../../shots/signature';
import { INK, YELLOW_ROW } from './paper';
import { drawn, Page } from './sheet';
import { atWindow, between, mixed, shake, shift, type Near, type Part } from './stage';
import { Panel, place, Ribbon, stamper } from './things';
import { DEED } from './deed';
import { framed, type Look, type V3 } from './world';

const SKY = '#e6ebfb';
export const DEEP = '#2f62f5';
const SAY = {
  ru: { sign: ['Подпишите.'], stamp: ['Поставьте', 'печать.'], photo: ['Подпись', 'и печать —', 'прямо с фото.'] },
  en: { sign: ['Sign it.'], stamp: ['Stamp it.'], photo: ['Or lift them', 'straight', 'from a photo.'] },
};
/** Границы кадров: лента, печать, окно, фотография */
const [STAMP, HIT, WINDOW, PHOTO] = [3.5, 4, 5.5, 8.5];
const LIE: V3 = [-Math.PI / 2, 0.08, 0];

export const sign: Part = {
  from: 45, to: 57,
  async make(p) {
    const { world, deed, size, by, lang, tall } = p;
    const a = new Page(world, p.ink);
    const rows = [{ at: deed.find(DEED[lang].mark, 0, [2.5, 2]), color: YELLOW_ROW, go: 1 }];
    a.pose({ at: [0, 0.004, 0], turn: LIE });

    /* Лента: сначала летит петлёй по воздуху, потом идёт точно по росчерку */
    const start = new Vector3(...a.spot(p.stroke(0).x, p.stroke(0).y, 0.006));
    const loop = new CatmullRomCurve3([
      ...by([[-4.4, 1.35, 3.1], [-2.3, 0.78, 1.7], [0.1, 1.02, 0.1], [1.75, 1.5, -0.9], [2.0, 1.1, 0.35], [0.9, 0.62, 1.45], [-0.7, 0.55, 1.25]], [[-2.6, 2.3, 2.6], [-1.3, 1.5, 1.0], [0.35, 1.3, -0.5], [1.15, 1.05, 0.1], [0.85, 0.75, 1.25], [-0.15, 0.6, 1.6], [-0.75, 0.55, 1.2]]).map((v) => new Vector3(...v as V3)),
      new Vector3(start.x - 0.32, 0.3, start.z + 0.35), start,
    ], false, 'centripetal');
    const N = 220;
    const ribbon = new Ribbon(world, N, { color: '#2036c8', rough: 0.2, shine: 1 });
    const pts = Array.from({ length: N }, () => new Vector3());
    const ups = Array.from({ length: N }, () => new Vector3());
    const wide = new Array<number>(N).fill(0);
    /** Путь ленты: до единицы по воздуху, от единицы до двух по бумаге */
    const along = (u: number, v: Vector3): boolean => {
      if (u <= 1) { loop.getPoint(clamp(u), v); return true; }
      const w = p.stroke(Math.min(u - 1, 1));
      v.set(...a.spot(w.x, w.y, w.down ? 0.005 : 0.03));
      return w.down;
    };

    /* Низ печати виден, когда она падает прямо в камеру */
    const s = stamper(world);
    const rubber = drawn(1024, 1024, (g) => {
      g.fillStyle = '#1d2a86';
      g.beginPath(); g.arc(512, 512, 511, 0, 7); g.fill();
      g.translate(1024, 0);
      g.scale(-1, 1);
      const tint = document.createElement('canvas');
      [tint.width, tint.height] = [1024, 1024];
      const h = tint.getContext('2d')!;
      h.translate(0, 1024); h.scale(1, -1);
      h.drawImage(p.seal.image as CanvasImageSource, 60, 60, 904, 904);
      h.globalCompositeOperation = 'source-in';
      h.fillStyle = '#8fa4ff';
      h.fillRect(0, 0, 1024, 1024);
      g.drawImage(tint, 0, 0);
    });
    const face = world.mesh(new PlaneGeometry(0.4, 0.4).rotateX(Math.PI / 2).translate(0, -0.001, 0), { map: rubber, cut: true, glow: 0.75, rough: 0.35, shine: 0.3 });
    s.add(face);

    /* Окно программы */
    const clip = await Clip.open(tall ? `phone-sign-${lang}` : `sign-${lang}`);
    const win = tall ? new Panel(world, clip, [1.6, 3.2], { radius: 0.2, depth: 0.14, body: '#1d1d1f', finger: true, rim: 0.05 }) : new Panel(world, clip, [3.2, 2]);
    const f = (name: string) => clip.mark(name);
    const frame = (t: number) => (tall
      ? track(t, [[WINDOW, f('pad') + 10], [6.75, f('drawn'), line], [6.95, f('saved'), line], [7.3, f('signed') + 4, line], [7.6, f('stamp') - 20, line], [8.05, f('stamped') + 4, line], [PHOTO, f('stamped') + 26, line]])
      : track(t, [[WINDOW, f('picked') - 34], [6.45, f('signed') + 2, line], [6.75, f('signed') + 26, line], [6.85, f('stamp') - 28, line], [7.75, f('stamped'), line], [PHOTO, f('stamped') + 42, line]]));
    const near: [number, Near][] = tall
      ? [[WINDOW, [195, 420, 560, -26, 6]], [6.2, [195, 470, 420, -14, 5]], [6.9, [195, 470, 410, -6, 5]], [7.4, [195, 420, 420, 6, 4]], [PHOTO, [195, 420, 400, 14, 4]]]
      : [[WINDOW, [900, 330, 1500, 26, 7]], [5.95, [820, 380, 1250, 20, 6]], [6.5, [390, 560, 640, 4, 5]], [6.75, [390, 565, 640, 2, 5]], [7.1, [600, 480, 980, -6, 5]], [7.7, [420, 610, 640, -12, 5]], [PHOTO, [410, 620, 560, -17, 5]]];

    /* Телефон с фотографией подписи и печати */
    const roll = dice(12);
    const PH: [number, number] = [1.12, 2.3];
    const inked = (color: string) => drawn(1500, 620, (g) => {
      g.scale(5, 5); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = color; g.lineWidth = 2.9;
      for (const st of SIGNATURES.anna) { g.beginPath(); st.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); }
    });
    const signature = inked('#1b2f9c');
    // На фотографии бумага серая, свет неровный и всё чуть криво: так снимают на самом деле
    const inPhoto = { sign: [0.5, 0.37, 0.72, -0.1] as const, seal: [0.52, 0.66, 0.5, 0.12] as const };
    const photo = drawn(PH[0] * 1000, PH[1] * 1000, (g) => {
      const [w, h] = [PH[0] * 1000, PH[1] * 1000];
      const light = g.createRadialGradient(w * 0.3, h * 0.3, 50, w * 0.45, h * 0.5, h * 0.75);
      light.addColorStop(0, '#d9d2c4'); light.addColorStop(0.6, '#b9b1a2'); light.addColorStop(1, '#8c8578');
      g.fillStyle = light; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { g.fillStyle = `rgb(${roll() < 0.5 ? '255 250 240' : '60 50 40'} / ${roll() * 0.07})`; g.fillRect(roll() * w, roll() * h, 2 + roll() * 7, 1 + roll() * 3); }
      g.strokeStyle = 'rgb(70 90 130 / 0.22)'; g.lineWidth = 3;
      for (let y = -200; y < h + 200; y += 118) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y - 90); g.stroke(); }
      const put = (img: CanvasImageSource, [x, y, k, r]: readonly [number, number, number, number], ratio: number, flip = false) => { g.save(); g.translate(x * w, y * h); g.rotate(r); if (flip) g.scale(1, -1); g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.93; g.drawImage(img, (-k * w) / 2, (-k * w * ratio) / 2, k * w, k * w * ratio); g.restore(); };
      put(signature.image as CanvasImageSource, inPhoto.sign, 124 / 300);
      put(p.seal.image as CanvasImageSource, inPhoto.seal, 1, true);
    });
    const phone = new Panel(world, { name: '', take: { size: [100, 100], frames: [[0, 0, 0, 0]], marks: {} } } as never, PH, { radius: 0.15, depth: 0.1, body: '#1d1d1f', finger: true, rim: 0.035 });
    phone.show(photo);
    const lift = [
      world.mesh(new PlaneGeometry(1, 124 / 300), { map: signature, lift: 0.0002, rough: 0.6 }),
      world.mesh(new PlaneGeometry(1, 1), { map: p.seal, lift: 0.0002, rough: 0.6 }),
    ];
    lift.forEach((m) => { m.renderOrder = 8; m.rotation.order = 'YXZ'; world.box.add(m); });
    // Уголки вокруг находки: программа показывает, что именно вырежет
    const corners = drawn(400, 400, (g) => {
      g.strokeStyle = '#fff'; g.lineWidth = 13; g.lineCap = 'round'; g.lineJoin = 'round';
      for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const [a0, b0, k, q] = [x ? 385 : 15, y ? 385 : 15, x ? -1 : 1, y ? -1 : 1]; g.beginPath(); g.moveTo(a0, b0 + 62 * q); g.lineTo(a0, b0 + 16 * q); g.quadraticCurveTo(a0, b0, a0 + 16 * k, b0); g.lineTo(a0 + 62 * k, b0); g.stroke(); }
    });
    const found = [inPhoto.sign, inPhoto.seal].map(([x, y, k, r], i) => {
      const m = world.mesh(new PlaneGeometry(k * PH[0] * 1.12, k * PH[0] * (i ? 1.12 : 0.56)), { map: corners, glow: 1.4 });
      m.position.set((x - 0.5) * PH[0], (0.5 - y) * PH[1], 0.058);
      m.rotation.z = -r;
      m.renderOrder = 7;
      phone.group.add(m);
      return (m.material as RawShaderMaterial).uniforms.uAlpha;
    });

    return {
      load: (t) => (t >= WINDOW && t < PHOTO ? win.load(frame(t)) : Promise.resolve()),
      pose(t): Look {
        ribbon.mesh.visible = t < 3.02;
        s.visible = t >= STAMP && t < WINDOW;
        win.group.visible = t >= WINDOW && t < PHOTO;
        phone.group.visible = t >= PHOTO;
        lift.forEach((m) => { m.visible = false; });
        a.mesh.visible = t < WINDOW || t >= PHOTO;

        if (t < STAMP) {
          a.pose({ at: [0, 0.004, 0], turn: LIE });
          const head = t < 1.75 ? mix(0.02, 1, seg(t, 0, 1.75) ** 0.82) : 1 + both(seg(t, 1.75, 2.95)) * 0.999;
          const tail = Math.max(0, head - mix(0.62, 1.02, seg(t, 0.4, 2.2)) * (1 - 0.98 * both(seg(t, 2.1, 3.05))));
          for (let i = 0; i < N; i++) {
            const k = i / (N - 1);
            const u = mix(tail, head, k);
            const down = along(u, pts[i]);
            // В воздухе широкая, у бумаги — толщиной с линию пера
            const air = 1 - both(seg(u, 0.72, 1));
            wide[i] = mix(0.0066, 0.075 * (0.7 + 0.3 * Math.sin(u * 17)), air) * Math.min(1, k * 14 + 0.05, (1 - k) * 22 + 0.25) * (down ? 1 : 0) * (1 - seg(t, 2.92, 3.02));
            ups[i].set(Math.sin(u * 7) * air, 1, Math.cos(u * 5) * 0.8 * air).normalize();
          }
          ribbon.shape(pts, wide, ups, 0.22);
          a.ink({ rows, pens: [{ at: deed.sign, color: INK, go: head > 1 ? head - 1 : 0 }] });
          const mid = a.spot(deed.sign[0] + deed.sign[2] * 0.5, deed.sign[1] + deed.sign[3] * 0.6);
          const wideShot = framed(size, by([-0.75, 0.55, 0.1], [0, 0.55, -0.35]), by([5.2, 3.2], [2.9, 4.9]), [mix(-24, -10, seg(t, 0, 2.2)), mix(24, 30, seg(t, 0, 2.2))], { lens: 0.03 });
          const tight = framed(size, [mid[0] - by(0.13, 0), 0.02, mid[2]], by([0.98, 0.56], [0.66, 1.1]), [mix(-10, 6, seg(t, 1.6, 3.5)), 36], { lens: 0.012 });
          return { shot: between(wideShot, tight, both(seg(t, 0.95, 2.35))), light: { power: 0.84, sky: 0.42, key: [-3.2, 6.5, 4.5] }, air: { back: SKY, mirror: 0.08 }, reach: mix(5, 1.7, both(seg(t, 1.2, 2.4))) };
        }
        const at = a.spot(deed.seal.x, deed.seal.y);
        if (t < WINDOW) {
          const d = t - HIT;
          a.ink({ rows, pens: [{ at: deed.sign, color: INK, go: 1 }], seal: { ...deed.seal, go: d >= 0 ? 1 : 0 } });
          if (d < 0) {
            // Глазами листа: печать летит на нас
            a.mesh.visible = false;
            const k = seg(t, STAMP, HIT);
            place(s, { at: [0, 0.31 + 3.4 * (1 - k ** 1.7), 0], turn: [0, 0.35 * (1 - k), 0] });
            return { shot: { eye: [0, 0, 0.0001], at: [0, 1, 0], fov: by(58, 74), lens: 0.004, focus: [0, 0.6, 0] }, light: { power: 0.5, sky: 0.75, key: [-3, 6, 4] }, air: { back: SKY }, reach: 3, exposure: 1.02 };
          }
          const rise = d < 0.42 ? 0 : 3.4 * into(seg(d, 0.42, 1.1)) + 0.02 * seg(d, 0.42, 0.5);
          const high = 0.034 * Math.exp(-d * 2.6);
          const [lx, ly] = [(deed.seal.x - 0.5) * 2.1, (0.5 - deed.seal.y) * 2.97];
          a.pose({ at: [0, 0.004, 0], turn: LIE, drop: [lx, ly, high, d * 26] });
          place(s, { at: [at[0], 0.006 + rise, at[2]], turn: [0, 0.3, 0] });
          const shot = framed(size, [at[0] - by(0.6, 0), by(0.16, 0.24), at[2] + by(-0.05, -0.42)], by([mix(2.0, 1.55, seg(d, 0, 1.5)), 1.1], [mix(1.3, 1.02, seg(d, 0, 1.5)), 2]), [mix(-26, -12, seg(d, 0, 1.5)), mix(22, 34, both(seg(d, 0.1, 1.4)))], { lens: 0.018, focus: at });
          return { shot: shift(shot, shake(d, 0.05)), light: { power: 0.84, sky: 0.42, key: [-3.2, 6.5, 4.5] }, air: { back: SKY, mirror: 0.08 }, reach: 2.4 };
        }
        if (t < PHOTO) {
          const up = pop(t - WINDOW, 1.8, 8);
          place(win.group, { at: [by(2.6, 1.6) * (1 - up), by(1.35, 1.85), 0], turn: [0, -0.5 * (1 - up), 0] });
          const shot = atWindow(p, win, track<number[]>(t, near) as Near);
          shot.at[0] -= by(2.6, 1.6) * (1 - up);
          shot.eye[0] -= by(2.6, 1.6) * (1 - up);
          return { shot, light: { power: 0.74, sky: 0.46, key: [-3.4, 6.5, 6] }, air: { back: DEEP, mirror: 0.12, far: 40, tint: 0.35 }, reach: 4.2 };
        }
        /* Подпись снимается с фотографии и летит на договор */
        const d = t - PHOTO;
        const sheetAt: V3 = by<V3>([1.72, 1.62, -0.55], [0.5, 1.55, -0.6]);
        const phoneAt: V3 = by<V3>([-0.2, 1.34, 0.75], [-0.36, 2.2, 0.55]);
        a.pose({ at: sheetAt, turn: [by(-0.05, -0.05), by(-0.2, -0.16), 0], wave: [0.012, 1.6, 0.6, 0.5] });
        place(phone.group, { at: [phoneAt[0], phoneAt[1] + 0.03 * Math.sin(d * 1.8), phoneAt[2]], turn: [0, by(0.3, 0.22), by(0.05, -0.05)], s: by(1, 0.8) });
        phone.group.updateMatrixWorld();
        found.forEach((v, i) => { v.value = seg(d, 0.55 + i * 0.25, 0.7 + i * 0.25) * (1 - seg(d, 1.3 + i * 0.25, 1.6 + i * 0.25)); });
        const flights = [{ from: 1.25, spot: inPhoto.sign, to: [deed.sign[0] + deed.sign[2] / 2, deed.sign[1] + deed.sign[3] / 2, 0.48, 0] as const }, { from: 1.5, spot: inPhoto.seal, to: [deed.seal.x, deed.seal.y, 0.4, -deed.seal.angle] as const }];
        const landed = flights.map(({ from }) => d >= from + 1);
        flights.forEach(({ from, spot: [x, y, k, r], to }, i) => {
          const g = seg(d, from, from + 1);
          const m = lift[i];
          m.visible = d > from - 0.35 && g < 1;
          if (!m.visible) return;
          const s0 = by(1, 0.8);
          const p0 = new Vector3((x - 0.5) * PH[0], (0.5 - y) * PH[1], 0.056).applyMatrix4(phone.group.matrixWorld);
          const p1 = new Vector3(...a.spot(to[0], to[1], 0.012));
          const e = both(g);
          const pull = out(seg(d, from - 0.35, from)) * 0.16;
          m.position.set(mix(p0.x, p1.x, e), mix(p0.y, p1.y, e) + 0.5 * Math.sin(Math.PI * e), mix(p0.z, p1.z, e) + pull * (1 - e) + 0.95 * Math.sin(Math.PI * e));
          m.rotation.set(mix(0, -0.05, e) + 0.35 * Math.sin(Math.PI * e), mix(by(0.3, 0.22), by(-0.2, -0.16), e) + Math.sin(Math.PI * e) * 0.6, mix(by(0.05, -0.05) - r, to[3], e));
          m.scale.setScalar(mix(k * PH[0] * s0, to[2], e) * (1 + 0.1 * Math.sin(Math.PI * e)));
        });
        a.ink({ rows, pens: [{ at: deed.sign, color: INK, go: landed[0] ? 1 : 0 }], seal: { ...deed.seal, go: landed[1] ? 1 : 0 } });
        const k = seg(d, 0, 3.5);
        const goal = a.spot(deed.sign[0] + deed.sign[2] * 0.62, deed.sign[1] + deed.sign[3] * 0.75, 0.05);
        const both2 = framed(size, mixed(by<V3>([-0.5, 1.45, 0], [0, 2.0, 0]), by<V3>([-0.4, 1.42, 0], [0, 1.95, 0]), k), by([5.6 - 0.3 * k, 3.2], [2.7 - 0.12 * k, 4.8]), [mix(-12, -2, k), 4], { lens: 0.02, focus: [phoneAt[0], phoneAt[1], phoneAt[2] + 0.05] });
        const page = framed(size, goal, by([1.95 - 0.15 * k, 1.1], [1.25 - 0.08 * k, 2.1]), [mix(8, 14, k), 3], { lens: 0.02 });
        return {
          shot: between(both2, page, both(seg(d, 1.35, 2.5))),
          light: { power: 0.8, sky: 0.45, key: [3, 6.5, 6.5] }, air: { back: SKY, mirror: 0.12 }, reach: 5,
        };
      },
    };
  },
  cues({ by }) {
    const app: Cue[] = by<Cue[]>(
      [{ at: 6.42, what: 'click' }, { at: 6.95, what: 'click', gain: 0.7 }, { at: 7.72, what: 'stamp', gain: 0.6 }],
      [{ at: 5.7, what: 'pen', long: 1, gain: 0.7 }, { at: 6.95, what: 'tap', gain: 0.8 }, { at: 7.28, what: 'tap' }, { at: 7.62, what: 'tap', gain: 0.8 }, { at: 8.02, what: 'stamp', gain: 0.6 }],
    );
    return [
      { at: 0.1, what: 'whoosh', long: 1.3, gain: 0.7, pan: -0.3 }, { at: 1.75, what: 'pen', long: 1.2 },
      { at: HIT, what: 'stamp', gain: 1.15 }, { at: HIT, what: 'boom', gain: 0.45 }, { at: HIT + 0.42, what: 'flutter', long: 0.5, gain: 0.5 },
      { at: WINDOW, what: 'slide' }, ...app,
      { at: PHOTO, what: 'whoosh', long: 0.5, gain: 0.45 }, { at: PHOTO + 0.55, what: 'pop', pitch: 7, gain: 0.7 }, { at: PHOTO + 0.8, what: 'pop', pitch: 12, gain: 0.7 },
      { at: PHOTO + 1.25, what: 'whoosh', long: 0.95, gain: 0.55, pan: 0.2 }, { at: PHOTO + 1.5, what: 'whoosh', long: 0.95, gain: 0.55, pan: 0.4 },
      { at: PHOTO + 2.25, what: 'pat' }, { at: PHOTO + 2.5, what: 'stamp', gain: 0.55 },
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const ink = { color: '#1d1d1f' };
    const left = by({ x: 0.06, align: 'left' as const }, { x: 0.08, align: 'left' as const });
    return [
      { from: 0.1, to: by(1.9, 1.5), text: s.sign, size: by(170, 168), y: by(0.2, 0.14), ...left, ...ink },
      { from: HIT, to: WINDOW, end: 'cut', start: 'cut', text: s.stamp, size: by(lang === 'ru' ? 150 : 170, 168), y: by(lang === 'ru' ? 0.24 : 0.2, 0.15), ...left, ...ink },
      { from: PHOTO + 0.05, to: PHOTO + 1.6, text: lang === 'ru' ? by<string[]>(s.photo, [`${s.photo[0]} ${s.photo[1]}`, s.photo[2]]) : by<string[]>(s.photo, [s.photo[0], s.photo.slice(1).join(' ')]), size: by(100, 104), y: by(0.5, 0.11), ...left, ...ink },
    ];
  },
};
