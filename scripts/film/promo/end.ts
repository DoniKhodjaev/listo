// Награда, имя и обещание: дела сделаны, солнце садится и становится знаком, лист возвращается на своё место и там остаётся.
import { ADDRESS } from '../pc';
import { both, clamp, el, into, line, logo, mix, out, pop, seg, svg, track } from '../kit';
import { glass, group, PAGE, place, sheet, space } from './glass';
import { shot } from './read';
import { say } from './say';
import { scene, spot, type Set } from './set';
import { GONE } from './ask';

/** Галочка в синем круге: линия дорисовывается, круг пружинит */
function tick(to: HTMLElement, px: number): (since: number) => { s: number; o: number } {
  const b = el(to, 'div.tick');
  Object.assign(b.style, { width: `${px}px`, height: `${px}px` });
  const path = svg(b, '<svg viewBox="0 0 32 32"><path d="M9 16.800l4.700 4.700L23.300 11.500" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/></svg>').firstElementChild as SVGElement;
  return Object.assign((since: number) => {
    path.setAttribute('stroke-dasharray', `${out(seg(since, 0.1, 0.36)).toFixed(3)} 2`);
    return { s: since < 0 ? 0 : pop(since, 2, 7), o: since < 0 ? 0 : 1 };
  }, { box: b });
}

/** Точка строки, которую нашёл поиск, в пунктах страницы */
const FOUND: [x: number, y: number, w: number, h: number][] = [[266, 162, 47, 13], [89, 261, 46, 13], [209, 440, 46, 13], [63, 539, 50, 13]];
const QUERY = 'supplier';

/** «So the contract's signed. The scan's searchable.» */
export async function sums({ size: [, h], by, voice, cues }: Set, from: number, to: number) {
  const signed = voice.at('done', 'signed');
  const second = voice.at('done', 'The', 1) - 0.1;
  const found = voice.at('done', 'searchable') + 0.1;
  const typing = [second + 0.16, found - 0.06];
  cues.push({ at: from + 0.05, what: 'paper', gain: 1.1 }, { at: signed, what: 'bell', gain: 1 }, { at: second, what: 'whoosh', long: 0.45, gain: 0.7 }, { at: found, what: 'bell', gain: 1, pitch: 4 });
  for (let i = 0; i < QUERY.length; i += 2) cues.push({ at: mix(typing[0], typing[1], i / QUERY.length), what: 'type', pitch: i % 5, gain: 0.7 });
  return scene(from, to, async (root) => {
    const s = space(root, 1900);
    const world = group(s);
    const [cw, ch] = by<[number, number]>([660, 610], [760, 540]);
    const card = (img: ImageBitmap, x: number, y: number, w: number) => {
      const c = el(world, 'div.deed');
      Object.assign(c.style, { width: `${cw}px`, height: `${ch}px` });
      const v = el<HTMLCanvasElement>(c, 'canvas');
      [v.width, v.height] = [cw * 2, ch * 2];
      const g = v.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, x, y, w, (w * ch) / cw, 0, 0, cw * 2, ch * 2);
      return c;
    };
    // Подписанный договор снят в самой программе, а страница та самая, что вышла из скана
    const take = await (await fetch('/media/takes/sign-en/take.json')).json() as { frames: [number, number, number, number][] };
    const last = `/media/takes/sign-en/${String(take.frames.at(-1)![0]).padStart(4, '0')}.jpg`;
    const deed = card(await shot(last, 3200), ...by<[number, number, number]>([505, 650, 900], [470, 770, 960]));
    const crop = by<[number, number, number]>([30, 128, 450], [30, 132, 480]);
    const read = card(await shot(PAGE, 2381), ...(crop.map((v) => (v * 2381) / 595.276) as [number, number, number]));
    // Слова ниже обреза на карточке не видны, и отмечать их негде
    const marks = FOUND.filter(([, y, , h_]) => y + h_ < crop[1] + (crop[2] * ch) / cw - 6).map(([x, y, w_, h_]) => {
      const m = el(read, 'i.found');
      const k = cw / crop[2];
      Object.assign(m.style, { left: `${(x - crop[0] - 2.5) * k}px`, top: `${(y - crop[1] - 2) * k}px`, width: `${(w_ + 5) * k}px`, height: `${(h_ + 4) * k}px` });
      return m;
    });
    const seek = glass(world, by([470, 96], [500, 104]), 'seek', 60);
    svg(seek, '<svg viewBox="0 0 32 32"><circle cx="14" cy="14" r="8.500" fill="none" stroke="currentColor" stroke-width="3"/><path d="M20.500 20.500 27 27" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>');
    const typed = el(seek, 'b');
    const ticks = [tick(world, by(118, 128)), tick(world, by(118, 128))] as (ReturnType<typeof tick> & { box: HTMLElement })[];
    const [ax, ay, bx, by_] = by<[number, number, number, number]>([-480, -84, 480, -84], [0, -560, 0, 330]);
    const [ly, size] = by<[number, number]>([ch / 2 + 90, 108], [ch / 2 + 96, 118]);
    const one = say(world, { text: ['Contract signed.'], at: voice.match('done', 'contract’s signed.'), to: 99, size, x: ax, y: ay + ly, gone: 'cut' });
    const two = say(world, { text: ['Scan searchable.'], at: voice.match('done', 'scan’s searchable.'), to: 99, size, x: bx, y: by_ + ly, gone: 'cut' });
    const cam = (t: number) => track(t, [
      [from, [ax, ay + 60, by(1.16, 1.06)]], [second - 0.12, [ax, ay + 60, by(1.22, 1.12)], line], [second + 0.5, by([0, 0, 1], [0, 0, 1]), both], [to, by([0, 0, 1.04], [0, 0, 1.03]), line],
    ]) as number[];
    return (t) => {
      const come = out(seg(t, from, from + 0.6));
      const next = out(seg(t, second - 0.05, second + 0.6));
      const away = into(seg(t, to - 0.36, to));
      const [cx, cy, z] = cam(t);
      world.style.transform = `translateY(${(away * h * 0.95).toFixed(1)}px) scale(${z.toFixed(4)}) translate(${(-cx).toFixed(2)}px, ${(-cy).toFixed(2)}px)`;
      const sway = Math.sin(t * 1.1) * 2;
      place(deed, { x: ax, y: ay + (1 - come) * by(620, 700), rx: 7 + (1 - come) * 30, ry: by(9, 5) + sway, o: clamp(come * 3) });
      place(read, { x: bx + (1 - next) * by(1100, 0), y: by_ + (1 - next) * by(0, 900), rx: 7, ry: by(-9, -5) - (1 - next) * 30 + sway, o: t > second - 0.05 ? 1 : 0 });
      const n = Math.round(seg(t, typing[0], typing[1]) * QUERY.length);
      typed.textContent = QUERY.slice(0, n);
      place(seek, { x: bx + by(-60, 0), y: by_ - ch / 2 - by(4, 4) + (1 - next) * 120, z: 70, ry: by(-6, -3) + sway, s: next, o: t > second ? clamp(next * 2) : 0 });
      marks.forEach((m, i) => {
        const k = t - found + 0.05 - i * 0.05;
        m.style.opacity = String(clamp(k / 0.06));
        m.style.transform = `scale(${1 + (1 - out(clamp(k / 0.3))) * 0.4})`;
      });
      place(ticks[0].box, { x: ax + cw / 2 - by(26, 34), y: ay - ch / 2 + by(20, 26), z: 90, ...ticks[0](t - signed + 0.03) });
      place(ticks[1].box, { x: bx + cw / 2 - by(26, 34), y: by_ - ch / 2 + by(20, 26), z: 90, ...ticks[1](t - found + 0.03) });
      one(t);
      two(t);
    };
  });
}

/** Где стоит солнце, когда вечер кончается: отсюда его подхватывает знак */
const SUN = { wide: { y: 250, d: 520 }, tall: { y: 330, d: 640 } };
const WARM = 'linear-gradient(100deg, #e8431f 0%, #ff7a3c 55%, #ffb45e 100%)';

/** «And your evening… is still yours.» */
export function evening({ size: [, h], tall, by, voice }: Set, from: number, to: number) {
  return scene(from, to, (root) => {
    const s = space(root);
    const { y, d } = tall ? SUN.tall : SUN.wide;
    const glow = el(s, 'div.sun-glow');
    Object.assign(glow.style, { width: `${d * 3.2}px`, height: `${d * 3.2}px` });
    const sun = el(s, 'div.sun');
    Object.assign(sun.style, { width: `${d}px`, height: `${d}px` });
    const sea = el(root, 'div.sea');
    const shore = by(330, 440);
    sea.style.top = `${h / 2 + shore}px`;
    const glints = Array.from({ length: by(6, 10) }, () => el(sea, 'i.glint'));
    const lines = by(['And your evening', 'is still yours.'], ['And your', 'evening is', 'still yours.']);
    const text = say(s, { text: lines, at: voice.match('evening', lines), to: to - 0.1, size: by(196, 200), y: by(-190, -430), ink: '#33132b', hot: WARM, gone: 'up', leading: 1.08 });
    return (t) => {
      const come = out(seg(t, from, from + 0.7));
      const k = seg(t, from, to);
      const sy = mix(-60 - (1 - come) * h * 0.55, y, both(k) * 0.6 + k * 0.4);
      place(sun, { y: sy });
      place(glow, { y: sy, o: 0.9 * come });
      sea.style.transform = `translateY(${((1 - come) * (h / 2 - shore)).toFixed(1)}px)`;
      glints.forEach((g, i) => {
        const w = d * (0.94 - i * by(0.105, 0.07)) * (0.86 + 0.14 * Math.sin(t * 2.3 + i * 1.9));
        Object.assign(g.style, { width: `${w.toFixed(1)}px`, top: `${22 + i * by(33, 44)}px`, marginLeft: `${(-w / 2 + Math.sin(t * 1.7 + i * 2.4) * 12).toFixed(1)}px`, height: `${by(11, 14) - i * 0.6}px`, opacity: String((0.8 - i * by(0.11, 0.065)) * come) });
      });
      text(t);
    };
  });
}

/** «Listo. It's Spanish for ready.»: солнце съезжает в середину и становится кругом на знаке */
export function brand({ size: [, h], tall, by, voice, cues }: Set, from: number, to: number) {
  const name = voice.at('brand', 'Listo');
  const set = name - 0.4;
  cues.push({ at: from, what: 'whoosh', long: set - from, gain: 0.8 }, { at: set, what: 'drop', gain: 1.2 }, { at: set, what: 'glass', gain: 0.6 });
  return scene(from, to, (root) => {
    const s = space(root, 1900);
    const world = group(s);
    const sea = el(root, 'div.sea');
    const shore = by(330, 440);
    sea.style.top = `${h / 2 + shore}px`;
    const px = by(330, 400);
    const tile = el(world, 'div.tile3');
    Object.assign(tile.style, { width: `${px}px`, height: `${px}px` });
    logo(tile, px).style.position = 'absolute';
    const sun = el(world, 'div.sun');
    const { y, d } = tall ? SUN.tall : SUN.wide;
    Object.assign(sun.style, { width: `${d}px`, height: `${d}px` });
    const white = el(sun, 'i');
    // Круг на знаке занимает 20,4 из 32 частей плитки, отверстие — 9,4
    const ring = (px * 20.4) / 32;
    const size = by(330, 330);
    const [tx, ty, wx, wy] = by<[number, number, number, number]>([-385, -70, -170, -76], [0, -330, 0, 60]);
    const word = say(world, { text: ['Listo'], at: [name], to: 99, size, x: wx, y: wy, align: by<'left' | 'center'>('left', 'center'), weight: 660, gone: 'cut' });
    const ready = say(world, { text: by(['It’s Spanish for ready.'], ['It’s Spanish', 'for ready.']), at: voice.match('brand', 'It’s Spanish for ready.'), to: 99, size: by(112, 142), x: 0, y: by(215, 400), weight: 600, gone: 'cut' });
    return (t) => {
      const k = both(seg(t, from, set));
      const ebb = into(seg(t, from, from + 0.45));
      sea.style.transform = `translateY(${(ebb * (h / 2 - shore + 20)).toFixed(1)}px)`;
      sea.style.visibility = ebb < 1 ? '' : 'hidden';
      const move = both(seg(t, name - 0.24, name + 0.2));
      const [x, my] = [mix(0, tx, move), mix(by(-20, -60), ty, move)];
      const land = pop(t - set + 0.04, 1.8, 7);
      const away = into(seg(t, to - 0.28, to));
      place(tile, { x, y: my, s: t < set - 0.06 ? 0 : mix(0.62, 1, land), ry: (1 - clamp(land)) * -26 + Math.sin(t * 1.3) * 4 });
      place(sun, { y: mix(y, by(-20, -60), k), s: mix(1, ring / d, k), o: t < set + 0.02 ? 1 : 0 });
      white.style.opacity = String(k);
      word(t);
      ready(t);
      world.style.transform = `scale(${(1 + 0.03 * seg(t, name, to) + away * 0.5).toFixed(4)})`;
      world.style.opacity = String(1 - away);
      world.style.filter = away > 0.01 ? `blur(${(away * 24).toFixed(1)}px)` : '';
    };
  });
}

/** «And your next PDF? It stays right where it belongs. With you.» и последний кадр */
export function promise({ size: [w, h], by, voice, cues }: Set, from: number, to: number) {
  const card = voice.at('next', 'PDF');
  const stay = voice.start('stay');
  const you = voice.at('stay', 'With');
  // Адрес появляется с последним ударом музыки, а он на первом такте после слов: такт — две секунды
  const hit = Math.ceil((voice.end('stay') + 0.6) / 2) * 2;
  const end = hit - 0.64;
  cues.push({ at: card - 0.5, what: 'whoosh', long: 0.5, gain: 1.1, pan: 0.4 }, { at: card, what: 'drop', gain: 0.7 }, { at: stay - 0.1, what: 'slide', long: 0.4, gain: 0.6 }, { at: end, what: 'whoosh', long: 0.6, gain: 0.7 }, { at: hit, what: 'glass', gain: 0.8 });
  return scene(from, to, (root) => {
    const s = space(root, 1900);
    const lines = by(['And your', 'next {pdf}?'], ['And your', 'next {pdf}?']);
    const at = voice.match('next', 'And your next PDF?');
    const size = by(212, 214);
    const ask = say(s, { text: lines, at, to: stay - 0.16, size, slot: by(1.02, 1.0), leading: 1.1, gone: 'melt' });
    const where = say(s, { text: by(['It stays right', 'where it belongs.'], ['It stays right', 'where it', 'belongs.']), at: voice.match('stay', 'It stays right where it belongs.'), to: you - 0.14, size: by(150, 172), y: by(262, 350), gone: 'melt', leading: 1.08 });
    const with_ = say(s, { text: ['With you.'], at: [you, voice.at('stay', 'you')], to: end, size: by(250, 250), y: by(270, 330), gone: 'melt' });
    const turn = group(s);
    const W = by(400, 560);
    const pdf = sheet(turn, W);
    const px = by(190, 260);
    const tile = el(turn, 'div.tile3');
    Object.assign(tile.style, { width: `${px}px`, height: `${px}px` });
    logo(tile, px).style.position = 'absolute';
    const [tx, ty, wx] = by<[number, number, number]>([-222, -165, -98], [0, -430, 0]);
    const word = say(s, { text: ['Listo'], at: [end + 0.5], to: 999, size: by(200, 250), x: wx, y: by(-168, -170), align: by<'left' | 'center'>('left', 'center'), weight: 660 });
    const address = say(s, { text: [ADDRESS], at: [hit + 0.02], to: 999, size: Math.min(by(150, 138), by(1500, 940) / (ADDRESS.length * 0.53)), y: by(62, 110), weight: 640, ink: '#0b63f0' });
    const free = say(s, { text: by(['Free for Windows, macOS, Linux and your browser'], ['Free for Windows, macOS,', 'Linux and your browser']), at: Array.from({ length: 8 }, (_, i) => hit + 0.4 + i * 0.05), to: 999, size: by(56, 64), y: by(200, 270), weight: 520, ink: '#4d5b78' });
    return (t) => {
      ask(t);
      where(t);
      with_(t);
      word(t);
      address(t);
      free(t);
      const { x, y } = spot(ask, 0);
      // Лист летит обратно той же дугой, которой улетел в начале
      const back = 1 - out(seg(t, card - 0.52, card + 0.06));
      const lift = both(seg(t, stay - 0.2, stay + 0.5));
      const flip = both(seg(t, end, end + 0.6));
      const small = by(196, 210) / W;
      const top = by(-235, -330);
      const land = t > card ? Math.exp(-(t - card) * 7) * Math.sin((t - card) * 17) * 0.05 : 0;
      const go = both(seg(t, end + 0.34, end + 0.86));
      const [cx, cy] = [mix(mix(x + back * w * 0.62 * GONE.x, 0, lift), tx, go), mix(mix(y + 10 + back * h * 0.8 * GONE.y - Math.sin(back * Math.PI) * 60, top, lift), ty, go)];
      const angle = 180 * flip;
      const wide = mix(small, 1, lift);
      place(pdf, { x: cx, y: cy, z: back * 520, rx: 8 + back * 34 - lift * 4, ry: mix(-18, Math.sin(t * 1.3) * 7, lift) - back * 60 + angle, rz: mix(-6, 0, lift) + back * 26, s: wide * (1 + land) * mix(1, px / W, flip), o: t > card - 0.53 && angle < 90 ? 1 : 0 });
      place(tile, { x: cx, y: cy, ry: angle - 180, s: (angle >= 90 ? 1 : 0) * mix((W * 0.7) / px, 1, flip) });
      const calm = seg(t, end + 0.6, to);
      s.style.transform = `scale(${(1 + 0.025 * calm).toFixed(4)})`;
    };
  });
}
