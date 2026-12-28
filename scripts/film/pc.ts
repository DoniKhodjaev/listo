// Ролик для компьютера: 44 секунды, 16:9. Каждая надпись делает то, о чём говорит.
import { strokeOutline } from '@/core/shapes';
import { SIGNATURES } from '../shots/signature';
import { arrow, both, clamp, Clip, dice, el, into, line, logo, mix, out, pop, pose, Screen, seg, svg, track, Words, type Camera, type Cue, type Film, type Scene } from './kit';
import { pc as tune } from './sound';
import { count, READS } from './tongues';

type Lang = 'ru' | 'en';
const W = 1920;
const H = 1080;
const SIZE: [number, number] = [W, H];
export const ADDRESS = 'openlisto.com';

/** Что пишут на чужих сайтах. Ни одного настоящего названия */
export const NAGS = {
  ru: [
    ['Файл больше 15 МБ', 'Для бесплатного тарифа это много', 'Выбрать тариф'],
    ['Войдите, чтобы скачать', 'Файл готов и ждёт вас', 'Создать аккаунт'],
    ['Задачи на сегодня закончились', 'Использовано 2 из 2', 'Снять ограничение'],
    ['Подпись есть только в Premium', 'Первые 7 дней бесплатно', 'Указать карту'],
    ['Подождите 28 секунд', '', '%38'],
    ['Мы используем cookie', 'И делимся ими с 214 партнёрами', 'Принять все'],
    ['Файл уходит на сервер', '', '%64'],
    ['Готово, но с водяным знаком', 'Убрать его можно по подписке', 'Оформить'],
    ['Распознавание недоступно', 'Перейдите на тариф Business', 'Сравнить тарифы'],
    ['Подпишитесь на рассылку', 'И получите скидку 10 %', 'Подписаться'],
  ],
  en: [
    ['File is over 15 MB', 'Too large for the free plan', 'See plans'],
    ['Sign in to download', 'Your file is ready', 'Create account'],
    ['No tasks left today', 'You have used 2 of 2', 'Remove the limit'],
    ['Signing is a Premium feature', 'First 7 days free', 'Add a card'],
    ['Wait 28 seconds', '', '%38'],
    ['We use cookies', 'And share them with 214 partners', 'Accept all'],
    ['Uploading to our server', '', '%64'],
    ['Done, with a watermark', 'Subscribe to remove it', 'Subscribe'],
    ['Text recognition is off', 'Upgrade to Business', 'Compare plans'],
    ['Join our newsletter', 'And get 10% off', 'Subscribe'],
  ],
} as const;

const TEXT = {
  ru: {
    one: ['Один PDF.'], five: ['Пять сайтов.'], app: 'Одна программа для PDF',
    marker: ['Читайте', 'с маркером'], sign: ['Подпишите'], stamp: ['и поставьте печать'],
    fix: ['Исправьте', 'опечатку'], wrong: 'опечтаку', swap: [4, 6], fixNote: 'прямо в PDF',
    scan: ['Превратите скан', 'в текст'], tongues: ['Читает', count(READS, 'ru')],
    pages: ['Соберите', 'страницы', 'из разных', 'файлов'],
    tools: 'инструментов', off: ['Выключите', 'интернет'], on: ['Listo', 'работает дальше'], stay: 'Файлы остаются у вас',
    free: ['Бесплатно.'], open: ['Без регистрации.'], where: 'Браузер, Windows, macOS, Linux',
  },
  en: {
    one: ['One PDF.'], five: ['Five websites.'], app: 'One app for everything PDF',
    marker: ['Read with a', 'highlighter'], sign: ['Sign it'], stamp: ['and stamp it'],
    fix: ['Fix the', 'typo'], wrong: 'tpyo', swap: [1, 3], fixNote: 'right in the PDF',
    scan: ['Turn a scan', 'into text'], tongues: ['Reads', count(READS, 'en')],
    pages: ['Combine', 'pages', 'from any', 'files'],
    tools: 'tools', off: ['Turn off', 'the internet'], on: ['Listo', 'keeps working'], stay: 'Your files stay with you',
    free: ['Free.'], open: ['No sign-up.'], where: 'Browser, Windows, macOS, Linux',
  },
} as const;

/** «Договор» на разных языках: так видно, что буквы могут быть любыми */
const TONGUES = ['Contract', 'Vertrag', '合同', 'Contrat', 'عقد', '契約書', 'Σύμβαση', '계약'];

/** Где на доверенности абзац, который выделяют: доли высоты листа */
const PICK = [14, 20.4];

/** Мерить надпись можно, только когда она уже на экране, поэтому меряем при первом показе */
const once = <T>(make: () => T) => { let v: T | undefined; return () => (v ??= make()); };
const inside = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };

/** Зерно бумаги */
export function noise(to: HTMLElement): void {
  const c = el<HTMLCanvasElement>(to, 'canvas.noise');
  [c.width, c.height] = [1040, 620];
  const g = c.getContext('2d')!;
  const px = g.createImageData(c.width, c.height);
  const roll = dice(3);
  for (let i = 0; i < px.data.length; i += 4) { const v = 196 + roll() * 59; px.data.set([v, v, v, 255], i); }
  g.putImageData(px, 0, 0);
}

export async function pc(lang: Lang): Promise<Film> {
  const T = TEXT[lang];
  const [marker, sign, edit, pages, tools, compress] = await Promise.all(['marker', 'sign', 'edit', 'pages', 'tools', 'compress'].map((n) => Clip.open(`${n}-${lang}`)));
  const art = `/media/takes/art-${lang}/`;
  const scan: { words: [string, number, number, number, number][]; width: number; height: number } = await (await fetch(`${art}words.json`)).json();
  const cues: Cue[] = [];
  const cue = (from: number, at: number, what: string, more: Partial<Cue> = {}) => cues.push({ at: from + at, what, ...more });
  /** Точка окна, где рука была у этой отметки */
  const spot = (c: Clip, mark: string, dx = 0, dy = 0): [number, number] => { const f = c.take.frames[Math.min(c.length - 1, c.mark(mark))]; return [f[1] + dx, f[2] + dy]; };
  const cam = ([x, y]: [number, number], z: number): Camera => [x, y, z];

  /* ---------- 0–4: чужие окна ---------- */
  const hook: Scene = {
    from: 0, to: 4,
    make(root) {
      root.style.background = '#f5f5f7';
      const one = new Words(root, [...T.one]);
      const five = new Words(root, [...T.five]);
      const roll = dice(7);
      const first = [[1, 380, 215, -4], [1.5, 1545, 860, 3], [2, 1530, 220, 4], [2.25, 370, 865, -3], [2.5, 960, 165, 1.5], [2.75, 965, 925, -2], [2.875, 960, 540, 0]];
      const all = [...first, ...Array.from({ length: 26 }, (_, i) => [3 + i * 0.02, 120 + roll() * 1680, 90 + roll() * 900, (roll() - 0.5) * 18])];
      const hues = ['#ff5a36', '#7a4dff', '#00a676', '#ff9f0a', '#e0245e', '#3a6df0'];
      const cards = all.map(([at, x, y, r], i) => {
        const [title, text, act] = NAGS[lang][i % NAGS[lang].length];
        const card = el(root, 'div.nag');
        card.style.setProperty('--c', hues[(i * 5) % hues.length]);
        el(card, 'div.nag-top').innerHTML = '<i></i><i></i><i></i><b></b>';
        el(card, 'h3', title);
        if (text) el(card, 'p', text);
        if (act[0] === '%') el(card, 's').style.setProperty('--p', `${act.slice(1)}%`);
        else el(card, 'em', act);
        cue(0, at, 'nag', { pan: (x / W) * 1.6 - 0.8, pitch: i, gain: i < 7 ? 1 : 0.5 });
        return { card, at, x, y, r, late: roll() * 0.1 };
      });
      cue(0, 0, 'hit', { gain: 0.45 });
      cue(0, 0.98, 'hit', { gain: 0.5 });
      cue(0, 3.5, 'suck', { long: 0.5 });
      return (t) => {
        const gone = into(seg(t, 3.62, 3.95));
        one.rise(t + 1);
        pose(one.box, { s: 1 + t * 0.03, o: t < 0.96 ? 1 : 0 });
        five.rise(t - 0.96, 0.05, 0.34);
        pose(five.box, { s: (1 + (t - 1) * 0.02) * (1 - gone), o: t < 0.96 ? 0 : 1 });
        for (const c of cards) {
          const k = into(seg(t, 3.55 + c.late, 3.9 + c.late * 0.8));
          pose(c.card, { x: mix(c.x, W / 2, k), y: mix(c.y, H / 2, k), r: c.r + k * 60, s: (t < c.at ? 0 : 0.7 + 0.3 * pop(t - c.at + 0.016, 3.2, 14)) * (1 - k * 0.98), o: t < c.at ? 0 : 1 });
        }
      };
    },
  };

  /* ---------- 4–6: одна программа ---------- */
  const name: Scene = {
    from: 4, to: 6,
    make(root) {
      root.style.background = '#f5f5f7';
      const world = el(root, 'div.world');
      Object.assign(world.style, { position: 'absolute', inset: '0' });
      const L = 260;
      const tile = logo(world, L);
      const hide = el(world, 'div.hide');
      Object.assign(hide.style, { position: 'absolute', overflow: 'hidden', top: '0', bottom: '0' });
      const word = el(hide, 'div.mark', 'Listo');
      Object.assign(word.style, { fontSize: '270px', left: '0', top: `${H / 2 - 60 - 143}px`, padding: '10px 30px 30px 0' });
      const note = el(world, 'div.note', T.app);
      Object.assign(note.style, { top: '690px', fontSize: '76px' });
      const wide = once(() => word.offsetWidth - 30);
      cue(4, 0, 'drop');
      cue(4, 0.5, 'slide');
      cue(4, 1.45, 'whoosh', { long: 0.55 });
      return (t) => {
        const gap = 52;
        const k = out(seg(t, 0.42, 0.95));
        const mid = W / 2 - L / 2;
        const x = mix(mid, W / 2 - (L + gap + wide()) / 2, k);
        const y = H / 2 - 60 - L / 2;
        pose(tile, { x, y, s: pop(t + 0.02, 2.2, 9) });
        Object.assign(hide.style, { left: `${x + L / 2 + (L / 2 + gap) * k}px`, width: `${(wide() + 60) * k}px` });
        pose(word, { x: (1 - k) * -220 });
        pose(note, { y: (1 - out(seg(t, 0.8, 1.2))) * 40, o: seg(t, 0.8, 1.05) });
        // Улетаем в белое кольцо: дальше бумага
        const fly = into(seg(t, 1.42, 2));
        const [cx, cy] = [x + (8.55 / 32) * L, y + L / 2];
        const s = Math.exp(fly * Math.log(95));
        world.style.transformOrigin = `${cx}px ${cy}px`;
        world.style.transform = `translate(${(W / 2 - cx) * fly}px, ${(H / 2 - cy) * fly}px) scale(${s})`;
      };
    },
  };

  /* ---------- 6–12: маркер ---------- */
  const reading: Scene = {
    from: 6, to: 12,
    make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0', background: '#fff' });
      const swipe = el(cap, 'div.swipe');
      const say = new Words(cap, [...T.marker]);
      const scene = el(root, 'div.shot');
      Object.assign(scene.style, { position: 'absolute', inset: '0', background: '#e9e9ee' });
      const screen = new Screen(scene, marker, { size: SIZE });
      const veil = el(scene, 'div.veil');
      Object.assign(veil.style, { position: 'absolute', inset: '0', background: '#ffe066' });
      const place = once(() => { const r = inside(say.lines[1].lastElementChild!); const l = inside(say.lines[1].firstElementChild!); return { x: l.x - 14, y: r.y + r.h * 0.12, w: r.x + r.w - l.x + 90, h: r.h * 0.66 }; });
      const [first, pink, second, card, typed] = ['first', 'pink', 'second', 'card', 'typed'].map((m) => marker.mark(m));
      const CUT = 1.68;
      cue(6, 0.5, 'marker', { long: 0.45 });
      cue(6, 1.2, 'whoosh', { long: 0.5 });
      cue(6, 2.75, 'click');
      cue(6, 3.05, 'marker', { long: 0.7, gain: 0.7 });
      cue(6, 4.05, 'click');
      cue(6, 4.45, 'type', { long: 1.1 });
      return async (t) => {
        cap.hidden = t >= CUT;
        scene.hidden = t < CUT;
        if (t < CUT) {
          say.rise(t + 0.05, 0.08);
          const p = place();
          Object.assign(swipe.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px`, clipPath: `inset(-10px ${(1 - both(seg(t, 0.48, 0.98))) * 102}% -10px -10px)`, transform: 'rotate(-0.6deg)' });
          // Камера ныряет в жёлтое за последней буквой
          const k = into(seg(t, 1.14, CUT));
          const [cx, cy] = [p.x + p.w - 40, p.y + p.h / 2];
          cap.style.transformOrigin = `${cx}px ${cy}px`;
          cap.style.transform = `translate(${(W / 2 - cx) * k}px, ${(H / 2 - cy) * k}px) scale(${Math.exp(k * Math.log(60))})`;
          return;
        }
        const frame = track(t, [[CUT, first], [2.35, first + 4], [2.75, pink, line], [3.8, second, line], [4.1, card, line], [5.6, typed, line], [6, typed + 24, line]]);
        const a = spot(marker, 'first', -90, 10);
        // По-английски отмеченные слова стоят у правого края листа, по-русски — у левого
        const b = spot(marker, 'second', lang === 'ru' ? -120 : -190, 6);
        const c = spot(marker, 'card', lang === 'ru' ? 110 : -130, -20);
        const z = Math.exp(track(t, [[CUT, Math.log(22)], [2.35, Math.log(2.35), out], [3.6, Math.log(2.3)], [4.6, Math.log(2.05)], [6, Math.log(2.2), line]]));
        const at = track<number[]>(t, [[CUT, [a[0] + 88, a[1] - 10]], [2.35, a, out], [2.55, a], [3.5, b], [3.9, b], [4.5, c], [6, [c[0] - 6, c[1] + 4], line]]);
        await screen.show(frame, cam([at[0], at[1]], z), undefined, seg(t, 2.1, 2.3));
        veil.style.opacity = String(1 - seg(t, CUT, CUT + 0.14));
      };
    },
  };

  /* ---------- 12–18: подпись и печать ---------- */
  const signing: Scene = {
    from: 12, to: 18,
    make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0', background: '#fff' });
      const top = new Words(cap, [...T.sign]);
      const low = new Words(cap, [...T.stamp]);
      top.box.style.top = '37%';
      low.box.style.top = '64%';
      const wide = lang === 'ru' ? 178 : 200;
      top.box.style.fontSize = low.box.style.fontSize = `${wide}px`;
      const ink = svg(cap, '<svg class="ink" viewBox="0 0 300 130" width="1140" height="494"><g fill="#1f2a7a"></g></svg>');
      const seal = el<HTMLImageElement>(cap, 'img.seal');
      seal.src = `${art}seal.png`;
      const S = 470;
      Object.assign(seal.style, { width: `${S}px`, height: `${S}px`, mixBlendMode: 'multiply' });
      const scene = el(root, 'div.shot');
      Object.assign(scene.style, { position: 'absolute', inset: '0', background: '#e9e9ee' });
      const screen = new Screen(scene, sign, { size: SIZE });
      const strokes = SIGNATURES.anna;
      const count = strokes.reduce((n, s) => n + s.length, 0);
      const right = once(() => inside(top.lines[0]));
      const [picked, signed, stamp, stamped] = ['picked', 'signed', 'stamp', 'stamped'].map((m) => sign.mark(m));
      const CUT = 2;
      const HIT = 1.5;
      cue(12, 0.3, 'pen', { long: 0.75 });
      cue(12, HIT, 'stamp');
      cue(12, 2.95, 'click');
      cue(12, 4.35, 'click');
      cue(12, 5.1, 'stamp', { gain: 0.6 });
      return async (t) => {
        cap.hidden = t >= CUT;
        scene.hidden = t < CUT;
        if (t < CUT) {
          top.rise(t + 0.08);
          low.rise(t - 1, 0.06, 0.3);
          // Росчерк идёт по надписи, как по листу
          let left = Math.round(count * both(seg(t, 0.28, 1.02)));
          ink.firstElementChild!.innerHTML = strokes.map((s) => { const part = s.slice(0, Math.max(0, left)); left -= s.length; return part.length > 3 ? `<path d="${strokeOutline(part as [number, number, number][], 3.4, false)}"/>` : ''; }).join('');
          const r = right();
          const shake = t >= HIT ? Math.exp(-(t - HIT) * 16) * Math.sin((t - HIT) * 95) * 13 : 0;
          pose(ink, { x: r.x + r.w / 2 - 520, y: r.y + r.h / 2 - 210, r: -3 });
          const k = seg(t, HIT - 0.12, HIT);
          pose(seal, { x: W - S - 130, y: 250, r: -14, s: t < HIT ? mix(2.6, 1, into(k)) : 1 + Math.exp(-(t - HIT) * 20) * 0.03, o: k });
          const push = into(seg(t, 1.72, CUT));
          cap.style.transform = `translate(${shake}px, ${shake * 0.6}px) scale(${1 + push * 0.5})`;
          return;
        }
        const u = t - CUT;
        const frame = track(u, [[0, picked - 34], [0.95, signed, line], [2.3, stamp, line], [3.08, stamped, line], [4, Math.min(sign.length - 1, stamped + 62), line]]);
        const lib = spot(sign, 'picked', -150, 60);
        const at1 = spot(sign, 'signed', 60, -10);
        const at2 = spot(sign, 'stamped', 30, -20);
        const at = track<number[]>(u, [[0, lib], [0.15, lib], [0.9, at1], [1.3, at1], [1.9, [mix(at1[0], lib[0], 0.55), mix(at1[1], lib[1], 0.55)]], [2.35, [mix(at1[0], lib[0], 0.55), mix(at1[1], lib[1], 0.55)]], [3, at2], [4, at2]]);
        const z = track(u, [[0, 2], [0.9, 2.35], [1.3, 2.35], [1.9, 1.75], [2.35, 1.75], [3, 2.3], [4, 2.55, line]]);
        await screen.show(frame, cam([at[0], at[1]], z));
      };
    },
  };

  /* ---------- 18–22: опечатка ---------- */
  const fixing: Scene = {
    from: 18, to: 22,
    make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0', background: '#fff' });
      const chosen = el(cap, 'div.chosen');
      const say = new Words(cap, [T.fix[0], T.wrong]);
      say.box.style.top = '45%';
      say.box.style.fontSize = '220px';
      const word = say.words.at(-1)!;
      const caret = el(cap, 'div.caret');
      const note = el(cap, 'div.note', T.fixNote);
      Object.assign(note.style, { top: '820px', fontSize: '84px' });
      const scene = el(root, 'div.shot');
      Object.assign(scene.style, { position: 'absolute', inset: '0', background: '#e9e9ee' });
      const screen = new Screen(scene, edit, { size: SIZE });
      const [open, typed] = [edit.mark('open'), edit.mark('typed')];
      const right = T.fix[1];
      const [a, b] = T.swap;
      const CUT = 2;
      /** Где на экране начинается буква */
      const edge = (n: number) => { const node = word.firstChild!; const r = document.createRange(); r.setStart(node, n); r.setEnd(node, n); const q = r.getBoundingClientRect(); return { x: q.x, y: q.y, h: q.height }; };
      cue(18, 0.55, 'click');
      for (const [i, at] of [1, 1.25].entries()) cue(18, at, 'key', { pitch: i });
      cue(18, 2.35, 'click');
      cue(18, 2.8, 'type', { long: 0.35 });
      return async (t) => {
        cap.hidden = t >= CUT;
        scene.hidden = t < CUT;
        if (t < CUT) {
          say.rise(t + 0.08);
          // Сначала две буквы выделяются, потом вместо них печатаются правильные
          const done = t < 1 ? 0 : t < 1.25 ? 1 : 2;
          const text = done ? right.slice(0, a + done) + T.wrong.slice(b) : T.wrong;
          if (word.textContent !== text) word.textContent = text;
          const grab = both(seg(t, 0.55, 0.85));
          const [p, q] = [edge(a), edge(done ? a + done : b)];
          const x = done ? q.x : mix(p.x, q.x, grab);
          Object.assign(chosen.style, { left: `${p.x}px`, top: `${p.y + p.h * 0.1}px`, height: `${p.h * 0.86}px`, width: `${done ? 0 : Math.max(0, x - p.x)}px` });
          Object.assign(caret.style, { left: `${x - 4}px`, top: `${p.y + p.h * 0.1}px`, height: `${p.h * 0.86}px`, opacity: t > 0.42 && (t < 1.5 || Math.floor(t * 4) % 2 === 0) ? '1' : '0' });
          pose(note, { y: (1 - out(seg(t, 1.4, 1.75))) * 40, o: seg(t, 1.4, 1.6) });
          return;
        }
        const u = t - CUT;
        const w = spot(edit, 'open');
        const frame = track(u, [[0, open - 30], [0.45, open + 6, line], [0.8, open + 22, line], [1.15, typed, line], [2, typed + 46, line]]);
        const at = track<number[]>(u, [[0, [w[0] + 70, w[1] + 30]], [2, [w[0] + 90, w[1] + 34], line]]);
        await screen.show(frame, cam([at[0], at[1]], track(u, [[0, 2.5], [2, 3.05, line]])));
      };
    },
  };

  /* ---------- 22–28: скан становится текстом ---------- */
  const reader: Scene = {
    from: 22, to: 28,
    async make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0' });
      const paper = el(cap, 'div.paper');
      noise(paper);
      const blurred = new Words(cap, [...T.scan]);
      const clean = el(cap, 'div.clean');
      Object.assign(clean.style, { position: 'absolute', inset: '0', background: '#fff' });
      const crisp = new Words(clean, [...T.scan]);
      for (const w of [blurred, crisp]) w.box.style.fontSize = lang === 'ru' ? '196px' : '220px';
      const beam = el(cap, 'div.beam');
      Object.assign(beam.style, { top: '0', bottom: '0', width: '8px', boxShadow: '0 0 60px 18px rgb(0 113 227 / 0.55)' });

      const scene = el(root, 'div.shot');
      Object.assign(scene.style, { position: 'absolute', inset: '0', background: '#e9e9ee' });
      const PW = 1240;
      const PH = (PW * scan.height) / scan.width;
      const page = el(scene, 'div.page-art');
      Object.assign(page.style, { width: `${PW}px`, height: `${PH}px`, transformOrigin: '0 0' });
      const [raw, read] = ['raw.webp', 'clean.webp'].map((n) => { const i = el<HTMLImageElement>(page, 'img.art'); i.src = art + n; return i; });
      await Promise.all([raw.decode(), read.decode()]);
      // Выделение мышью: слова одного абзаца, по порядку
      const para = scan.words.filter(([, , y]) => y > PICK[0] && y < PICK[1]);
      const rows = [...new Set(para.map(([, , y]) => Math.round(y)))].map((n) => { const row = para.filter(([, , y]) => Math.round(y) === n); const [a, b] = [row[0], row.at(-1)!]; const e = el(page, 'i.picked'); Object.assign(e.style, { left: `${a[1] - 0.2}%`, top: `${a[2] - 0.35}%`, height: `${a[4] + 0.75}%` }); return { e, w: b[1] + b[3] - a[1] + 0.4 }; });
      const boxes = scan.words.map(([, x, y, w, h]) => { const b = el(page, 'i'); Object.assign(b.style, { left: `${x - 0.15}%`, top: `${y - 0.2}%`, width: `${w + 0.3}%`, height: `${h + 0.4}%` }); return { b, y: y + h / 2, x }; });
      const lamp = el(page, 'div.beam');
      Object.assign(lamp.style, { left: '-30px', right: '-30px', height: '6px', boxShadow: '0 0 50px 16px rgb(0 113 227 / 0.5)' });

      const talk = el(root, 'div.talk');
      Object.assign(talk.style, { position: 'absolute', inset: '0', background: '#fff' });
      const each = TONGUES.map((w) => { const s = new Words(talk, [w]); Object.assign(s.box.style, { fontSize: '270px', fontFamily: "'Inter', 'Microsoft YaHei', 'Yu Gothic', 'Malgun Gothic', 'Segoe UI', sans-serif" }); return s; });
      const many = new Words(talk, [...T.tongues]);
      many.box.style.fontSize = '250px';
      const [CUT, NEXT] = [1.75, 4];
      cue(22, 0.6, 'scan', { long: 0.8 });
      cue(22, 1.9, 'scan', { long: 1.3 });
      for (let i = 0; i < TONGUES.length; i++) cue(22, NEXT + i * 0.125, 'key', { pitch: i });
      cue(22, 5, 'hit');
      return (t) => {
        cap.hidden = t >= CUT;
        scene.hidden = t < CUT || t >= NEXT;
        talk.hidden = t < NEXT;
        if (t < CUT) {
          const tilt = -2.6;
          blurred.rise(9);
          crisp.rise(9);
          pose(blurred.box, { r: tilt, s: 1.02 });
          blurred.box.style.filter = 'blur(2.6px)';
          blurred.box.style.color = '#3b3a38';
          pose(paper, { r: tilt * 0.4, s: 1.03 + t * 0.012 });
          const x = mix(-60, W + 60, both(seg(t, 0.5, 1.45)));
          clean.style.clipPath = `inset(0 ${Math.max(0, W - x)}px 0 0)`;
          beam.style.left = `${x - 4}px`;
          return;
        }
        if (t < NEXT) {
          const u = t - CUT;
          // Лист едет вверх навстречу свету
          const y = mix(-4, 62, both(seg(u, 0.1, 1.55)));
          const z = track(u, [[0, 1.12], [1.5, 1.2, line], [2.25, 1.62]]);
          const top = track(u, [[0, 60], [1.55, 70 - PH * 0.24], [2.25, -PH * 0.02]]);
          const left = track(u, [[0, W / 2 - (PW * 1.12) / 2], [1.5, W / 2 - (PW * 1.2) / 2, line], [2.25, W / 2 - PW * 1.62 * 0.42]]);
          pose(page, { x: left, y: top, s: z });
          read.style.clipPath = `inset(0 0 ${100 - y}% 0)`;
          lamp.style.top = `${y}%`;
          lamp.style.opacity = String(1 - seg(u, 1.5, 1.6));
          for (const b of boxes) {
            const past = y - b.y;
            b.b.style.opacity = String(past <= 0 ? 0 : clamp(1 - (past - 5) / 9));
          }
          const pick = both(seg(u, 1.72, 2.2)) * rows.length;
          rows.forEach((r, i) => { r.e.style.width = `${r.w * clamp(pick - i)}%`; });
          return;
        }
        const u = t - NEXT;
        const now = Math.min(TONGUES.length, Math.floor(u / 0.125 + 1e-6));
        each.forEach((w, i) => { w.box.style.opacity = i === now ? '1' : '0'; w.rise(9); });
        many.rise(9);
        pose(many.box, { s: 0.8 + 0.2 * pop(u - 1 + 0.03, 2, 10), o: now === TONGUES.length ? 1 : 0 });
      };
    },
  };

  /* ---------- 28–32: страницы ---------- */
  const joining: Scene = {
    from: 28, to: 32,
    make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0', background: '#f5f5f7' });
      const cards = T.pages.map((w) => el(cap, 'div.leaf-card', w));
      // Сначала листы лежат вперемешку
      const from = [2, 0, 3, 1];
      const scene = el(root, 'div.shot');
      Object.assign(scene.style, { position: 'absolute', inset: '0', background: '#e9e9ee' });
      const screen = new Screen(scene, pages, { size: SIZE });
      const [dropped, merged] = [pages.mark('dropped'), pages.mark('merged')];
      const CUT = 1.75;
      for (let i = 0; i < 4; i++) cue(28, i * 0.06, 'paper', { pan: i * 0.4 - 0.6 });
      cue(28, 0.45, 'paper', { gain: 1.3, long: 0.4 });
      cue(28, 1.5, 'whoosh', { long: 0.3, gain: 0.6 });
      cue(28, 2.65, 'paper');
      cue(28, 3.25, 'click');
      cue(28, 3.3, 'hit', { gain: 0.6 });
      return async (t) => {
        cap.hidden = t >= CUT;
        scene.hidden = t < CUT;
        if (t < CUT) {
          const slot = (n: number) => W / 2 + (n - 1.5) * 436;
          const heap = into(seg(t, 1.42, CUT));
          cards.forEach((c, i) => {
            const k = both(seg(t, 0.34 + i * 0.03, 0.82 + i * 0.03));
            const x = mix(slot(from[i]), slot(i), k);
            // Соседи расходятся: один лист едет поверху, другой понизу
            const lift = Math.sin(Math.PI * k) * (from[i] > i ? -150 : 150);
            const drop = 1 - out(seg(t + 0.12, i * 0.05, i * 0.05 + 0.4));
            pose(c, { x: mix(x, W / 2, heap), y: H / 2 + lift + drop * -900, r: (from[i] - 1.5) * 2.4 * (1 - k) + drop * 14 + heap * (i - 1.5) * 3, s: 1 + heap * 0.35 });
            c.style.zIndex = String(from[i] > i ? 5 : 1);
          });
          return;
        }
        const u = t - CUT;
        const frame = track(u, [[0, 48], [0.95, dropped, line], [1.5, merged - 1, line], [1.51, merged, line], [2.25, pages.length - 1, line]]);
        const from1 = [420, 330];
        const at = track<number[]>(u, [[0, [430, 420]], [0.9, from1], [1.05, from1], [1.5, [640, 372]], [2.25, [640, 366], line]]);
        await screen.show(frame, cam([at[0], at[1]], track(u, [[0, 2.05], [0.9, 2.15], [1.05, 2.15], [1.5, 1.46], [2.25, 1.5, line]])));
      };
    },
  };

  /* ---------- 32–34: инструменты ---------- */
  const listing: Scene = {
    from: 32, to: 34,
    make(root) {
      root.style.background = '#f5f5f7';
      const screen = new Screen(root, tools, { size: SIZE });
      const count = el(root, 'div.count', '95');
      Object.assign(count.style, { left: '110px', top: '330px', fontSize: '430px' });
      const word = el(root, 'div.mark', T.tools);
      Object.assign(word.style, { left: '124px', top: '745px', fontSize: lang === 'ru' ? '84px' : '110px', letterSpacing: '-0.04em' });
      const [go, end] = [tools.mark('go'), tools.mark('end')];
      cue(32, 0, 'count', { long: 0.9 });
      cue(32, 1, 'hit', { gain: 0.8 });
      return async (t) => {
        await screen.show(track(t, [[0, go + 14], [1.7, end, both], [2, end + 6, line]]), [640, 400, 1.32], [1550, H / 2], 0);
        count.textContent = String(Math.round(mix(1, 95, out(seg(t, 0, 0.98)))));
        pose(count, { s: t < 1 ? 1 : 1 + Math.exp(-(t - 1) * 14) * 0.07 });
      };
    },
  };

  /* ---------- 34–38: без интернета ---------- */
  const offline: Scene = {
    from: 34, to: 38,
    make(root) {
      const off = new Words(root, [...T.off]);
      const on = new Words(root, [...T.on]);
      off.box.style.top = '37%';
      for (const w of [off, on]) w.box.style.fontSize = lang === 'ru' ? '176px' : '190px';
      const knob = el(root, 'div.switch');
      const [KW, KH] = [330, 190];
      Object.assign(knob.style, { width: `${KW}px`, height: `${KH}px`, left: `${W / 2 - KW / 2}px`, top: '735px' });
      const ball = el(knob, 'i');
      Object.assign(ball.style, { width: `${KH - 24}px`, height: `${KH - 24}px`, top: '12px' });
      const hand = arrow(root);
      const scene = el(root, 'div.shot');
      Object.assign(scene.style, { position: 'absolute', inset: '0', background: '#000' });
      const screen = new Screen(scene, compress, { size: SIZE });
      const tag = el(scene, 'div.tag', T.stay);
      Object.assign(tag.style, { left: '50%', bottom: '86px', background: '#fff', color: '#1d1d1f' });
      const [run, done] = [compress.mark('run'), compress.mark('done')];
      const OFF = 1;
      const CUT = 2.25;
      cue(34, OFF, 'switch');
      cue(34, 2.5, 'click');
      cue(34, 3, 'hit', { gain: 0.6 });
      return async (t) => {
        scene.hidden = t < CUT;
        if (t < CUT) {
          const dark = seg(t, OFF + 0.02, OFF + 0.1);
          root.style.background = dark >= 1 ? '#000' : `rgb(${255 * (1 - dark)} ${255 * (1 - dark)} ${255 * (1 - dark)})`;
          off.rise(t + 0.08);
          off.box.style.opacity = dark ? '0' : '1';
          on.box.style.color = '#fff';
          on.rise(t - OFF - 0.14, 0.08, 0.4);
          on.box.style.opacity = dark ? '1' : '0';
          const k = out(seg(t, OFF, OFF + 0.16));
          ball.style.left = `${mix(KW - KH + 12, 12, k)}px`;
          knob.style.background = k > 0.4 ? '#3a3a3e' : '#34c759';
          pose(knob, { s: pop(t + 0.03 - 0.12, 2.4, 12), o: 1 - seg(t, OFF + 0.14, OFF + 0.24) });
          const go = both(seg(t, 0.2, 0.85));
          hand(mix(1560, W / 2 + 74, go), mix(1130, 850, go) - Math.sin(Math.PI * go) * 40, t > 0.93 && t < 1.05 ? 1 : 0, 1 - seg(t, OFF + 0.14, OFF + 0.24));
          return;
        }
        const u = t - CUT;
        const frame = track(u, [[0, run - 14], [0.25, run, line], [0.75, done, line], [1.75, compress.length - 1, line]]);
        const at = track<number[]>(u, [[0, [640, 400]], [0.35, [640, 400]], [0.95, [392, 388]], [1.75, [384, 390], line]]);
        await screen.show(frame, cam([at[0], at[1]], track(u, [[0, 1.3], [0.35, 1.33, line], [0.95, 2.2], [1.75, 2.28, line]])));
        pose(tag, { x: -tag.offsetWidth / 2, y: (1 - out(seg(u, 0.7, 1.05))) * 200, o: seg(u, 0.7, 0.85) });
      };
    },
  };

  /* ---------- 38–44: конец ---------- */
  const finale: Scene = {
    from: 38, to: 44,
    make(root) {
      root.style.background = '#000';
      const disc = el(root, 'div.disc');
      Object.assign(disc.style, { position: 'absolute', inset: '0', background: '#fff' });
      const free = new Words(disc, [...T.free]);
      const open = new Words(disc, [...T.open]);
      free.box.style.top = '39%';
      open.box.style.top = '61%';
      const L = 200;
      const tile = logo(disc, L);
      const word = el(disc, 'div.mark', 'Listo');
      Object.assign(word.style, { fontSize: '208px', top: '314px', left: '0' });
      const where = el(disc, 'div.note', ADDRESS);
      Object.assign(where.style, { top: '620px', fontSize: '80px', color: '#0062c4', fontWeight: '600' });
      const kinds = el(disc, 'div.note', T.where);
      Object.assign(kinds.style, { top: '745px', fontSize: '52px' });
      const END = 2;
      cue(38, 0, 'drop', { gain: 0.8 });
      cue(38, END, 'drop');
      return (t) => {
        disc.style.clipPath = `circle(${mix(0, 1140, out(seg(t, 0, 0.4)))}px at 50% 50%)`;
        const first = t < END;
        for (const w of [free, open]) w.box.hidden = !first;
        for (const e of [tile, word, where, kinds]) e.style.visibility = first ? 'hidden' : 'visible';
        if (first) {
          free.rise(t + 0.02);
          open.rise(t - 0.98, 0.08);
          return;
        }
        const u = t - END;
        const gap = 44;
        const wide = L + gap + word.offsetWidth;
        const x = W / 2 - wide / 2;
        const k = out(seg(u, 0.1, 0.6));
        pose(tile, { x: mix(W / 2 - L / 2, x, k), y: 310, s: pop(u + 0.03, 2.2, 9) });
        pose(word, { x: x + L + gap - (1 - k) * 120, o: seg(u, 0.18, 0.4) });
        pose(where, { y: (1 - out(seg(u, 0.5, 0.95))) * 50, o: seg(u, 0.5, 0.75) });
        pose(kinds, { y: (1 - out(seg(u, 0.75, 1.2))) * 50, o: seg(u, 0.75, 1) });
      };
    },
  };

  return { size: SIZE, long: 44, scenes: [hook, name, reading, signing, fixing, reader, joining, listing, offline, finale], cues, music: tune };
}
