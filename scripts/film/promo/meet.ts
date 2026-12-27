// Решение: лист оборачивается знаком, знак рассыпается на 95 инструментов, инструменты ложатся на экран своего компьютера.
import { pictogramArt } from '@/ui/pictograms';
import { TOOLS } from '@/tools/registry';
import { both, clamp, dice, el, into, line, logo, mix, out, pop, seg, svg, tick, track } from '../kit';
import { App, between, group, place, sheet, space, type Place } from './glass';
import { say } from './say';
import { scene, spot, type Set } from './set';
import { TONE } from '../story/tools';

/** «This is ▢ Listo.» */
export function meet({ by, voice, cues }: Set, from: number, to: number) {
  const lines = by(['This is {logo} Listo.'], ['This is', '{logo} Listo.']);
  const at = voice.match('meet', by('This is logo Listo.', 'This is logo Listo.'));
  cues.push({ at: from, what: 'drop', gain: 1.25 }, { at: from + 0.02, what: 'glass', gain: 0.7 });
  return scene(from, to, (root) => {
    const flash = el(root, 'div.flash');
    const s = space(root, 1900);
    const world = group(s);
    const size = by(214, 236);
    const text = say(world, { text: lines, at, to: to - 0.26, size, slot: by(1.14, 1.12), gone: 'near', leading: 1.14 });
    const turn = group(world);
    const paper = sheet(turn, 954, { chip: false, fold: false, ratio: 1.292 });
    const tile = el(turn, 'div.tile3');
    const px = size * 1.02;
    Object.assign(tile.style, { width: `${px}px`, height: `${px}px` });
    const mark = logo(tile, px);
    mark.style.position = 'absolute';
    return (t) => {
      flash.style.opacity = String(1 - out(seg(t, from, from + 0.75)));
      text(t);
      const { x, y } = spot(text, 0);
      const k = both(seg(t, from, from + 0.62));
      const back = pop(t - from - 0.34, 1.7, 6.5);
      const away = into(seg(t, to - 0.3, to));
      const angle = mix(0, 180, k);
      // Лист показывает лицо до половины оборота, дальше на его месте знак
      place(paper, { x: x * k, y: y * k, ry: angle, s: mix(1, px / 954, k), o: angle < 90 ? 1 : 0 });
      place(tile, { x: mix(x * k, 0, away), y: mix(y * k, 0, away), z: away * 500, ry: angle - 180 + Math.sin((t - from) * 1.7) * 4 * k, rx: Math.sin((t - from) * 1.3) * 3, s: (angle >= 90 ? mix(954 / px, 1, k) : 0) * mix(0.86, 1, Math.min(1.12, back)) });
      world.style.transform = `scale(${1 + 0.04 * seg(t, from, to)})`;
    };
  });
}

/** Число в середине, вокруг все инструменты сразу, потом они влетают в экран ноутбука */
export function tools({ size: [w, h], by, voice, cues }: Set, from: number, to: number) {
  const own = voice.at('tools', 'running');
  cues.push({ at: from, what: 'whoosh', long: 0.4, gain: 1.1 }, { at: from + 0.05, what: 'swarm', long: 0.9, gain: 1 }, { at: own - 0.05, what: 'suck', long: 0.5, gain: 0.7 }, { at: own + 0.46, what: 'thump', gain: 0.7 });
  const roll = dice(95);
  const spots: Place[] = TOOLS.map((_, i) => {
    // Подсолнух: ровно и без рядов. Середина пуста, там число
    const r = Math.sqrt(0.2 + (0.8 * (i + 0.5)) / TOOLS.length);
    const a = i * 2.39996;
    return { x: Math.cos(a) * r * w * by(0.72, 0.86), y: Math.sin(a) * r * h * by(0.72, 0.6), z: mix(-520, 420, roll()), rz: mix(-14, 14, roll()), ry: mix(-24, 24, roll()), rx: mix(-14, 14, roll()) };
  });
  return scene(from, to, async (root) => {
    const s = space(root, 1500);
    const world = group(s);
    const tiles = TOOLS.map((x) => {
      const d = el(world, 'div.tool');
      d.style.setProperty('--c', TONE[x.group]);
      svg(d, `<svg viewBox="0 0 32 32">${pictogramArt(x.id)}</svg>`);
      return d;
    });
    // За числом и подписью светлее: иначе плитки спорят с буквами
    const calm = el(s, 'div.calm');
    Object.assign(calm.style, { width: `${by(1640, 1300)}px`, height: `${by(860, 1150)}px` });
    const count = el(s, 'div.big');
    count.style.fontSize = `${by(520, 520)}px`;
    const name = say(s, { text: by(['tools for PDFs and images'], ['tools for PDFs', 'and images']), at: voice.match('tools', 'tools for PDFs and images'), to: own - 0.1, size: by(96, 116), y: by(262, 330), weight: 620 });
    const laptop = group(s);
    const lid = el(laptop, 'div.lid');
    const app = await App.open(laptop, 'tools-en', by(1240, 940), 'bare');
    const [aw, ah] = [by(1240, 940), by(1240, 940) * 0.625];
    Object.assign(lid.style, { width: `${aw + 44}px`, height: `${ah + 44}px` });
    const deck = el(laptop, 'div.deck');
    deck.style.width = `${aw * 1.2}px`;
    const label = say(s, { text: by(['Right on your own computer.'], ['Right on your', 'own computer.']), at: voice.match('tools', 'right on your own computer'), to: to - 0.2, size: by(112, 142), y: by(-430, -640), weight: 620 });
    const [go, end] = [app.clip.mark('go'), app.clip.mark('end')];
    return async (t) => {
      const spread = t - from;
      const n = Math.round(95 * out(seg(tick(t), from + 0.02, from + 0.85)));
      const leave = into(seg(t, own - 0.28, own + 0.02));
      count.textContent = String(n);
      place(count, { y: by(-20, -60), s: mix(0.5, 1, out(seg(t, from, from + 0.45))) * (1 + 0.05 * seg(t, from, own)) * (1 - leave * 0.4), o: clamp(spread / 0.12) * (1 - leave), blur: leave * 18 });
      place(calm, { y: by(70, 60), o: clamp(spread / 0.3) * (1 - leave) });
      name(t);
      // Все вместе медленно поворачиваются: видно глубину
      const swing = track(t, [[from, 16, line], [to, -14, line]]) as number;
      world.style.transform = `rotateY(${swing}deg) rotateX(${swing * -0.35}deg)`;
      const land = own + 0.12;
      tiles.forEach((d, i) => {
        const p = spots[i];
        const k = out(seg(t, from + (i % 9) * 0.012, from + 0.85 + (i % 9) * 0.012));
        const go_ = own - 0.3 + (i % 19) * 0.012;
        const fall = into(seg(t, go_, land + (i % 7) * 0.03));
        const fly = between({ x: 0, y: 0, z: 200, s: 0.2, rz: 0, rx: 0, ry: 0 }, { ...p, s: 1 }, k);
        const home = between(fly, { x: ((i % 12) - 5.5) * aw * 0.075, y: (Math.floor(i / 12) - 3.5) * ah * 0.11 + by(60, 120), z: -120, s: 0.34, rx: 0, ry: 0, rz: 0 }, fall);
        const z = home.z ?? 0;
        place(d, { ...home, y: (home.y ?? 0) + Math.sin(t * 1.6 + i) * 9 * (1 - fall), o: clamp(spread / 0.1) * (1 - seg(fall, 0.82, 1)), blur: (Math.max(0, z - 200) * 0.028 + Math.max(0, -z - 240) * 0.014) * (1 - fall) });
      });
      const up = out(seg(t, own - 0.22, own + 0.5));
      const on = t > own - 0.25;
      const near = seg(t, own, to);
      const lap: Place = { y: mix(h * 0.8, by(110, 150), up), z: mix(-500, 60 + near * 130, up), rx: mix(38, 7 - near * 3, up), ry: mix(0, -5 + near * 6, up), o: on ? 1 : 0 };
      laptop.style.visibility = on ? '' : 'hidden';
      laptop.style.transform = `translate3d(0, ${lap.y}px, ${lap.z}px) rotateX(${lap.rx}deg) rotateY(${lap.ry}deg)`;
      place(lid, {});
      place(app.box, {});
      place(deck, { y: ah / 2 + 34, z: 2 });
      if (on) await app.show(track(t, [[own + 0.35, go], [to + 0.5, mix(go, end, 0.82)]]) as number, 1.12, 0);
      label(t);
    };
  });
}

/** «No uploads. No account.»: полоса загрузки сдувается, поле входа захлопывается */
export function none({ by, voice, cues }: Set, from: number, to: number) {
  const cut = voice.at('no', 'No', 1) - 0.08;
  const [uploads, account] = [voice.at('no', 'uploads'), voice.at('no', 'account')];
  cues.push({ at: uploads - 0.02, what: 'rewind', long: 0.3, gain: 1 }, { at: uploads + 0.1, what: 'hit', gain: 0.8 }, { at: account + 0.06, what: 'hit', gain: 0.9 }, { at: account - 0.04, what: 'flap', gain: 1 });
  return scene(from, to, (root) => {
    const s = space(root, 1600);
    const size = by(250, 186);
    const one = say(s, { text: ['No uploads.'], at: [voice.at('no', 'No'), uploads + 0.08], to: cut, size, gone: 'cut' });
    const two = say(s, { text: ['No account.'], at: [voice.at('no', 'No', 1), account + 0.08], to: to - 0.24, size, gone: 'near' });
    const bar = el(s, 'div.meter');
    const fill = el(bar, 'i');
    const field = el(s, 'div.entry', 'Email');
    /** Где стоит второе слово: на его месте сначала вещь */
    const middle = (word: HTMLElement) => word.offsetLeft + word.offsetWidth / 2 - (word.offsetParent as HTMLElement).offsetWidth / 2;
    return (t) => {
      one(t);
      two(t);
      Object.assign(bar.style, { width: `${size * by(3.5, 3.3)}px`, height: `${size * 0.32}px` });
      Object.assign(field.style, { width: `${size * by(3.6, 3.4)}px`, height: `${size * 0.72}px`, fontSize: `${size * 0.3}px` });
      const drain = into(seg(t, uploads - 0.16, uploads + 0.12));
      fill.style.width = `${(1 - drain) * 98}%`;
      const [a, b] = [one.words[1], two.words[1]];
      const show = clamp((t - from) / 0.12);
      place(bar, { x: middle(a), y: size * 0.05, o: t < cut ? show * (1 - seg(t, uploads + 0.06, uploads + 0.14)) : 0, s: 1 - 0.1 * drain });
      const shut = into(seg(t, account - 0.14, account + 0.1));
      place(field, { x: middle(b), y: size * 0.05, rx: shut * -92, o: t >= cut ? clamp((t - cut) / 0.08) * (shut < 1 ? 1 : 0) : 0 });
    };
  });
}
