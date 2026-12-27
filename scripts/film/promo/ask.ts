// Зацепка: «Where did your last ▢ go?» Вместо слова PDF стоит сам лист, и он улетает из предложения.
import { clamp, el, into, mix, out, pop, seg } from '../kit';
import { place, sheet, space } from './glass';
import { say } from './say';
import { scene, spot, type Set } from './set';

/** Куда улетел лист: в эту же сторону за ним уходит камера */
export const GONE = { x: 1, y: -0.72 };

export function ask({ size: [w, h], by, voice, cues }: Set) {
  const quick = voice.start('quick');
  const go = voice.at('ask', 'go');
  const to = go + 0.95;
  const lines = by(['Where did your', 'last {pdf} go?'], ['Where did', 'your last', '{pdf} go?']);
  const at = voice.match('ask', lines.join(' ').replace('{pdf}', 'PDF'));
  const card = at[lines.join(' ').split(' ').findIndex((x) => x.startsWith('{'))];
  const fly = go + 0.3;
  cues.push({ at: card - 0.02, what: 'pop', gain: 0.8 }, { at: fly - 0.14, what: 'whoosh', long: 0.62, gain: 1.5, pan: 0.5 });

  return scene(0, to, (root) => {
    const s = space(root);
    const world = el(s, 'div.group');
    const first = say(world, { text: by(['Quick question.'], ['Quick', 'question.']), at: voice.match('quick', 'Quick question.'), to: at[0] - 0.16, size: by(178, 216), gone: 'melt', leading: 1.06 });
    const text = say(world, { text: lines, at, to: 99, size: by(212, 204), slot: by(1.02, 1.0), leading: 1.1 });
    const hole = el(world, 'div.hole');
    const pdf = sheet(world, by(196, 200));
    return (t) => {
      first(t);
      text(t);
      // Камера чуть подъезжает, пока говорят, а потом бросается за листом
      const near = 1 + 0.035 * seg(t, quick, fly);
      const rush = into(seg(t, fly + 0.12, to));
      world.style.transform = `translate3d(${-rush * w * 1.15 * GONE.x}px, ${-rush * h * 1.25 * GONE.y}px, 0) scale(${near})`;
      const { x, y } = spot(text, 0);
      const on = t >= card - 0.05;
      const k = pop(t - card + 0.05, 1.9, 7.5);
      const away = seg(t, fly, fly + 0.62);
      const rise = into(away);
      // Перед прыжком лист приседает
      const dip = Math.sin(clamp(seg(t, fly - 0.2, fly + 0.04)) * Math.PI);
      const sway = Math.sin((t - card) * 2.4) * 1.6;
      place(pdf, {
        x: x + rise * w * by(0.62, 0.9) * GONE.x - dip * 16, y: y + 10 + rise * h * by(0.8, 0.62) * GONE.y + dip * 20 - Math.sin(rise * Math.PI) * 60, z: rise * 520,
        rx: 8 + rise * 34, ry: -18 + (1 - k) * 90 + rise * -60, rz: -6 + sway + rise * 26 - dip * 5, s: on ? mix(0.3, 1, k) * (1 - dip * 0.06) : 0, o: on ? clamp((t - card + 0.05) / 0.08) : 0,
      });
      const empty = out(seg(t, fly + 0.02, fly + 0.3));
      place(hole, { x, y: y + 10, o: empty, s: mix(0.8, 1, empty), rz: -3 });
      Object.assign(hole.style, { width: `${by(172, 176)}px`, height: `${by(222, 226)}px` });
    };
  });
}
