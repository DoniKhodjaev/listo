// «А где в это время ваш файл?»: лист увозят в чужую серверную, а потом всё это идёт назад. И выключатель, после которого ничего не ломается.
import { BoxGeometry, Color, CylinderGeometry, Group, PlaneGeometry, type RawShaderMaterial } from 'three';
import { both, Clip, dice, line, mix, out, pop, seg, track } from '../kit';
import { DARK } from './paper';
import { drawn, Page } from './sheet';
import { between, enter, type Near, type Part } from './stage';
import { Cards, leaf, Panel, place, slab } from './things';
import { framed, type Look, type Shot, type V3 } from './world';

const SAY = {
  ru: { where: ['А где в это время', 'ваш файл?'], there: ['Онлайн-сервисы обычно', 'забирают его на свой сервер.'], here: ['Здесь он', 'никуда не едет.'], off: ['Выключите', 'интернет.'], still: ['Всё работает.'] },
  en: { where: ['And where is your file', 'all this time?'], there: ['Online tools usually', 'upload it to their servers.'], here: ['Here, it goes', 'nowhere.'], off: ['Turn off', 'the internet.'], still: ['It all still works.'] },
};
/** Поехал, пропал в щели, поехал назад, вернулся; выключатель, щелчок, окно */
export const [RIDE, GONE, BACK, HOME, SWITCH, OFF, WINDOW] = [3, 6.7, 7.1, 8.4, 10.5, 11.5, 12.5];
/** Проход между шкафами: длина, шаг и сколько их с каждой стороны */
const [LONG, STEP, SIDE] = [27, 1.24, 22];
const TALL = 4.4;
const [ROWS, DOTS] = [13, 4];
const COLD = '#101219';

export const night: Part = {
  from: 107, to: 123,
  async make(p) {
    const { world, size, by, lang } = p;
    const roll = dice(107);
    const sheet = new Page(world, p.ink, { rough: 0.9 });

    /* Серверная */
    const face = drawn(512, 1944, (g) => {
      g.fillStyle = '#17181d';
      g.fillRect(0, 0, 512, 1944);
      for (let r = 0; r < ROWS; r++) {
        const y = 30 + r * 146;
        g.fillStyle = r % 4 === 3 ? '#1c1d23' : '#24262e';
        g.fillRect(26, y, 460, 132);
        g.fillStyle = '#0e0f13';
        for (let x = 200; x < 460; x += 22) for (let k = 0; k < 4; k++) g.fillRect(x, y + 22 + k * 24, 13, 13);
        g.fillStyle = '#33353f';
        g.fillRect(26, y, 460, 4);
      }
    });
    const racks = new Cards(world, SIDE * 2, leaf(1.14, TALL, 1.2), { map: face, rough: 0.5, shine: 0.35 });
    const lamps = new Cards(world, SIDE * 2 * ROWS * DOTS, new PlaneGeometry(1, 1), { color: '#ffffff', glow: 2.4 });
    const spots = Array.from({ length: SIDE * 2 }, (_, i) => ({ x: (i % 2 ? 1 : -1) * 3.05, z: -1.6 - Math.floor(i / 2) * STEP, n: Math.floor(i / 2) }));
    spots.forEach((s, i) => racks.put(i, { at: [s.x, TALL / 2, s.z], turn: [0, s.x > 0 ? -Math.PI / 2 : Math.PI / 2, 0] }));
    racks.flush();
    const tones: [number, number, number][] = [[0.16, 0.62, 1], [0.16, 0.62, 1], [0.35, 0.95, 0.75], [0.8, 0.9, 1], [1, 0.62, 0.2]];
    const dots = Array.from({ length: lamps.n }, () => ({ tone: tones[Math.floor(roll() * tones.length)], pace: 2 + roll() * 9, shift: roll() * 6, thr: -0.7 + roll() * 0.9 }));
    const wall = world.mesh(new BoxGeometry(12, TALL, 1).translate(0, TALL / 2, 0), { color: '#1d1e25', rough: 0.5, shine: 0.3 });
    wall.position.z = -LONG - 0.7;
    const slot = world.mesh(new PlaneGeometry(2.6, 0.07), { color: '#cfe6ff', glow: 7, lift: 0.001 });
    const halo = world.mesh(new PlaneGeometry(7.4, 2.9), { color: '#5aa5ff', alpha: 1.5, defines: { HALO: 1 }, lift: 0.0006 });
    const hall = new Group();
    hall.add(wall, slot, halo);
    world.box.add(hall);
    slot.position.set(0, 1.5, -LONG - 0.19);
    halo.position.set(0, 1.5, -LONG - 0.195);

    /* Выключатель */
    const track3 = world.paint({ color: '#30d158', rough: 0.4, shine: 0.3 });
    const base = world.mesh(slab(3.7, 2.05, 1.02, 0.42, 0.1), track3);
    const knob = world.mesh(new CylinderGeometry(0.9, 0.9, 0.34, 96).rotateX(Math.PI / 2), { color: '#f7f7fa', rough: 0.35, shine: 0.35 });
    const wifi = (ink: string) => drawn(512, 512, (g) => {
      g.strokeStyle = g.fillStyle = ink;
      g.lineWidth = 40;
      g.lineCap = 'round';
      for (const r of [88, 166, 244]) { g.beginPath(); g.arc(256, 372, r, -Math.PI * 0.75, -Math.PI * 0.25); g.stroke(); }
      g.beginPath();
      g.arc(256, 372, 30, 0, 7);
      g.fill();
    });
    const [lit, dim] = ['#1fae48', '#a9a9b2'].map((c) => world.mesh(new PlaneGeometry(0.92, 0.92), { map: wifi(c), lift: 0.001 }));
    const cross = world.mesh(new PlaneGeometry(1, 0.075), { color: '#a9a9b2', lift: 0.0016 });
    const face3 = new Group();
    face3.add(knob, lit, dim, cross);
    const lever = new Group();
    lever.add(base, face3);
    world.box.add(lever);
    for (const m of [lit, dim]) m.position.set(0, 0.02, 0.171);
    cross.position.set(0, 0.03, 0.172);
    cross.rotation.z = -Math.PI / 4;

    /* Окно */
    const clip = await Clip.open(`compress-${lang}`);
    const win = new Panel(world, clip, [3.2, 2]);
    const f = (name: string) => clip.mark(name);
    const frame = (time: number) => track(time, [[WINDOW, f('run') - 56], [13.55, f('run') - 1, line], [13.75, f('done') + 1, line], [16, clip.length - 1, line]]);
    const near: [number, Near][] = by<[number, Near][]>(
      [[WINDOW, [110, 380, 2100, -34, 9]], [14.3, [170, 386, 1840, -24, 7]], [15.2, [330, 330, 860, -7, 5]], [16, [330, 335, 820, -4, 5]]],
      [[WINDOW, [470, 330, 1150, -30, 8]], [14.2, [470, 340, 940, -18, 6]], [15.1, [270, 320, 560, -5, 4]], [16, [270, 325, 530, -2, 4]]],
    );

    /** Как далеко уехал лист: 0 — дома, 1 — в чужом шкафу */
    const gone = (t: number) => { const x = seg(t, RIDE, GONE); return t < BACK ? x * x * (3 - 2 * x) : 1 - both(seg(t, BACK, HOME)); };
    const home: V3 = by<V3>([1.35, 1.75, 0], [0, 1.6, 0]);
    const lie = (s: number, t: number) => {
      const lean = both(seg(s, 0, 0.09));
      const flat = both(seg(s, 0.8, 0.93));
      const free = lean * (1 - flat);
      return {
        at: [mix(home[0], 0, both(seg(s, 0, 0.16))) + 0.5 * Math.sin(s * 9) * free, mix(mix(home[1], 1.62, lean), 1.5, flat) + 0.12 * Math.sin(s * 23) * free, -(LONG + 2) * s] as V3,
        turn: [mix(mix(-0.12, -1.18, lean), -Math.PI / 2, flat), mix(by(-0.28, -0.14), 0, lean) + (1 - lean) * 0.06 * Math.sin(t * 0.9), 0.24 * Math.cos(s * 9) * free] as V3,
        wave: [0.055 * free, 3.4, t * 11, 0.5] as [number, number, number, number],
      };
    };

    return {
      load: (t) => (t >= WINDOW ? win.load(frame(t)) : Promise.resolve()),
      pose(t): Look {
        const [ride, turning, open] = [t < SWITCH, t >= SWITCH && t < WINDOW, t >= WINDOW];
        sheet.mesh.visible = racks.mesh.visible = lamps.mesh.visible = hall.visible = ride;
        lever.visible = turning;
        win.group.visible = open;
        if (ride) {
          const s = gone(t);
          const pose = lie(s, t);
          sheet.pose(pose);
          sheet.ink({});
          const deep = -pose.at[2];
          // Лампочки зажигаются волной, а на обратном пути гаснут вслед за листом
          let n = 0;
          spots.forEach((r) => {
            const on = t < BACK ? t >= RIDE - 0.05 + r.n * 0.03 : t < HOME && deep > -r.z - 1.4;
            if (!on) return;
            for (let i = 0; i < ROWS * DOTS; i++) {
              const d = dots[(r.n * 2 + (r.x > 0 ? 1 : 0)) * ROWS * DOTS + i];
              if (Math.sin(t * d.pace + d.shift) < d.thr) continue;
              const [row, k] = [Math.floor(i / DOTS), i % DOTS];
              const side = r.x > 0 ? -1 : 1;
              lamps.put(n++, { at: [r.x + side * 0.604, 0.2 + row * 0.33, r.z + side * (0.42 - k * 0.075) * 1], turn: [0, side * Math.PI / 2, 0], s: k === 0 ? 0.05 : 0.034, w: k === 0 ? 1.7 : 1, ink: [...d.tone, 1] });
            }
          });
          lamps.flush(n);
          const door = both(seg(s, 0.45, 0.8)) * (t < GONE + 0.12 ? 1 : 1 - seg(t, GONE + 0.12, GONE + 0.24)) * (t < BACK ? 1 : 0) + (t >= BACK && s > 0.6 ? 1 : 0);
          slot.visible = halo.visible = door > 0.01;
          slot.scale.set(Math.max(0.01, door), 1, 1);
          halo.scale.set(Math.max(0.01, door), Math.max(0.01, door), 1);
          const fly = both(seg(s, 0, 0.13));
          const k = t < RIDE ? seg(t, 0, RIDE) : 1;
          const rest = seg(t, HOME, SWITCH);
          const still = framed(size, by<V3>([-0.05, 1.68, 0], [0, 2.02, 0]), by([6.2 - 0.5 * k, 3.5 - 0.25 * k], [2.8 - 0.15 * k, 5]), t < BACK ? [mix(-9, -2, k), 4] : [mix(-2, 7, rest), 4], { lens: 0.02, focus: home });
          const [x, y, z] = pose.at;
          const run: Shot = { at: [x * 0.45, 1.5 + (y - 1.5) * 0.4, z - 1.2], eye: [x * 0.25 + 0.25 * Math.sin(s * 5), 2.25 - 0.45 * seg(s, 0.6, 1), z + by(4.1, 5.2) + 0.9 * seg(s, 0.7, 1)], fov: by(46, 52), tilt: 0.05 * Math.sin(s * 9) * (1 - seg(s, 0.8, 1)), lens: 0.012, focus: pose.at };
          return {
            shot: between(still, run, fly),
            light: { key: [x - 1.6, 7.6, z + 5], aim: [x, y - 0.1, z], size: 0.6, power: 0.92, sky: mix(0.045, 0.085, fly), cone: [12, 19] },
            air: { back: DARK, far: mix(14, 30, fly), mirror: mix(0.14, 0.34, fly) }, reach: 4,
          };
        }
        if (turning) {
          const d = t - SWITCH;
          const click = OFF - SWITCH;
          const off = pop(d - click, 2.4, 11);
          const shut = both(seg(d, click - 0.02, click + 0.16));
          const push = d > click ? Math.exp(-(d - click) * 8) * Math.sin((d - click) * 26) : 0;
          (track3.uniforms.uColor.value as Color).set('#30d158').lerp(new Color('#4a4b55'), shut);
          for (const [m, on] of [[lit, 1 - shut], [dim, shut]] as const) { m.visible = on > 0.02; (m.material as RawShaderMaterial).uniforms.uAlpha.value = on; }
          cross.scale.x = Math.max(0.001, out(seg(d, click + 0.1, click + 0.3)));
          cross.visible = shut > 0.5;
          face3.position.set(mix(0.82, -0.82, d < click ? 0 : off), 0, 0.36);
          const come = pop(d, 1.5, 7);
          place(lever, { at: [by(1.3, 0), by(1.6, 1.55) - 2.6 * (1 - come), 0], turn: [-0.12 + push * 0.05, by(-0.42, -0.3) + 0.12 * d - push * 0.16, 0] });
          return {
            shot: framed(size, by<V3>([-0.35, 1.55, 0], [0, 2.1, 0]), by([8.3 - 0.35 * d, 4.4], [4.7 - 0.15 * d, 7]), [mix(-6, 5, d / 2), 6], { fov: 28, lens: 0.02 }),
            light: { key: [-3.6, 6.8, 6], power: mix(0.8, 0.56, shut), sky: mix(0.34, 0.16, shut) }, air: { back: COLD, mirror: 0.2, tint: 0.4 }, reach: 4.2,
          };
        }
        return {
          shot: enter(p, win, t - WINDOW, by(1.35, 1.5), track<number[]>(t, near) as Near),
          light: { power: 0.62, sky: mix(0.2, 0.34, seg(t, WINDOW, 13.6)), key: [-3.4, 6.5, 6] }, air: { back: COLD, mirror: 0.2, far: 40, tint: 0.4 }, reach: 4.2,
        };
      },
    };
  },
  cues() {
    return [
      { at: 0.1, what: 'boom', gain: 0.4 },
      { at: RIDE - 0.4, what: 'hum', long: GONE - RIDE + 0.45 }, { at: RIDE, what: 'data', long: GONE - RIDE }, { at: RIDE, what: 'whoosh', long: 1, gain: 0.5 },
      { at: GONE, what: 'swallow', gain: 1.1 }, { at: BACK, what: 'rewind', long: HOME - BACK - 0.05 }, { at: HOME, what: 'pat', gain: 1.2 }, { at: HOME, what: 'boom', gain: 0.35 },
      { at: SWITCH, what: 'slide', gain: 0.8 }, { at: OFF, what: 'switch', gain: 1.4 },
      { at: WINDOW, what: 'slide', gain: 0.8 }, { at: 13.5, what: 'click' }, { at: 13.75, what: 'message', gain: 0.9, pitch: 2 },
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const left = { align: 'left' as const, x: by(0.06, 0.08) };
    const [big, y] = [by(lang === 'ru' ? 100 : 96, lang === 'ru' ? 104 : 92), by(0.5, 0.14)];
    return [
      { from: 0.35, to: 2.95, text: s.where, size: big, y, step: 0.08, ...left },
      { from: RIDE + 0.75, to: GONE - 0.1, text: s.there, size: by(92, lang === 'ru' ? 72 : 76), y: by(0.17, 0.14), step: 0.06 },
      { from: HOME + 0.1, to: SWITCH, end: 'cut', text: s.here, size: by(128, 118), y, ...left },
      { from: SWITCH + 0.1, to: WINDOW, end: 'cut', text: s.off, size: by(128, 136), y: by(0.5, 0.17), ...left },
      { from: WINDOW + 0.2, to: by(14.4, 14.3), text: s.still, size: by(lang === 'ru' ? 94 : 88, lang === 'ru' ? 130 : 108), y: by(0.5, 0.14), ...left },
    ];
  },
};
