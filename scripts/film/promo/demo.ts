// Показ: настоящая программа, снятая по кадрам. Камера подлетает к тому месту, где всё происходит.
import { both, clamp, el, into, line, out, seg, track, type Key } from '../kit';
import { App, group, haze, space } from './glass';
import { say } from './say';
import { scene, type Set } from './set';

/** Куда смотрит камера: точка окна, где она на экране, во сколько раз ближе и как повёрнуто окно */
export interface Aim { p: [x: number, y: number]; x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number }
/** Повернуть и придвинуть окно так, чтобы точка p встала в (x, y) экрана. Поворот — вокруг этой точки */
export function aim(app: App, [px, py, x, y, z, rx, ry, rz]: number[]): void {
  const [sx, sy] = app.spot(px, py);
  app.box.style.transform = `translate(-50%, -50%) translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotateX(${rx.toFixed(3)}deg) rotateY(${ry.toFixed(3)}deg) rotateZ(${rz.toFixed(3)}deg) scale(${z.toFixed(4)}) translate(${(-sx).toFixed(2)}px, ${(-sy).toFixed(2)}px)`;
}
type Shot = [at: number, look: Aim, ease?: (t: number) => number];
/** Полёт камеры по точкам */
export const flight = (shots: Shot[]) => {
  const keys = shots.map(([at, { p, x = 0, y = 0, z = 1, rx = 0, ry = 0, rz = 0 }, ease]) => [at, [p[0], p[1], x, y, z, rx, ry, rz], ...(ease ? [ease] : [])]) as Key<number[]>[];
  return (t: number) => track(t, keys) as number[];
};
/** Светлая дымка под надписью: буквы читаются поверх документа */
const mist = (root: HTMLElement, side: 'bottom' | 'top' | 'right') => el(root, `div.mist.${side}`);

/** «Sign it. Stamp it.» */
export async function sign({ by, voice, cues }: Set, from: number, to: number) {
  const [first, second] = [voice.at('sign', 'Sign'), voice.at('sign', 'Stamp')];
  // Росчерк ложится на строку вместе со словом, печать бьёт точно в слово
  const [put, hit] = [first + 0.22, second + 0.1];
  cues.push({ at: from, what: 'whoosh', long: 0.5, gain: 0.8 }, { at: put - 0.55, what: 'slide', long: 0.5, gain: 0.7 }, { at: put, what: 'pen', long: 0.4, gain: 1.1 }, { at: put, what: 'tap', gain: 0.8 }, { at: hit, what: 'stamp', gain: 1.35 });
  return scene(from, to, async (root) => {
    const s = space(root, 2200);
    const world = group(s);
    const app = await App.open(world, 'sign-en', by(1500, 1500));
    const [picked, signed, stamp, stamped] = ['picked', 'signed', 'stamp', 'stamped'].map((m) => app.clip.mark(m));
    const cam = flight([
      [from, { p: [560, 330], x: by(140, 60), y: by(40, 60), z: by(0.98, 0.84), rx: 24, ry: -26, rz: 5 }],
      [put, { p: [330, 425], x: by(-300, -130), y: by(-120, -160), z: by(2.25, 1.75), rx: 9, ry: -11, rz: 1.5 }, out],
      [hit - 0.42, { p: [345, 432], x: by(-290, -120), y: by(-130, -170), z: by(2.4, 1.86), rx: 8, ry: -8, rz: 1 }, line],
      [hit, { p: [360, 492], x: by(-60, 0), y: by(-130, -160), z: by(2.05, 1.66), rx: 7, ry: 6, rz: -1 }, both],
      [to, { p: [360, 492], x: by(-40, 0), y: by(-136, -166), z: by(2.22, 1.78), rx: 6, ry: 10, rz: -1.4 }, line],
    ]);
    mist(root, 'bottom');
    const top = space(root);
    const size = by(280, 236);
    const y = by(300, 520);
    const one = say(top, { text: ['Sign it.'], at: voice.match('sign', 'Sign it.'), to: hit - 0.02, size, y, gone: 'cut' });
    const two = say(top, { text: ['Stamp it.'], at: [hit - 0.03, second + 0.36], to: to - 0.12, size, y, gone: 'near' });
    return async (t) => {
      const f = track(t, [[from, picked - 12], [put - 0.62, picked + 6, line], [put, signed, both], [hit - 0.5, signed + 10, line], [hit - 0.42, stamp, line], [hit, stamped, into], [to, stamped + 34, line]]) as number;
      const c = cam(t);
      // Удар печати встряхивает камеру
      const since = t - hit;
      const shake = since > 0 ? Math.exp(-since * 9) * Math.sin(since * 60) * 15 : 0;
      const away = into(seg(t, to - 0.26, to));
      aim(app, [c[0], c[1], c[2] + shake, c[3] + shake * 0.7, c[4] * (1 + (since > 0 ? Math.exp(-since * 14) * 0.035 : 0)), c[5] + away * 8, c[6], c[7]]);
      world.style.transform = `translateX(${(-away * by(1500, 900)).toFixed(1)}px)`;
      await app.show(f, c[4], clamp((t - from) / 0.2) * (1 - seg(t, hit + 0.1, hit + 0.35)));
      one(t);
      two(t);
    };
  });
}

/** «Fix a typo, right on the page.» */
export async function fix({ by, voice, cues }: Set, from: number, to: number) {
  const word = voice.at('fix', 'typo');
  const type = word + 0.12;
  for (let i = 0; i < 4; i++) cues.push({ at: type + 0.1 + i * 0.105, what: 'type', pitch: i, gain: 1.5 });
  cues.push({ at: from, what: 'whoosh', long: 0.42, gain: 0.8 }, { at: word - 0.16, what: 'click', gain: 1 });
  return scene(from, to, async (root) => {
    const s = space(root, 2000);
    const world = group(s);
    const app = await App.open(world, 'edit-en', by(1500, 1500));
    const [open, typed] = [app.clip.mark('open'), app.clip.mark('typed')];
    const cam = flight([
      [from, { p: [660, 420], x: by(900, 400), y: 60, z: by(1.1, 0.9), rx: 14, ry: 34, rz: -4 }],
      [word, { p: [470, 252], x: by(-60, -30), y: by(-190, -230), z: by(2.5, 1.95), rx: 16, ry: 13, rz: -2 }, out],
      [to, { p: [488, 252], x: by(40, 20), y: by(-200, -240), z: by(2.95, 2.3), rx: 12, ry: -8, rz: 1.2 }, line],
    ]);
    haze(root, { bottom: by(560, 900), blur: 16 });
    mist(root, 'bottom');
    const top = space(root);
    const size = by(206, 196);
    const lines = by(['Fix a typo,', 'right on the page.'], ['Fix a typo,', 'right on', 'the page.']);
    const text = say(top, { text: lines, at: voice.match('fix', lines), to: to - 0.2, size: by(size * 0.86, size), y: by(300, 470), gone: 'near', leading: 1.06 });
    return async (t) => {
      const f = track(t, [[from, open - 26], [word - 0.12, open - 2, line], [type + 0.05, open + 3, line], [type + 0.55, typed, line], [to, typed + 24, line]]) as number;
      const c = cam(t);
      aim(app, c);
      const away = into(seg(t, to - 0.24, to));
      world.style.transform = `translateY(${(-away * by(900, 1200)).toFixed(1)}px)`;
      await app.show(f, c[4], 1 - seg(t, type, type + 0.2));
      text(t);
    };
  });
}

/** «Drag in pages from another file.»: стол, на который смотрят сверху */
export async function drag({ by, voice, cues }: Set, from: number, to: number) {
  const word = voice.at('drag', 'pages');
  const land = voice.at('drag', 'another');
  cues.push({ at: from, what: 'whoosh', long: 0.45, gain: 0.8 }, { at: word - 0.24, what: 'paper', gain: 1.2 }, { at: land, what: 'drop', gain: 0.8 }, { at: land, what: 'tap', gain: 0.9 });
  return scene(from, to, async (root) => {
    const s = space(root, 1900);
    const world = group(s);
    const app = await App.open(world, 'pages-en', by(1500, 1500));
    const dropped = app.clip.mark('dropped');
    const cam = flight([
      [from, { p: [300, 520], x: by(-200, 0), y: by(700, 900), z: by(1.5, 1.3), rx: 52, ry: 0, rz: -16 }],
      [word, { p: [160, 520], x: by(-520, -210), y: by(170, 0), z: by(1.95, 1.72), rx: 34, ry: 8, rz: -9 }, out],
      [land, { p: [210, 300], x: by(-500, -150), y: by(-60, -160), z: by(1.95, 1.72), rx: 26, ry: 10, rz: -6 }, both],
      [to, { p: [216, 296], x: by(-510, -140), y: by(-60, -170), z: by(2.1, 1.84), rx: 20, ry: 13, rz: -4 }, line],
    ]);
    const veil = mist(root, by<'right' | 'bottom'>('right', 'bottom'));
    const top = space(root);
    const lines = ['Drag in pages', 'from another', 'file.'];
    const text = say(top, { text: lines, at: voice.match('drag', lines), to: to - 0.2, size: by(147, 156), x: by(20, -460), y: by(0, 500), align: 'left', gone: 'near', leading: 1.08 });
    return async (t) => {
      const f = track(t, [[from, 34], [word - 0.3, 52, line], [land, dropped, both], [to, dropped + 40, line]]) as number;
      const c = cam(t);
      aim(app, c);
      const away = into(seg(t, to - 0.24, to));
      world.style.transform = `scale(${1 + away * 0.5})`;
      world.style.filter = away > 0.01 ? `blur(${(away * 14).toFixed(1)}px)` : '';
      world.style.opacity = String(1 - away);
      veil.style.opacity = String(1 - away);
      await app.show(f, c[4], 1 - seg(t, land + 0.1, land + 0.4));
      text(t);
    };
  });
}
