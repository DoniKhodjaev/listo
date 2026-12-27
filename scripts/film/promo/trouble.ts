// Беда: нужна была одна подпись, а вместо неё окна чужого сайта. И договор остался на чужом сервере.
import { SIGNATURES } from '../../shots/signature';
import { strokeOutline } from '@/core/shapes';
import { both, clamp, el, into, mix, out, seg, svg, tick, track } from '../kit';
import { glass, group, place, space } from './glass';
import { say } from './say';
import { scene, type Set } from './set';
import { GONE } from './ask';
import { wall } from './wall';

const lock = '<svg viewBox="0 0 32 32"><rect x="6" y="14" width="20" height="14" rx="4" fill="currentColor"/><path d="M10.500 14v-3.500a5.500 5.500 0 0 1 11 0V14" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>';
const cloud = '<svg viewBox="0 0 32 32"><path d="M9.500 24.500a6 6 0 0 1-.7-11.960 8 8 0 0 1 15.500 1.900 5.100 5.100 0 0 1-.8 10.060z" fill="currentColor"/><path d="M16 22v-7m-3.200 2.800L16 14.600l3.200 3.200" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const person = '<svg viewBox="0 0 32 32"><circle cx="16" cy="11" r="5.600" fill="currentColor"/><path d="M5 27.500a11 9.500 0 0 1 22 0z" fill="currentColor"/></svg>';

/** Окно живёт по своим часам: t идёт плавно, step шагает вместе с кадрами и годится для цифр */
type Fill = (box: HTMLElement) => ((t: number, step: number) => void) | void;
/** Ни одного настоящего сайта: только то, что на них обычно пишут */
const upload: Fill = (box) => {
  head(box, cloud, 'Uploading Contract.pdf');
  const row = el(box, 'div.w-row');
  const track_ = el(row, 'div.w-bar');
  const fill = el(track_, 'i');
  const pct = el(row, 'b', '0%');
  el(box, 'p', 'Please keep this tab open…');
  // Быстро доходит почти до конца и там застревает
  const got = (t: number) => 0.98 * out(clamp(t / 0.75));
  return (t, step) => {
    fill.style.width = `${got(t) * 100}%`;
    pct.textContent = `${Math.round(got(step) * 100)}%`;
  };
};
const signup: Fill = (box) => {
  head(box, person, 'Sign up to continue');
  el(box, 'div.w-field', 'Email');
  el(box, 'div.w-field', 'Password');
  el(box, 'div.w-button', 'Create account');
};
const paywall: Fill = (box) => {
  head(box, lock, 'Your file is ready');
  el(box, 'p', 'Upgrade to Premium to download it.');
  el(box, 'div.w-button.gold', 'See plans');
};
const small = (title: string, text: string, button: string): Fill => (box) => {
  el(box, 'h3', title);
  el(box, 'p', text);
  el(box, 'div.w-button.plain', button);
};
function head(box: HTMLElement, icon: string, title: string): void {
  const h = el(box, 'div.w-head');
  svg(el(h, 'span'), icon);
  el(h, 'h3', title);
}

/** Росчерк, написанный на долю k: толщина линии такая же, как у подписи в программе */
export function written(k: number): string {
  const strokes = SIGNATURES.anna as [number, number, number][][];
  let left = Math.round(strokes.reduce((n, s) => n + s.length, 0) * k);
  return strokes.map((s) => { const part = s.slice(0, Math.max(0, left)); left -= s.length; return part.length > 3 ? strokeOutline(part, 3.6, false) : ''; }).join(' ');
}

/** «You needed one ✍»: слово написано от руки */
export function need({ size: [w, h], by, voice, cues }: Set, from: number, to: number) {
  const lines = by(['You needed', 'one {sign}.'], ['You needed', 'one', '{sign}.']);
  const at = voice.match('need', 'You needed one signature.');
  const pen = at[3] - 0.04;
  cues.push({ at: pen, what: 'pen', long: 0.62, gain: 1.5 });
  return scene(from, to, (root) => {
    const s = space(root);
    const world = group(s);
    const size = by(212, 186);
    const text = say(world, { text: lines, at, to: to - 0.2, size, slot: by(3.1, 3.8), gone: 'near', leading: 1.1 });
    const ink = svg(text.slots[0], '<svg class="sign" viewBox="0 0 330 130"><path/></svg>');
    const rule = el(text.slots[0], 'i.rule');
    return (t) => {
      text(t);
      const enter = out(seg(t, from, from + 0.5));
      world.style.transform = `translate3d(${(1 - enter) * w * 0.85 * GONE.x}px, ${(1 - enter) * h * 0.95 * GONE.y}px, 0) scale(${1 + 0.03 * seg(t, from, to)})`;
      rule.style.transform = `scaleX(${both(seg(t, at[2], at[2] + 0.45))})`;
      ink.firstElementChild!.setAttribute('d', written(both(seg(t, pen, pen + 0.62))));
    };
  });
}

/** Окна прилетают на каждое слово и на каждый удар, пока не закроют всё */
export function pile({ by, voice, cues }: Set, from: number, to: number) {
  const hit = [voice.at('got', 'upload'), voice.at('got', 'sign-up'), voice.at('got', 'paywall')].map((t) => t - 0.06);
  const rest = to - hit[2];
  // После третьего окна остальные сыплются всё чаще
  const tail = [0.42, 0.6, 0.72, 0.81, 0.88].map((k) => hit[2] + rest * k);
  const what: [Fill, [number, number], x: number, y: number, r: number][] = by(
    [
      [upload, [900, 330], -40, -10, -2.5], [signup, [760, 520], 150, 10, 2.5], [paywall, [860, 440], -110, 0, -2],
      [small('Verify your email', 'We sent a 6-digit code.', 'Resend'), [620, 330], 420, -190, 4], [small('Daily limit reached', 'Come back in 23 hours.', 'OK'), [640, 330], -430, 210, -5],
      [small('We value your privacy', 'We and our 843 partners…', 'Accept all'), [700, 330], 330, 230, 3], [small('Please wait', 'Your turn in 29 seconds.', 'Skip'), [600, 330], -380, -230, 4], [small('Stay in touch!', 'Subscribe to our newsletter.', 'Yes, please'), [680, 340], 20, 20, -3],
    ],
    [
      [upload, [860, 330], 0, -120, -2.5], [signup, [760, 520], 20, 20, 2.5], [paywall, [840, 440], -10, 60, -2],
      [small('Verify your email', 'We sent a 6-digit code.', 'Resend'), [620, 330], 130, -520, 4], [small('Daily limit reached', 'Come back in 23 hours.', 'OK'), [640, 330], -120, 520, -5],
      [small('We value your privacy', 'We and our 843 partners…', 'Accept all'), [700, 330], 90, 250, 3], [small('Please wait', 'Your turn in 29 seconds.', 'Skip'), [600, 330], -110, -260, 4], [small('Stay in touch!', 'Subscribe to our newsletter.', 'Yes, please'), [680, 340], 0, 20, -3],
    ],
  );
  const times = [...hit, ...tail];
  times.forEach((t, i) => cues.push({ at: t, what: 'nag', pitch: i, gain: i < 3 ? 1.35 : 1, pan: ((i * 0.37) % 1) - 0.5 }, { at: t, what: 'hit', gain: i < 3 ? 0.75 : 0.5 }));
  return scene(from, to, (root) => {
    const s = space(root, 1700);
    const got = say(s, { text: ['You got'], at: voice.match('got', 'You got'), to: hit[0] + 0.05, size: by(230, 210), gone: 'cut' });
    const world = group(s);
    const wins = what.map(([fill, size, x, y, r]) => { const box = glass(world, size, 'win', 38); return { box, live: fill(box), x, y, r }; });
    return (t) => {
      got(t);
      wins.forEach(({ box, live, x, y, r }, i) => {
        const since = t - times[i];
        // Сколько окон уже навалилось сверху: столько раз это отодвинули вглубь
        const over = times.slice(i + 1).reduce((n, b) => n + out(seg(t, b, b + 0.34)), 0);
        const k = out(clamp(since / 0.3));
        const shake = Math.exp(-Math.max(0, since) * 11) * Math.sin(since * 46) * (since > 0 ? 1 : 0);
        place(box, {
          x: x * (1 + over * 0.05), y: y - over * 16 + shake * 9, z: (1 - k) * 1250 - over * 150, rx: over * 1.4 + (1 - k) * -16, rz: r + shake * 1.1,
          o: since < 0 ? 0 : clamp(since / 0.07), blur: (1 - k) * 16 + Math.max(0, over - 0.5) * 1.9,
        });
        live?.(since, tick(t) - times[i]);
      });
      world.style.transform = `scale(${1 + 0.07 * into(seg(t, hit[0], to))})`;
    };
  });
}

/** Стена чужого сервера: от нашего листа камера отъезжает, пока он не станет одним из тысяч */
export function server({ size, by, voice, cues }: Set, from: number, to: number) {
  const words = by(['on somebody', 'else’s server.'], ['on', 'somebody', 'else’s', 'server.']);
  const at = voice.match('there', words);
  cues.push({ at: from, what: 'thump', gain: 1 }, { at: from, what: 'hum', long: to - from, gain: 1.4 });
  return scene(from, to, async (root) => {
    el(root, 'div.black');
    const draw = await wall(root, size);
    const s = space(root);
    const text = say(s, { text: words, at, to: to - 0.32, size: by(196, 200), ink: '#f2f7ff', hot: 'linear-gradient(100deg, #4aa3ff, #a9d6ff)', gone: 'near', leading: 1.08, y: by(150, 230) });
    const veil = el(s, 'div.veil');
    s.insertBefore(veil, text.box);
    const pull = at[0] - 0.25;
    return (t) => {
      // Сначала почти вплотную, потом всё быстрее прочь
      const far = track(t, [[from, 1.12], [pull, 1.5], [to - 0.5, by(23, 30)], [to, by(24.2, 31)]]) as number;
      const turn = track(t, [[from, [0.1, -0.03]], [pull, [0.04, -0.02]], [to, [-0.2, 0.06]]]) as [number, number];
      const go = both(seg(t, pull, to - 0.4));
      const back = into(seg(t, to - 0.3, to));
      // Наш лист остаётся над надписью: один светлый среди тысяч тёмных
      draw(t, { at: [0, 0.08 - go * by(5.4, 6.2) * (1 - back)], far: mix(far, 1.1, back), turn: [turn[0] * (1 - back), turn[1] * (1 - back)], lit: out(seg(t, from, from + 0.5)), own: 1 });
      veil.style.opacity = String(seg(t, at[0] - 0.2, at[0] + 0.5) * (1 - seg(t, to - 0.35, to - 0.1)));
      text(t);
    };
  });
}
