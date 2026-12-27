// Сомнение: «В чём подвох?» Ответ мелким шрифтом, как подвохи и пишут. Потом открытый код и выключенный Wi-Fi.
import source from '@/core/shapes.ts?raw';
import { both, el, into, line, mix, out, pop, seg, svg, track } from '../kit';
import { aim, flight } from './demo';
import { App, glass, group, place, pointer, space } from './glass';
import { say } from './say';
import { scene, type Set } from './set';

/** «So what's the catch?*» Камера ныряет к сноске, а в ней: «There isn't one.» */
export function doubt({ size: [w, h], by, voice, cues }: Set, from: number, to: number) {
  const star = voice.end('catch') + 0.06;
  const dive = voice.start('none') - 0.32;
  cues.push({ at: star, what: 'bell', gain: 0.7, pitch: 2 }, { at: dive, what: 'suck', long: 0.42, gain: 0.8 });
  return scene(from, to, (root) => {
    const s = space(root);
    const world = group(s);
    const okay = say(s, { text: ['Okay.'], at: voice.match('catch', 'Okay.'), to: voice.at('catch', 'So') - 0.34, size: by(230, 230), gone: 'up' });
    const size = by(262, 226);
    const lines = by(['So what’s', 'the catch?'], ['So what’s', 'the', 'catch?']);
    const text = say(world, { text: lines, at: voice.match('catch', lines), to: 99, size, leading: 1.04, gone: 'cut' });
    const last = text.words.at(-1)!;
    const mark = el(last, 'span.star', '*');
    // Сноска там, где ей и место: внизу и мелко. Приблизить её надо во столько раз, чтобы она стала главной
    const note = el(world, 'div.fine-print');
    const words = ['There', 'isn’t', 'one.'].map((x) => el(note, 'span', x));
    const tiny = el(note, 'sup', '*');
    note.prepend(tiny);
    const zoom = by(8.9, 4.5);
    const px = by(24, 26);
    Object.assign(note.style, { fontSize: `${px}px`, left: '50%', top: '50%' });
    const [nx, ny] = [by(-w * 0.33, 0), h * by(0.41, 0.4)];
    const at = voice.match('none', 'There isn’t one.');
    return (t) => {
      okay(t);
      text(t);
      const k = pop(t - star, 2.2, 8);
      mark.style.transform = `scale(${t < star ? 0 : k})`;
      const go = both(seg(t, dive, dive + 0.46));
      const z = Math.exp(Math.log(zoom) * go);
      // Приближаемся к сноске так, чтобы она сама приехала в середину
      const near = (z - 1) / (zoom - 1);
      const drift = 1 + 0.05 * seg(t, dive + 0.46, to);
      world.style.transform = `scale(${z * drift}) translate(${-nx * near}px, ${-ny * near}px)`;
      note.style.transform = `translate(-50%, -50%) translate(${nx}px, ${ny}px)`;
      note.style.opacity = String(seg(t, star, star + 0.2));
      tiny.style.opacity = String(1 - 0.35 * go);
      words.forEach((x, i) => { x.style.color = t >= at[i] - 0.03 ? '#0b1526' : '#8a97b0'; });
      const away = into(seg(t, to - 0.22, to));
      s.style.opacity = String(1 - away);
      s.style.filter = away > 0.01 ? `blur(${(away * 20).toFixed(1)}px)` : '';
    };
  });
}

const paint = (row: string): string => row
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/('[^']*'|`[^`]*`)|\b(export|const|return|for|if|else|let|new|type|import|from|function|of|while)\b|\b(\d+(?:\.\d+)?)\b/g, (all, text, word, num) => (text ? `<q>${text}</q>` : word ? `<b>${word}</b>` : num ? `<u>${num}</u>` : all));

/** «It's free. It's open source.» */
export function free({ by, voice, cues }: Set, from: number, to: number) {
  const open = voice.at('free', 'It’s', 1);
  cues.push({ at: from, what: 'thump', gain: 0.8 }, { at: open - 0.1, what: 'whoosh', long: 0.45, gain: 0.8 });
  // Настоящий код программы. Пояснения в нём по-русски, их в кадр не берём
  const rows = source.split('\n').filter((x) => x.trim() && !/[а-яё]/i.test(x) && x.length < 118).slice(0, 64);
  return scene(from, to, (root) => {
    const s = space(root, 1500);
    const world = group(s);
    const panel = glass(world, by([1720, 2300], [1500, 2600]), 'code', 40);
    const list = el(panel, 'div.code-list');
    rows.forEach((r, i) => { const d = el(list, 'div'); d.innerHTML = `<s>${i + 1}</s>${paint(r)}`; });
    const fog = el(s, 'div.calm');
    Object.assign(fog.style, { width: `${by(1900, 1250)}px`, height: `${by(700, 900)}px` });
    const size = by(300, 250);
    const one = say(s, { text: ['It’s free.'], at: voice.match('free', 'It’s free.'), to: open - 0.3, size, gone: 'up' });
    const two = say(s, { text: by(['It’s open source.'], ['It’s open', 'source.']), at: voice.match('free', 'It’s open source.').map((x, i) => (i ? x : open)), to: to - 0.2, size: by(212, 216), gone: 'near', leading: 1.06 });
    const pill = glass(s, by([440, 104], [440, 112]), 'license', 60);
    el(pill, 'span', 'MIT License');
    return (t) => {
      one(t);
      const k = seg(t, open - 0.3, to);
      const come = out(seg(t, open - 0.2, open + 0.6));
      const away = into(seg(t, to - 0.25, to));
      place(panel, { x: by(60, 40), y: mix(700, 60, come) - k * 420, z: -240 + k * 60, rx: 34, ry: -10 + k * 5, rz: 11 - k * 3, o: come * (1 - away) });
      place(fog, { o: 0.94 * come * (1 - away) });
      two(t);
      const p = pop(t - voice.at('free', 'source') - 0.12, 2, 8);
      place(pill, { y: by(210, 330), s: p, o: t > voice.at('free', 'source') + 0.12 ? 1 - away : 0 });
    };
  });
}

/** «Turn off the Wi-Fi… and it just keeps working.» */
export async function wifi({ size: [, h], by, voice, cues }: Set, from: number, to: number) {
  const flip = voice.at('wifi', 'Wi-Fi') + 0.16;
  const keep = voice.at('wifi', 'and') - 0.1;
  const work = voice.at('wifi', 'keeps') + 0.05;
  cues.push({ at: flip, what: 'switch', gain: 1.7 }, { at: flip + 0.05, what: 'lamp', gain: 0.6 }, { at: keep, what: 'whoosh', long: 0.5, gain: 0.7 }, { at: work, what: 'click', gain: 1.2 }, { at: work + 0.2, what: 'bell', gain: 0.8 });
  return scene(from, to, async (root) => {
    const s = space(root, 1800);
    const world = group(s);
    const lines = by(['Turn off the Wi-Fi.'], ['Turn off', 'the Wi-Fi.']);
    const [sw, sh] = by<[number, number]>([620, 316], [640, 326]);
    const text = say(world, { text: lines, at: voice.match('wifi', lines), to: keep - 0.02, size: by(176, 206), y: by(-250, -420), gone: 'near', ink: 'var(--say)' });
    const box = el(world, 'div.switch');
    Object.assign(box.style, { width: `${sw}px`, height: `${sh}px` });
    const day = el(box, 'i.on');
    const knob = el(box, 'div.knob');
    const icon = svg(knob, '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="4.6" stroke-linecap="round"><path d="M6 18.500a26 26 0 0 1 36 0"/><path d="M12.500 25.500a16.800 16.800 0 0 1 23 0"/><path d="M18.800 32.300a7.800 7.800 0 0 1 10.400 0"/><circle cx="24" cy="38.500" r="1.400" fill="currentColor"/></svg>');
    const arcs = [...icon.children] as SVGElement[];
    const hand = pointer(world, 74);
    const stand = group(s);
    const app = await App.open(stand, 'offline-en', by(1330, 1330));
    const done = app.clip.mark('done');
    // Сначала видно окно целиком и кнопку, потом камера подходит к тому, что вышло
    const cam = flight([
      [keep, { p: [640, 420], y: by(210, 240), z: by(0.98, 0.8), rx: 9, ry: -14 }],
      [work + 0.05, { p: [700, 420], y: by(190, 220), z: by(1.06, 0.86), rx: 9, ry: -7 }, line],
      [work + 0.9, { p: [350, 300], x: by(-50, 0), y: by(290, 230), z: by(1.66, 1.5), rx: 8, ry: 6 }, both],
      [to, { p: [356, 300], x: by(-50, 0), y: by(296, 236), z: by(1.74, 1.58), rx: 7, ry: 10 }, line],
    ]);
    const last = by(['It just keeps working.'], ['It just keeps', 'working.']);
    const two = say(s, { text: last, at: voice.match('wifi', last), to: to - 0.2, size: by(158, 178), y: by(-392, -640), ink: '#f3f7ff', hot: 'linear-gradient(100deg, #4aa3ff, #a9d6ff)', gone: 'near' });
    return async (t) => {
      const off = both(seg(t, flip - 0.06, flip + 0.2));
      root.style.setProperty('--say', t < flip ? '#0c1526' : '#eef4ff');
      text(t);
      const come = out(seg(t, from, from + 0.6));
      const leave = into(seg(t, keep - 0.08, keep + 0.3));
      const press = 1 - 0.035 * (seg(t, flip - 0.1, flip) - seg(t, flip + 0.02, flip + 0.2));
      place(box, { y: by(110, 120) + leave * h * 0.7, s: mix(0.8, 1, come) * press, rx: 14, ry: mix(-16, 8, seg(t, from, keep)), o: come * (1 - seg(leave, 0.8, 1)) });
      day.style.opacity = String(1 - off);
      const travel = sw - sh;
      knob.style.transform = `translateX(${(travel * (1 - off)).toFixed(2)}px) scale(${1 + 0.05 * Math.sin(off * Math.PI)}, 1)`;
      knob.style.color = off < 0.5 ? '#0b6cf5' : '#8894ad';
      // Дуги гаснут одна за другой, от дальней к ближней
      arcs.forEach((a, i) => { a.style.opacity = String(1 - 0.78 * seg(t, flip + i * 0.09, flip + 0.12 + i * 0.09)); });
      const reach = both(seg(t, from + 0.1, flip - 0.12));
      const hx = mix(by(620, 420), travel / 2 + 40, reach) - off * travel;
      hand.style.transform = `translate(-50%, -50%) translate(${hx}px, ${mix(by(430, 700), by(190, 200), reach) + leave * h * 0.7}px) scale(${press - 0.06 * (1 - Math.abs(seg(t, flip - 0.1, flip + 0.14) * 2 - 1))})`;
      hand.style.opacity = String(come * (1 - seg(t, flip + 0.35, flip + 0.55)));
      const up = out(seg(t, keep - 0.02, keep + 0.75));
      const away = into(seg(t, to - 0.26, to));
      stand.style.visibility = t > keep - 0.05 ? '' : 'hidden';
      stand.style.opacity = String(1 - away);
      stand.style.transform = `translateY(${((1 - up) * h * 0.95 + away * 160).toFixed(1)}px)`;
      const c = cam(t);
      aim(app, [c[0], c[1], c[2], c[3], c[4], c[5] + (1 - up) * 30, c[6], c[7]]);
      if (t > keep - 0.05) await app.show(track(t, [[keep, 6], [work - 0.02, done - 3, line], [work + 0.04, done + 2, line], [to, done + 74, line]]) as number, c[4], 1 - seg(t, work + 0.15, work + 0.45));
      two(t);
    };
  });
}
