// Скан оживает под лучом света, а потом тот же договор говорит на других языках, и вёрстка остаётся на месте.
import { READS } from '../story/scan';
import { both, clamp, el, into, mix, out, pop, seg, tick } from '../kit';
import { between, glass, group, PAGE, place, space, type Place } from './glass';
import { say } from './say';
import { scene, type Set } from './set';

interface Word { x: number; y: number; w: number; h: number }
/** Страница нужной ширины сразу точками: рисуется в тот же миг, а не когда браузер её раскодирует */
export const shot = async (url: string, w: number): Promise<ImageBitmap> => createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: w, resizeQuality: 'high' });
/** Холст с куском картинки: от доли a до доли b по высоте */
function piece(c: HTMLCanvasElement, img: ImageBitmap, a = 0, b = 1): void {
  const [y, h] = [Math.round(a * img.height), Math.round((b - a) * img.height)];
  [c.width, c.height] = [img.width, h];
  c.getContext('2d')!.drawImage(img, 0, y, img.width, h, 0, 0, img.width, h);
}

/** «Got a paper scan? Listo reads it…» */
export async function scan({ size: [w], by, voice, cues }: Set, from: number, to: number) {
  const beam = voice.at('scan', 'Listo') - 0.05;
  const end = voice.at('scan', 'in') + 0.12;
  cues.push({ at: from, what: 'paper', gain: 1.3 }, { at: beam, what: 'scan', long: end - beam, gain: 1.5 }, { at: end, what: 'bell', gain: 0.5 });
  const { size: [pw, ph], words } = (await (await fetch('/media/takes/paper-en/words.json')).json()) as { size: [number, number]; words: Word[] };
  return scene(from, to, async (root) => {
    const s = space(root, 1700);
    const world = group(s);
    const W = by(900, 880);
    const H = W * (ph / pw);
    const page = el(world, 'div.scan');
    Object.assign(page.style, { width: `${W}px`, height: `${H}px` });
    piece(el<HTMLCanvasElement>(page, 'canvas'), await shot('/media/takes/paper-en/photo.jpg', 1786));
    const clean = el<HTMLCanvasElement>(page, 'canvas');
    piece(clean, await shot(PAGE, 1900));
    const marks = words.map((x) => {
      const m = el(page, 'i.scan-word');
      Object.assign(m.style, { left: `${(x.x / pw) * 100 - 0.3}%`, top: `${(x.y / ph) * 100 - 0.15}%`, width: `${(x.w / pw) * 100 + 0.6}%`, height: `${(x.h / ph) * 100 + 0.3}%` });
      return { m, y: (x.y + x.h / 2) / ph, x: x.x / pw };
    });
    const ray = el(page, 'div.scan-ray');
    const top = space(root);
    const size = by(166, 178);
    const [x, y] = by<[number, number]>([-860, 0], [0, -620]);
    const align = by<'left' | 'center'>('left', 'center');
    const lines = ['Got a', 'paper scan?'];
    const one = say(top, { text: lines, at: voice.match('scan', lines), to: beam - 0.12, size, x, y, align, gone: 'up', leading: 1.06 });
    const reads = ['Listo', 'reads it.'];
    const two = say(top, { text: reads, at: voice.match('scan', reads), to: to - 0.2, size, x, y, align, gone: 'near', leading: 1.06 });
    return (t) => {
      const come = out(seg(t, from, from + 0.7));
      const away = into(seg(t, to - 0.3, to));
      const k = seg(t, from, to);
      const seat: Place = by({ x: 500, y: mix(330, -250, both(seg(t, beam - 0.2, end))), z: 60, rx: 10, ry: mix(-24, -13, k), rz: 3 }, { x: 0, y: mix(700, 420, both(seg(t, beam - 0.2, end))), z: 0, rx: 14, ry: mix(-14, 8, k), rz: 2 });
      place(page, { ...seat, x: (seat.x ?? 0) + (1 - come) * w * 0.8, ry: (seat.ry ?? 0) - (1 - come) * 40, z: (seat.z ?? 0) + away * 900, o: 1 - away });
      const go = mix(-0.04, 1.04, seg(t, beam, end));
      clean.style.clipPath = `inset(0 0 ${((1 - clamp(go)) * 100).toFixed(2)}% 0)`;
      ray.style.top = `${go * 100}%`;
      ray.style.opacity = String(seg(t, beam - 0.1, beam) * (1 - seg(t, end, end + 0.15)));
      for (const { m, y: at, x: wx } of marks) {
        const since = go >= at ? (go - at) * (end - beam) + Math.max(0, t - end) - wx * 0.05 : -1;
        const lit = since < 0 ? 0 : clamp(since / 0.05) * (1 - out(clamp((since - 0.12) / 0.5)));
        m.style.opacity = lit.toFixed(3);
        m.style.transform = `scale(${(1 + (1 - clamp(since / 0.2)) * 0.12).toFixed(3)})`;
      }
      one(t);
      two(t);
    };
  });
}

/** «…in fifty languages.»: названия языков бегут рядами, каждый своими буквами */
export function fifty({ by, voice, cues }: Set, from: number, to: number) {
  const hit = voice.at('scan', 'fifty');
  cues.push({ at: from, what: 'whoosh', long: 0.5, gain: 1 }, { at: hit, what: 'swarm', long: 0.7, gain: 0.8 });
  return scene(from, to, (root) => {
    const s = space(root, 1300);
    const world = group(s);
    const rows = by(8, 13);
    const step = by(150, 156);
    const lanes = Array.from({ length: rows }, (_, r) => {
      const lane = el(world, 'div.lane');
      const names = READS.filter((_, i) => i % rows === r);
      // Ряд повторяется столько раз, чтобы не кончиться за край
      for (let k = 0; k < 5; k++) for (const n of names) el(lane, 'span', n);
      return lane;
    });
    const calm = el(s, 'div.calm.firm');
    Object.assign(calm.style, { width: `${by(1560, 1280)}px`, height: `${by(980, 1200)}px` });
    const count = el(s, 'div.big');
    count.style.fontSize = `${by(430, 460)}px`;
    const name = say(s, { text: ['languages'], at: voice.match('scan', 'languages'), to: to - 0.22, size: by(150, 156), y: by(230, 260), gone: 'near' });
    const first = say(s, { text: ['Reads scans in'], at: [voice.at('scan', 'in') + 0.02, voice.at('scan', 'in') + 0.08, hit], to: to - 0.22, size: by(96, 104), y: by(-270, -300), weight: 600, gone: 'near' });
    return (t) => {
      const go = t - from;
      const away = into(seg(t, to - 0.26, to));
      world.style.transform = `rotateX(${mix(26, 16, out(seg(t, from, to)))}deg) rotateZ(${mix(-7, -4, seg(t, from, to))}deg) scale(${mix(1.25, 1, out(seg(t, from, from + 0.8))) * (1 + away * 0.6)})`;
      world.style.opacity = String(clamp(go / 0.2) * (1 - away));
      lanes.forEach((lane, r) => {
        const side = r % 2 ? 1 : -1;
        const speed = 190 + ((r * 67) % 120);
        lane.style.transform = `translate(-50%, -50%) translate(${side * (go * speed + into(clamp(1 - go / 0.9)) * -900)}px, ${(r - (rows - 1) / 2) * step}px)`;
      });
      place(calm, { o: clamp(go / 0.25) * (1 - away) });
      count.textContent = String(Math.round(50 * out(seg(tick(t), hit - 0.12, hit + 0.42))));
      place(count, { y: by(-20, -10), s: mix(0.5, 1, out(seg(t, hit - 0.12, hit + 0.4))) * (1 + 0.04 * seg(t, hit, to)) * (1 + away * 0.4), o: clamp((t - hit + 0.12) / 0.1) * (1 - away), blur: away * 14 });
      name(t);
      first(t);
    };
  });
}

/** Договор, который программа перевела сама. Порядок — как их пролистывает колесо */
const TONGUES: [name: string, file: string][] = [
  ['English', PAGE], ['Français', '/media/takes/tongues-en/fr.png'], ['Español', '/media/takes/tongues-en/es.png'], ['Deutsch', '/media/takes/tongues-en/de.png'],
  ['Italiano', '/media/takes/tongues-en/it.png'], ['Українська', '/media/takes/tongues-en/uk.png'], ['Русский', '/media/takes/tongue-en/page.png'],
];
/** Остальные языки, на которые программа переводит: всего с первыми семью их четырнадцать */
const REST = ['Português', 'Polski', 'Nederlands', 'Română', 'Türkçe', 'Tiếng Việt', 'Bahasa Indonesia'];
const STRIPS = 30;

/** «And translates it, into fourteen… with the layout still in place.» */
export async function tongues({ by, voice, cues }: Set, from: number, to: number) {
  const still = voice.at('tongue', 'layout');
  const starts = [voice.at('tongue', 'translates') + 0.05, voice.at('tongue', 'fourteen') - 0.1];
  // Дальше язык меняется на каждую долю, пока хватает времени
  while (starts.length < TONGUES.length - 1) starts.push(starts.at(-1)! + Math.max(0.5, (to - 0.75 - starts[1]) / (TONGUES.length - 2)));
  starts.forEach((at, i) => cues.push({ at, what: 'flaps', long: 0.45, gain: 1.1, pan: 0.25 }, { at: at + 0.02, what: 'tap', gain: 0.6, pitch: i }));
  const wheel = [...TONGUES.map((x) => x[0]), ...REST];
  return scene(from, to, async (root) => {
    const art = await Promise.all(TONGUES.map((x) => shot(x[1], 1700)));
    const s = space(root, 2000);
    const world = group(s);
    const W = by(1010, 900);
    const H = W * 1.4142;
    const paper = el(world, 'div.flips');
    Object.assign(paper.style, { width: `${W}px`, height: `${H}px` });
    const rows = Array.from({ length: STRIPS }, (_, i) => {
      const row = el(paper, 'div.flip');
      Object.assign(row.style, { top: `${(i * 100) / STRIPS}%`, height: `${100 / STRIPS + 0.03}%` });
      return { row, front: el<HTMLCanvasElement>(row, 'canvas'), back: el<HTMLCanvasElement>(row, 'canvas.back') };
    });
    let shown = -1;
    /* Направляющие: по ним видно, что строки остались там, где были */
    const guides = el(world, 'div.guides');
    Object.assign(guides.style, { width: `${W}px`, height: `${H}px` });
    const rules = [['v', 10.4], ['v', 89.4], ['h', 7.4], ['h', 18.4], ['h', 26.2], ['h', 38], ['h', 47.4]].map(([side, at]) => { const g = el(guides, `i.${side}`); g.style[side === 'v' ? 'left' : 'top'] = `${at}%`; return g; });
    /* Колесо языков */
    const drum = glass(s, by([700, 560], [620, 330]), 'drum', 60);
    const names = wheel.map((n) => el(drum, 'b', n));
    const top = space(root);
    const [x, y] = by<[number, number]>([470, -345], [0, -650]);
    // У каждого числа рядом своё дело: читает на 50 языках, переводит на 14
    const head = ['And translates', 'into 14 languages.'];
    const at = [voice.start('tongue'), voice.at('tongue', 'translates'), voice.at('tongue', 'into'), voice.at('tongue', 'fourteen'), voice.at('tongue', 'fourteen') + 0.3];
    const one = say(top, { text: head, at, to: still - 0.5, size: by(104, 126), x, y, gone: 'up', leading: 1.05 });
    const kept = by(['Same layout.', 'Every line.'], ['Same layout.', 'Every line.']);
    const two = say(top, { text: kept, at: [still - 0.12, still + 0.04, voice.at('tongue', 'place') - 0.22, voice.at('tongue', 'place')], to: to - 0.2, size: by(140, 142), x, y, gone: 'near', leading: 1.05 });
    return (t) => {
      let n = 0;
      while (n < starts.length && t >= starts[n]) n++;
      if (n !== shown) {
        shown = n;
        const [a, b] = [art[Math.max(0, n - 1)], art[n]];
        rows.forEach(({ front, back }, i) => { piece(front, a, i / STRIPS, (i + 1) / STRIPS); piece(back, b, i / STRIPS, (i + 1) / STRIPS); });
      }
      const since = n ? t - starts[n - 1] : 9;
      rows.forEach(({ row }, i) => {
        const k = n ? both(clamp((since - i * 0.011) / 0.3)) : 0;
        row.style.transform = `rotateX(${(-180 * k).toFixed(2)}deg)`;
      });
      const come = out(seg(t, from, from + 0.7));
      const away = into(seg(t, to - 0.3, to));
      const k = seg(t, from, to);
      const seat: Place = by({ x: -440, y: mix(250, 190, k), z: 0, rx: 12, ry: mix(20, 12, k), rz: -2.5 }, { x: 0, y: mix(660, 600, k), z: 0, rx: 16, ry: mix(12, -8, k), rz: -1.5 });
      const now = between({ ...seat, x: (seat.x ?? 0) - by(1500, 1200), ry: 60 }, { ...seat, z: away * 700 }, come);
      place(paper, { ...now, o: 1 - away });
      place(guides, { ...now, z: (now.z ?? 0) + 14, o: 1 - away });
      const draw = out(seg(t, still - 0.3, still + 0.45));
      guides.style.setProperty('--k', String(draw));
      rules.forEach((g, i) => { g.style.opacity = String(seg(t, still - 0.3 + i * 0.04, still - 0.1 + i * 0.04)); });
      // Колесо доезжает до языка вместе со страницей и чуть проскакивает
      const turn = n ? n - 1 + pop(since, 2.1, 9) : 0;
      place(drum, { x: by(470, 0), y: by(150, -300), z: 0, ry: by(-14, 0), rx: 4, o: out(seg(t, from + 0.1, from + 0.5)) * (1 - away), s: mix(0.9, 1, out(seg(t, from + 0.1, from + 0.6))) });
      names.forEach((b, i) => {
        // Колесо замкнуто: перед первым словом стоит последнее
        const d = ((((i - turn) % wheel.length) + wheel.length * 1.5) % wheel.length) - wheel.length / 2;
        const a = d * 27;
        const on = Math.abs(a) < 88;
        b.style.visibility = on ? '' : 'hidden';
        if (!on) return;
        const r = by(300, 200);
        b.style.transform = `translate(-50%, -50%) translateY(${(Math.sin((a * Math.PI) / 180) * r).toFixed(2)}px) scale(${mix(0.55, 1, Math.cos((a * Math.PI) / 180)).toFixed(3)}, ${(Math.cos((a * Math.PI) / 180) * mix(0.7, 1, Math.cos((a * Math.PI) / 180))).toFixed(3)})`;
        const near = clamp(1 - Math.abs(d));
        b.style.opacity = String(mix(0.32 * Math.cos((a * Math.PI) / 180), 1, near));
        b.style.color = near > 0.5 ? '#0b63f0' : '#0c1526';
      });
      one(t);
      two(t);
    };
  });
}
