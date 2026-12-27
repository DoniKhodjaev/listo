// Ролик для телефона: 26 секунд, 9:16. Одна история: прислали договор, принтера нет, подписали пальцем.
// Сверху 250 точек и снизу 340 оставлены пустыми: там Instagram рисует своё.
import { strokeOutline } from '@/core/shapes';
import { SIGNATURES } from '../shots/signature';
import { both, clamp, Clip, el, into, line, logo, mix, out, pop, pose, Screen, seg, svg, track, Words, type Camera, type Cue, type Film, type Scene } from './kit';
import { ADDRESS } from './pc';
import { phone as tune } from './sound';

type Lang = 'ru' | 'en';
const W = 1080;
const H = 1920;
const SIZE: [number, number] = [W, H];
/** Экран телефона в 390 точек занимает всю ширину кадра */
const FULL = W / 390;

const TEXT = {
  ru: {
    who: 'Михаил Орлов', face: 'МО', file: 'Договор № 18.pdf', size: '2 страницы',
    ask: 'Подпишите до 18:00, пожалуйста', no: 'Принтера нет', yes: 'Он и не нужен',
    marker: ['Отметьте', 'важное'], sign: ['Распишитесь', 'пальцем'], stamp: ['Поставьте', 'печать'],
    done: 'Готово', name: 'по-испански «готово»',
    free: ['Бесплатно', 'Без регистрации', 'Файлы остаются на телефоне'],
  },
  en: {
    who: 'Thomas Reed', face: 'TR', file: 'Contract 18.pdf', size: '2 pages',
    ask: 'Please sign it before 6 pm', no: 'I have no printer', yes: 'You don’t need one',
    marker: ['Mark what', 'matters'], sign: ['Sign with', 'your finger'], stamp: ['Add', 'a stamp'],
    done: 'Done', name: 'Spanish for “done”',
    free: ['Free', 'No sign-up', 'Files stay on your phone'],
  },
} as const;

const once = <T>(make: () => T) => { let v: T | undefined; return () => (v ??= make()); };
const inside = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };

export async function phone(lang: Lang): Promise<Film> {
  const T = TEXT[lang];
  const [read, sign] = await Promise.all(['phone-read', 'phone-sign'].map((n) => Clip.open(`${n}-${lang}`)));
  const cues: Cue[] = [];
  const cue = (from: number, at: number, what: string, more: Partial<Cue> = {}) => cues.push({ at: from + at, what, ...more });
  const spot = (c: Clip, mark: string): [number, number] => { const f = c.take.frames[c.mark(mark)]; return [f[1], f[2]]; };
  /** Камера не выезжает за край телефона вбок */
  const cam = (x: number, y: number, z: number): Camera => [clamp(x, W / 2 / z, 390 - W / 2 / z), y, z];
  /** Палец поверх надписи */
  const finger = (to: HTMLElement) => { const f = el(to, 'div.touch'); return (x: number, y: number, on: number) => pose(f, { x, y, s: 1.5 + (1 - on) * 0.5, o: on }); };

  /* ---------- Переписка ---------- */
  const talk = (root: HTMLElement) => {
    root.style.background = '#eef0f5';
    const top = el(root, 'div.chat-top');
    el(top, 'i', T.face);
    el(top, 'b', T.who);
    const say = (side: 'in' | 'out', y: number, text = '') => { const b = el(root, `div.bubble.${side}`); b.style.top = `${y}px`; if (text) el(b, 'span', text); return b; };
    const file = (b: HTMLElement) => { b.classList.add('file'); el(b, 'em', 'PDF'); const p = el(b, 'p'); el(p, 'strong', T.file); el(p, 'small', T.size); return b; };
    /** Сообщение вырастает из своего угла */
    const show = (b: HTMLElement, t: number) => { b.style.transformOrigin = b.classList.contains('in') ? '0 100%' : '100% 100%'; pose(b, { s: t <= 0 ? 0 : 0.5 + 0.5 * pop(t, 2.2, 13), o: seg(t, 0, 0.06) }); };
    return { say, file, show };
  };

  /* ---------- 0–4: прислали договор ---------- */
  const ask: Scene = {
    from: 0, to: 4,
    make(root) {
      const { say, file, show } = talk(root);
      const doc = file(say('in', 470));
      const please = say('in', 700, T.ask);
      const no = say('out', lang === 'ru' ? 980 : 910, T.no);
      const yes = say('in', lang === 'ru' ? 1160 : 1090, T.yes);
      const app = el(root, 'div.shot');
      Object.assign(app.style, { position: 'absolute', inset: '0', background: '#f5f5f7' });
      const screen = new Screen(app, read, { size: SIZE, finger: true, radius: 0 });
      const touch = finger(root);
      const from = once(() => inside(doc));
      const TAP = 3;
      cue(0, 0, 'message');
      cue(0, 1, 'send');
      cue(0, 1.75, 'message', { pitch: 3 });
      cue(0, TAP, 'tap');
      cue(0, TAP + 0.05, 'whoosh', { long: 0.4 });
      return async (t) => {
        show(doc, t + 0.3);
        show(please, t + 0.24);
        show(no, t - 1);
        show(yes, t - 1.75);
        const go = both(seg(t, 2.42, 2.95));
        const held = t >= TAP - 0.04 && t < TAP + 0.12;
        const r = from();
        touch(mix(880, 420, go), mix(1560, r.y + r.h / 2, go), seg(t, 2.4, 2.55) * (1 - seg(t, TAP + 0.12, TAP + 0.2)));
        if (t > TAP - 0.04) pose(doc, { s: held ? 0.965 : 1 });
        // Файл раскрывается во весь экран
        const k = out(seg(t, TAP + 0.08, TAP + 0.6));
        app.hidden = t < TAP + 0.08;
        if (app.hidden) return;
        app.style.clipPath = `inset(${mix(r.y, 0, k)}px ${mix(W - r.x - r.w, 0, k)}px ${mix(H - r.y - r.h, 0, k)}px ${mix(r.x, 0, k)}px round ${mix(52, 0, k)}px)`;
        await screen.show(0, [195, 0, FULL], [W / 2, mix(330, 170, k)], 0);
        app.style.opacity = String(seg(t, TAP + 0.08, TAP + 0.16));
      };
    },
  };

  /* ---------- 4–8: маркер ---------- */
  const mark: Scene = {
    from: 4, to: 8,
    make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0', background: '#fff' });
      const swipe = el(cap, 'div.swipe');
      const say = new Words(cap, [...T.marker], 'tall');
      const touch = finger(cap);
      const app = el(root, 'div.shot');
      Object.assign(app.style, { position: 'absolute', inset: '0', background: '#f9f9fb' });
      const screen = new Screen(app, read, { size: SIZE, finger: true, radius: 0 });
      const place = once(() => { const [a, b] = [inside(say.lines[1].firstElementChild!), inside(say.lines[1].lastElementChild!)]; return { x: a.x - 16, y: a.y + a.h * 0.1, w: b.x + b.w - a.x + 34, h: a.h * 0.68 }; });
      const [tool, marked] = [read.mark('tool'), read.mark('marked')];
      const CUT = 1.25;
      cue(4, 0.42, 'marker', { long: 0.5 });
      cue(4, 1.95, 'tap');
      cue(4, 2.7, 'marker', { long: 0.7, gain: 0.8 });
      return async (t) => {
        cap.hidden = t >= CUT;
        app.hidden = t < CUT;
        if (t < CUT) {
          say.rise(t + 0.1, 0.07);
          const p = place();
          const k = both(seg(t, 0.4, 0.95));
          Object.assign(swipe.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px`, clipPath: `inset(-10px ${(1 - k) * 102}% -10px -10px)`, transform: 'rotate(-0.8deg)' });
          touch(p.x + p.w * k, p.y + p.h * 0.6, seg(t, 0.28, 0.38) * (1 - seg(t, 1, 1.1)));
          return;
        }
        const f = track(t, [[CUT, tool - 48], [1.95, tool, line], [2.6, marked - 66, line], [3.45, marked, line], [4, marked + 30, line]]);
        const [px, py] = spot(read, 'marked');
        const z = track(t, [[CUT, FULL], [3.3, FULL * 1.02, line], [4, FULL * 1.36]]);
        const y = track(t, [[CUT, 330], [3.2, 330], [4, py + 26]]);
        await screen.show(f, cam(track(t, [[CUT, 195], [3.2, 195], [4, px - 60]]), y, z), [W / 2, track(t, [[CUT, 500], [3.2, 500], [4, 900]])]);
      };
    },
  };

  /* ---------- 8–14: подпись пальцем ---------- */
  const ink: Scene = {
    from: 8, to: 14,
    make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0', background: '#fff' });
      const say = new Words(cap, [...T.sign], 'tall');
      say.box.style.fontSize = lang === 'ru' ? '150px' : '176px';
      const pen = svg(cap, '<svg class="ink" viewBox="0 0 300 130" width="960" height="416"><g fill="#1f2a7a"></g></svg>');
      const touch = finger(cap);
      const app = el(root, 'div.shot');
      Object.assign(app.style, { position: 'absolute', inset: '0', background: '#f5f5f7' });
      const screen = new Screen(app, sign, { size: SIZE, finger: true, radius: 0 });
      const strokes = SIGNATURES.anna;
      const all = strokes.flat();
      const [pad, drawn, saved, signed] = ['pad', 'drawn', 'saved', 'signed'].map((m) => sign.mark(m));
      const CUT = 1.75;
      const [IX, IY] = [70, 700];
      cue(8, 0.42, 'pen', { long: 0.95 });
      cue(8, 2.05, 'pen', { long: 1.5, gain: 0.8 });
      cue(8, 4.1, 'tap');
      cue(8, 4.85, 'tap');
      cue(8, 4.88, 'hit', { gain: 0.5 });
      return async (t) => {
        cap.hidden = t >= CUT;
        app.hidden = t < CUT;
        if (t < CUT) {
          say.rise(t + 0.1, 0.07);
          const k = both(seg(t, 0.4, 1.4));
          let left = Math.round(all.length * k);
          pen.firstElementChild!.innerHTML = strokes.map((s) => { const part = s.slice(0, Math.max(0, left)); left -= s.length; return part.length > 3 ? `<path d="${strokeOutline(part as [number, number, number][], 3.8, false)}"/>` : ''; }).join('');
          pose(pen, { x: IX, y: IY, r: -4 });
          // Палец ведёт черту: та же точка, что и у росчерка, с тем же поворотом вокруг середины
          const [x, y] = all[Math.min(all.length - 1, Math.round((all.length - 1) * k))];
          const [dx, dy, a] = [x * 3.2 - 480, y * 3.2 - 208, (-4 * Math.PI) / 180];
          touch(IX + 480 + dx * Math.cos(a) - dy * Math.sin(a), IY + 208 + dx * Math.sin(a) + dy * Math.cos(a), seg(t, 0.3, 0.4) * (1 - seg(t, 1.45, 1.55)));
          return;
        }
        const f = track(t, [[CUT, pad], [2, pad + 12, line], [3.6, drawn, line], [4.12, saved - 1, line], [4.13, saved, line], [4.85, signed, line], [6, signed + 34, line]]);
        const [sx, sy] = spot(sign, 'signed');
        const z = track(t, [[CUT, FULL], [2.1, FULL], [3.5, FULL * 1.1, line], [4.1, FULL], [4.35, FULL], [5.1, 4.4], [6, 4.7, line]]);
        const y = track(t, [[CUT, 430], [3.5, 418], [4.1, 520], [4.35, 470], [5.1, sy - 6], [6, sy - 6]]);
        await screen.show(f, cam(track(t, [[CUT, 195], [4.35, 195], [5.1, sx + 24], [6, sx + 24]]), y, z), [W / 2, 900]);
      };
    },
  };

  /* ---------- 14–18: печать ---------- */
  const seal: Scene = {
    from: 14, to: 18,
    make(root) {
      const cap = el(root, 'div.cap');
      Object.assign(cap.style, { position: 'absolute', inset: '0', background: '#fff' });
      const say = new Words(cap, [...T.stamp], 'tall');
      const pic = el<HTMLImageElement>(cap, 'img.seal');
      pic.src = `/media/takes/art-${lang}/seal.png`;
      const S = 640;
      Object.assign(pic.style, { width: `${S}px`, height: `${S}px`, mixBlendMode: 'multiply' });
      const app = el(root, 'div.shot');
      Object.assign(app.style, { position: 'absolute', inset: '0', background: '#f5f5f7' });
      const screen = new Screen(app, sign, { size: SIZE, finger: true, radius: 0 });
      const [stamp, stamped] = [sign.mark('stamp'), sign.mark('stamped')];
      const [HIT, CUT] = [0.5, 1.25];
      cue(14, HIT, 'stamp');
      cue(14, 1.6, 'tap');
      cue(14, 2.35, 'stamp', { gain: 0.7 });
      return async (t) => {
        cap.hidden = t >= CUT;
        app.hidden = t < CUT;
        if (t < CUT) {
          say.rise(t + 0.14, 0.05, 0.36);
          const k = seg(t, HIT - 0.12, HIT);
          const u = t - HIT;
          const shake = u >= 0 ? Math.exp(-u * 16) * Math.sin(u * 95) * 14 : 0;
          pose(pic, { x: W - S - 60, y: 840, r: -14, s: u < 0 ? mix(2.4, 1, into(k)) : 1 + Math.exp(-u * 20) * 0.03, o: k });
          cap.style.transform = `translate(${shake * 0.6}px, ${shake}px) scale(${1 + into(seg(t, 1, CUT)) * 0.4})`;
          return;
        }
        const f = track(t, [[CUT, stamp - 26], [1.6, stamp, line], [2.33, stamped, line], [2.95, stamped + 46, line], [4, sign.length - 1, line]]);
        const [sx, sy] = spot(sign, 'stamped');
        const z = track(t, [[CUT, FULL], [1.65, FULL], [2.6, 4.2], [3.2, 4.2], [4, 3.7]]);
        const y = track(t, [[CUT, 500], [1.65, 500], [2.6, sy - 14], [4, sy - 40]]);
        await screen.show(f, cam(track(t, [[CUT, 195], [1.65, 195], [2.6, sx + 6], [4, sx + 30]]), y, z), [W / 2, 900]);
      };
    },
  };

  /* ---------- 18–20: отправили обратно ---------- */
  const back: Scene = {
    from: 18, to: 20,
    async make(root) {
      const { say, file, show } = talk(root);
      const doc = say('out', 470);
      doc.classList.add('photo');
      const pic = el<HTMLCanvasElement>(doc, 'canvas.sheet');
      [pic.width, pic.height] = [820, 560];
      // Кусок листа с подписью и печатью: последний кадр съёмки
      const last = sign.take.frames[sign.length - 1];
      const k = 3;
      const [sx, sy] = spot(sign, 'stamped');
      const [cw, ch] = [232, 232 * (560 / 820)];
      const bmp = await sign.shot(last[0]);
      pic.getContext('2d')!.drawImage(bmp, Math.max(24, sx - 78) * k, (sy - ch + 38) * k, cw * k, ch * k, 0, 0, 820, 560);
      file(doc);
      const done = say('out', 1330, T.done);
      cue(18, 0.05, 'send');
      cue(18, 1, 'send', { gain: 0.8 });
      return (t) => {
        const fly = out(seg(t, 0, 0.45));
        doc.style.transformOrigin = '100% 100%';
        pose(doc, { y: (1 - fly) * 900, s: 0.8 + 0.2 * fly });
        show(done, t - 1);
      };
    },
  };

  /* ---------- 20–26: Listo ---------- */
  const finale: Scene = {
    from: 20, to: 26,
    make(root) {
      root.style.background = '#fff';
      const L = 230;
      const tile = logo(root, L);
      const word = el(root, 'div.mark', 'Listo');
      Object.assign(word.style, { fontSize: '240px', left: '0', top: '690px' });
      const name = el(root, 'div.note', T.name);
      Object.assign(name.style, { top: '960px', fontSize: '66px' });
      const free = T.free.map((text, i) => { const n = el(root, 'div.note', text); Object.assign(n.style, { top: `${1110 + i * 96}px`, fontSize: '66px', color: '#1d1d1f', fontWeight: '640' }); return n; });
      const where = el(root, 'div.note', ADDRESS);
      Object.assign(where.style, { top: '1445px', fontSize: '62px', color: '#0062c4', fontWeight: '600' });
      const wide = once(() => word.offsetWidth);
      cue(20, 0, 'drop');
      for (let i = 0; i < 3; i++) cue(20, 2 + i * 0.5, 'tap', { gain: 0.9 });
      cue(20, 3.5, 'hit', { gain: 0.6 });
      return (t) => {
        pose(tile, { x: W / 2 - L / 2, y: 400, s: pop(t + 0.03, 2.2, 9) });
        pose(word, { x: W / 2 - wide() / 2, y: (1 - out(seg(t, 0.2, 0.7))) * 80, o: seg(t, 0.2, 0.4) });
        pose(name, { y: (1 - out(seg(t, 0.95, 1.4))) * 50, o: seg(t, 0.95, 1.15) });
        free.forEach((n, i) => { const u = t - 2 - i * 0.5; pose(n, { y: (1 - out(seg(u, 0, 0.4))) * 50, o: seg(u, 0, 0.16) }); });
        pose(where, { y: (1 - out(seg(t, 3.5, 3.95))) * 50, o: seg(t, 3.5, 3.7) });
      };
    },
  };

  return { size: SIZE, long: 26, scenes: [ask, mark, ink, seal, back, finale], cues, music: tune };
}
