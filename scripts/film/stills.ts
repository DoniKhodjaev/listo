// Картинки из тех же сцен: обложки роликов, записи для Instagram и значок страницы.
// Каждая картинка, как и в ролике, сама делает то, о чём говорит надпись.
import { strokeOutline } from '@/core/shapes';
import { SIGNATURES } from '../shots/signature';
import { Clip, dice, el, logo, mark, pose, Screen, svg, Words, type Camera } from './kit';
import { ADDRESS, NAGS, noise } from './pc';

type Lang = 'ru' | 'en';
type Size = [number, number];
export interface Still { size: Size; draw(root: HTMLElement): unknown }

const POST: Size = [1080, 1350];
const INK = '#1f2a7a';

const TEXT = {
  ru: {
    one: ['Один PDF.', 'Пять сайтов.'], app: 'Одна программа для PDF',
    marker: ['Читайте', 'с маркером'], sign: ['Подпишите', 'и поставьте печать'],
    fix: ['Исправьте', 'опечтаку'], wrong: [4, 6], scan: ['Превратите', 'скан в текст'],
    pages: ['Соберите', 'страницы', 'из разных', 'файлов'],
    tools: 'инструментов', off: ['Интернет выключен.', 'Listo работает.'],
    free: ['Бесплатно.', 'Без', 'регистрации.'], where: 'Браузер, Windows, macOS, Linux',
    cover: ['Одна', 'программа', 'для PDF'], finger: ['Подпишите PDF', 'пальцем'],
  },
  en: {
    one: ['One PDF.', 'Five websites.'], app: 'One app for everything PDF',
    marker: ['Read with a', 'highlighter'], sign: ['Sign it', 'and stamp it'],
    fix: ['Fix the', 'tpyo'], wrong: [1, 3], scan: ['Turn a scan', 'into text'],
    pages: ['Combine', 'pages', 'from any', 'files'],
    tools: 'tools', off: ['The internet is off.', 'Listo still works.'],
    free: ['Free.', 'No sign-up.'], where: 'Browser, Windows, macOS, Linux',
    cover: ['One app', 'for everything', 'PDF'], finger: ['Sign a PDF', 'with your finger'],
  },
} as const;

const inside = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };

export async function stills(lang: Lang): Promise<Record<string, Still>> {
  const T = TEXT[lang];
  const ru = lang === 'ru';
  const open = (name: string) => Clip.open(`${name}-${lang}`);
  const [marker, sign, edit, pages, tools, compress, phone] = await Promise.all(['marker', 'sign', 'edit', 'pages', 'tools', 'compress', 'phone-sign'].map(open));
  const art = `/media/takes/art-${lang}/`;
  const spot = (c: Clip, name: string, dx = 0, dy = 0): [number, number] => { const f = c.take.frames[Math.min(c.length - 1, c.mark(name))]; return [f[1] + dx, f[2] + dy]; };

  const paint = (root: HTMLElement, color: string, ink = '#1d1d1f') => Object.assign(root.style, { background: color, color: ink });
  const say = (root: HTMLElement, lines: readonly string[], top: number, size: number) => {
    const w = new Words(root, [...lines]);
    Object.assign(w.box.style, { top: `${top}px`, fontSize: `${size}px`, translate: 'none' });
    w.rise(9);
    return w;
  };
  /** Кусок настоящей программы на листе */
  const panel = async (root: HTMLElement, clip: Clip, [x, y, w, h]: [number, number, number, number], frame: number, at: Camera, o: { hand?: number; radius?: number; finger?: boolean } = {}) => {
    const box = el(root, 'div.pane');
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${o.radius ?? 34}px` });
    const inner = el(box, 'div.pane-in');
    inner.style.borderRadius = 'inherit';
    await new Screen(inner, clip, { size: [w, h], radius: 0, finger: o.finger }).show(frame, at, undefined, o.hand ?? 0);
    return box;
  };
  const autograph = (root: HTMLElement, width: number) => svg(root, `<svg class="ink" viewBox="0 0 300 130" width="${width}" height="${(width * 130) / 300}"><g fill="${INK}">${SIGNATURES.anna.map((s) => `<path d="${strokeOutline(s as [number, number, number][], 3.4, false)}"/>`).join('')}</g></svg>`);
  const stamp = async (root: HTMLElement, S: number, x: number, y: number) => {
    const pic = el<HTMLImageElement>(root, 'img.seal');
    pic.src = `${art}seal.png`;
    Object.assign(pic.style, { width: `${S}px`, height: `${S}px`, mixBlendMode: 'multiply' });
    pose(pic, { x, y, r: -14 });
    await pic.decode();
  };
  const note = (root: HTMLElement, text: string, top: number, size: number, color = '') => { const n = el(root, 'div.note', text); Object.assign(n.style, { top: `${top}px`, fontSize: `${size}px`, ...(color ? { color } : {}) }); return n; };

  // Имя картинки станет именем файла. Записи пронумерованы в том порядке, в каком их выкладывают
  return {
    /** Чужие окна вокруг надписи */
    '1a-five-sites': {
      size: POST,
      draw(root) {
        paint(root, '#f5f5f7');
        const hues = ['#ff5a36', '#7a4dff', '#00a676', '#ff9f0a', '#e0245e', '#3a6df0'];
        const spots = [[205, 150, -5], [835, 120, 4], [530, 330, -2], [1010, 420, 6], [60, 430, -7], [180, 1010, 5], [900, 960, -4], [540, 1060, 2], [250, 1260, -3], [840, 1230, 4]];
        const roll = dice(4);
        spots.forEach(([x, y, r], i) => {
          const [title, text, act] = NAGS[lang][i % NAGS[lang].length];
          const card = el(root, 'div.nag');
          card.style.setProperty('--c', hues[(i * 5) % hues.length]);
          el(card, 'div.nag-top').innerHTML = '<i></i><i></i><i></i><b></b>';
          el(card, 'h3', title);
          if (text) el(card, 'p', text);
          if (act[0] === '%') el(card, 's').style.setProperty('--p', `${act.slice(1)}%`); else el(card, 'em', act);
          pose(card, { x, y, r: r + roll() - 0.5, s: 0.74 });
        });
        const plate = el(root, 'div.plate');
        Object.assign(plate.style, { top: '505px', height: '360px' });
        say(root, T.one, 500, ru ? 158 : 146);
      },
    },
    /** И одна программа вместо них */
    '1b-one-app': {
      size: POST,
      draw(root) {
        paint(root, '#f5f5f7');
        const L = 236;
        const tile = logo(root, L);
        const word = el(root, 'div.mark', 'Listo');
        Object.assign(word.style, { fontSize: '246px', left: '0', top: '0' });
        const wide = L + 46 + word.offsetWidth;
        pose(tile, { x: 540 - wide / 2, y: 470 });
        pose(word, { x: 540 - wide / 2 + L + 46, y: 470 + L / 2 - 131 });
        note(root, T.app, 780, 68);
      },
    },
    /** Маркер по надписи и по договору */
    '2-marker': {
      size: POST,
      async draw(root) {
        paint(root, '#fff');
        const swipe = el(root, 'div.swipe');
        const w = say(root, T.marker, 92, ru ? 178 : 172);
        const [a, b] = [inside(w.lines[1].firstElementChild!), inside(w.lines[1].lastElementChild!)];
        Object.assign(swipe.style, { left: `${a.x - 14}px`, top: `${a.y + a.h * 0.12}px`, width: `${b.x + b.w - a.x + 40}px`, height: `${a.h * 0.66}px`, transform: 'rotate(-0.7deg)' });
        await panel(root, marker, [60, 600, 960, 800], marker.mark('typed') + 20, ru ? [513, 472, 1.5] : [752, 463, 1.55]);
      },
    },
    /** Опечатка в слове «опечатка» */
    '3-typo': {
      size: POST,
      async draw(root) {
        paint(root, '#fff');
        const chosen = el(root, 'div.chosen');
        const w = say(root, T.fix, 92, ru ? 184 : 214);
        const node = w.words.at(-1)!.firstChild!;
        const edge = (n: number) => { const r = document.createRange(); r.setStart(node, n); r.setEnd(node, n); return r.getBoundingClientRect(); };
        const [p, q] = T.wrong.map(edge);
        const bar = { top: `${p.y + p.height * 0.1}px`, height: `${p.height * 0.86}px` };
        Object.assign(chosen.style, bar, { left: `${p.x}px`, width: `${q.x - p.x}px` });
        Object.assign(el(root, 'div.caret').style, bar, { left: `${q.x - 4}px` });
        await panel(root, edit, [60, 620, 960, 780], edit.mark('typed') + (ru ? 2 : 14), [492, 395, 1.9]);
      },
    },
    /** Слева уже текст, справа ещё скан */
    '4-scan': {
      size: POST,
      async draw(root) {
        const cut = 560;
        const half = (name: string) => { const h = el(root, `div.${name}`); Object.assign(h.style, { position: 'absolute', inset: '0', overflow: 'hidden' }); return h; };
        const [rough, clean] = [half('rough'), half('clean')];
        const paper = el(rough, 'div.paper');
        noise(paper);
        clean.style.background = '#fff';
        clean.style.clipPath = `inset(0 ${1080 - cut}px 0 0)`;
        for (const [side, name] of [[rough, 'raw'], [clean, 'clean']] as const) {
          const w = say(side, T.scan, 96, ru ? 158 : 172);
          const page = el(side, 'div.page-art');
          const pic = el<HTMLImageElement>(page, 'img.art');
          pic.src = `${art}${name}.webp`;
          await pic.decode();
          const PW = 900;
          Object.assign(page.style, { width: `${PW}px`, height: `${(PW * pic.naturalHeight) / pic.naturalWidth}px` });
          pose(page, { x: 90, y: 560 });
          if (side !== rough) continue;
          // Скан лежит криво и бледнее, поэтому у луча строки ломаются
          pose(page, { x: 96, y: 566, r: 1.5 });
          page.style.filter = 'blur(0.9px) brightness(0.93) contrast(0.86)';
          pose(w.box, { r: -1.2 });
          Object.assign(w.box.style, { filter: 'blur(2.4px)', color: '#3b3a38' });
        }
        Object.assign(el(root, 'div.beam').style, { top: '0', bottom: '0', left: `${cut - 5}px`, width: '10px', boxShadow: '0 0 60px 20px rgb(0 113 227 / 0.55)' });
      },
    },
    /** Слова на листах, а ниже те же листы в программе */
    '5-pages': {
      size: POST,
      async draw(root) {
        paint(root, '#f5f5f7');
        [[292, 236, -3], [782, 220, 2.2], [304, 530, 1.8], [776, 540, -2.4]].forEach(([x, y, r], i) => {
          const c = el(root, 'div.leaf-card', T.pages[i]);
          Object.assign(c.style, { left: '-232px', top: '-140px', width: '464px', height: '280px', fontSize: '92px', borderRadius: '10px', zIndex: String(4 - i) });
          pose(c, { x, y, r });
        });
        await panel(root, pages, [60, 790, 960, 620], pages.mark('dropped') - 4, [362, 330, 1.62], { hand: 1 });
      },
    },
    /** Свет погас, программа работает */
    '6-offline': {
      size: POST,
      async draw(root) {
        paint(root, '#000', '#fff');
        say(root, T.off, 116, ru ? 104 : 112);
        const knob = el(root, 'div.switch');
        Object.assign(knob.style, { width: '236px', height: '136px', left: '422px', top: '420px', background: '#3a3a3e' });
        Object.assign(el(knob, 'i').style, { width: '116px', height: '116px', left: '10px', top: '10px' });
        await panel(root, compress, [60, 650, 960, 760], compress.length - 1, [298, 372, 1.72]);
      },
    },
    /** Число и список, из которого оно взялось */
    '7-tools': {
      size: POST,
      async draw(root) {
        paint(root, '#f5f5f7');
        const count = el(root, 'div.count', '95');
        Object.assign(count.style, { left: '70px', top: '96px', fontSize: '560px' });
        Object.assign(el(root, 'div.mark', T.tools).style, { left: '92px', top: '590px', fontSize: ru ? '112px' : '150px', letterSpacing: '-0.045em' });
        // Кадр, где заняты все колонки
        await panel(root, tools, [60, 780, 960, 640], 150, [414, 316, 1.25]);
      },
    },
    '8-free': {
      size: POST,
      draw(root) {
        paint(root, '#0071e3', '#fff');
        const m = mark(root, 210);
        pose(m, { x: 58, y: 96 });
        const w = say(root, T.free, 470, ru ? 158 : 178);
        Object.assign(w.box.style, { textAlign: 'left', left: '88px' });
        const where = note(root, ADDRESS, 1090, 62, '#fff');
        const kinds = note(root, T.where, 1184, 46, '#fff');
        for (const n of [where, kinds]) Object.assign(n.style, { textAlign: 'left', left: '96px' });
        where.style.fontWeight = '640';
      },
    },
    /** Росчерк и печать прямо на словах */
    'story-sign': {
      size: POST,
      async draw(root) {
        paint(root, '#fff');
        const w = say(root, T.sign, ru ? 118 : 92, ru ? 112 : 172);
        const first = w.lines[0];
        if (ru) Object.assign(first.style, { fontSize: '176px', lineHeight: '1.1' });
        const r = inside(first.firstElementChild!);
        pose(autograph(root, 760), { x: r.x + (ru ? 60 : -10), y: r.y - 66, r: -4 });
        await stamp(root, 330, 716, ru ? 262 : 250);
        const [x, y] = spot(sign, 'stamped', 26, -48);
        await panel(root, sign, [60, 640, 960, 760], sign.length - 1, [x, y, 2.1]);
      },
    },
    /** Круг обрежет углы, поэтому значок без своей плитки */
    avatar: {
      size: [1080, 1080],
      draw(root) {
        root.style.background = 'linear-gradient(rgb(58 155 255), rgb(0 98 224))';
        pose(mark(root, 1080), { x: 0, y: 0 });
      },
    },
    'cover-pc': {
      size: [1920, 1080],
      async draw(root) {
        paint(root, '#f5f5f7');
        const L = 118;
        pose(logo(root, L), { x: 110, y: 130 });
        const word = el(root, 'div.mark', 'Listo');
        Object.assign(word.style, { fontSize: '124px', left: `${110 + L + 26}px`, top: `${130 + L / 2 - 66}px` });
        const w = say(root, T.cover, 400, ru ? 160 : 150);
        Object.assign(w.box.style, { textAlign: 'left', left: '104px' });
        const [x, y] = spot(sign, 'stamped', 60, -70);
        await panel(root, sign, [1030, 120, 1000, 1060], sign.length - 1, [x, y, 2.05]);
      },
    },
    /** В сетке профиля от обложки видна только середина: 1080 на 1440 */
    'cover-phone': {
      size: [1080, 1920],
      async draw(root) {
        paint(root, '#fff');
        const w = say(root, T.finger, 330, ru ? 134 : 132);
        const r = inside(w.lines[1]);
        pose(autograph(root, 720), { x: 250, y: r.y - 24, r: -5 });
        const wide = 700;
        // Сверху место под часы телефона
        const box = await panel(root, phone, [540 - wide / 2, 790, wide, 1300], phone.length - 1, [195, 1300 / 2 / (wide / 390) - 40, wide / 390], { radius: 92, finger: true });
        box.classList.add('phone');
      },
    },
  };
}
