// «95 инструментов»: разложенные страницы переворачиваются в плитки, плитки складываются в число, а под конец имена летят одно за другим.
import { TOOLS } from '@/tools/registry';
import { pictogramArt } from '@/ui/pictograms';
import { setLang } from '@/i18n';
import { both, Clip, line, mix, pop, seg, track } from '../kit';
import { WHITE } from './burst';
import { drawn } from './sheet';
import { above, cell, COUNT, deal, face, LEAF, ORANGE } from './stack';
import { between, enter, type Near, type Part } from './stage';
import { Cards, leaf, Panel, tile } from './things';
import { framed, type Look, type V3 } from './world';

const SAY = {
  ru: { tools: ['инструментов'], split: ['88 для PDF.', 'Ещё 7 для картинок.'] },
  en: { tools: ['tools'], split: ['88 for PDF.', '7 more for pictures.'] },
};
/** Цвета групп те же, что в программе: src/ui/tokens.css */
export const TONE: Record<string, string> = { pages: '#0a78f5', edit: '#e56a00', text: '#5856d6', make: '#1f9a46', export: '#0b8fa6', safe: '#5f6068', size: '#0a9a8c', forms: '#dd3355', image: '#a63fd1', flow: '#8a5cf0' };
/** 49 плиток в девятке и 46 в пятёрке */
const DIGITS = [
  ['.XXXX.', 'XXXXXX', 'XX..XX', 'XX..XX', 'XX..XX', 'XXXXXX', '.XXXXX', '....XX', 'XX..XX', 'XXXXXX', '.XXXX.'],
  ['XXXXXX', 'XXXXXX', 'XX....', 'XX....', 'XXXXXX', 'XXXXXX', '....XX', '....XX', 'XX..XX', 'XXXXXX', '.XXXX.'],
];
const STEP = 1.14;
const SPOTS = DIGITS.flatMap((rows, d) => rows.flatMap((row, y) => [...row].flatMap((c, x) => (c === 'X' ? [[(x + d * 7.4 - 6.2) * STEP, (y - 5) * STEP] as const] : []))));
/** Границы: число, окно, перечень */
const [WINDOW, ROLL] = [4, 8];
/** Чем дальше, тем чаще: по полсекунды, по четверти и по восьмой */
const NAMES = 'compress compare watermark redact to-excel read-aloud protect qr booklet ocr repair crop bookmarks poster mail-merge merge'.split(' ');
const TIMES = NAMES.map((_, i) => ROLL + (i < 4 ? i * 0.5 : i < 8 ? 2 + (i - 4) * 0.25 : 3 + (i - 8) * 0.125));

export const picto = (id: string, ink: string, paper: string) => new Promise<HTMLImageElement>((done, fail) => {
  const img = new Image();
  img.onload = () => done(img);
  img.onerror = fail;
  img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="512" height="512"><style>*{fill:none;stroke:${ink};stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round}.f{fill:${ink};stroke:none}.t{fill:${ink};stroke:none;font:700 12px Arial}.hole,.cut{fill:${paper};stroke:none}</style>${pictogramArt(id)}</svg>`)}`;
});

export const tools: Part = {
  from: 95, to: 107,
  async make(p) {
    const { world, size, by, lang, leaves } = p;
    await setLang(lang);
    if (TOOLS.length !== COUNT) throw new Error(`Инструментов ${TOOLS.length}, а листов ${COUNT}`);
    const order = deal(p);
    const at = Array.from({ length: COUNT }, (_, c) => order.indexOf(c));
    const pages = new Cards(world, COUNT, leaf(LEAF[0], LEAF[1], 0.005), { map: leaves, rough: 0.85 });
    const art = await Promise.all(TOOLS.map((x) => picto(x.id, '#ffffff', TONE[x.group])));
    const grid = drawn(2560, 2560, (g) => TOOLS.forEach((x, i) => {
      const [cx, cy] = [(i % 10) * 256, Math.floor(i / 10) * 256];
      g.fillStyle = TONE[x.group];
      g.fillRect(cx, cy, 256, 256);
      g.drawImage(art[i], cx + 40, cy + 40, 176, 176);
    }));
    const tiles = new Cards(world, COUNT, tile(1.02, 1.02, 0.27, 0.16, 0.02), { map: grid, rough: 0.4, shine: 0.3 });
    const look = (i: number): [number, number, number, number] => [(i % 10) / 10, 1 - (Math.floor(i / 10) + 1) / 10, 0.1, 0.1];
    // Каждая плитка идёт на своё место в числе: порядок слева направо, чтобы пути не путались
    const byX = (list: V3[] | (readonly [number, number])[]) => list.map((_, i) => i).sort((a, b) => list[a][0] - list[b][0] || list[a][list[a].length - 1] - list[b][list[b].length - 1]);
    const cells = Array.from({ length: COUNT }, (_, c) => cell(p, c));
    const [fromX, toX] = [byX(cells), byX(SPOTS)];
    const goal: (readonly [number, number])[] = [];
    fromX.forEach((c, n) => { goal[c] = SPOTS[toX[n]]; });

    /* Окно со списком */
    const clip = await Clip.open(`tools-${lang}`);
    const win = new Panel(world, clip, [3.2, 2]);
    const frame = (t: number) => track(t, [[WINDOW, clip.mark('go') - 22], [ROLL, clip.mark('end') - 22, line]]);
    const near: [number, Near][] = by<[number, Near][]>(
      [[WINDOW, [110, 380, 2150, -34, 9]], [5.5, [190, 392, 1900, -25, 7]], [6.3, [470, 480, 900, -10, 6]], [ROLL, [720, 520, 860, 12, 6]]],
      [[WINDOW, [470, 330, 1150, -30, 8]], [5.4, [470, 340, 1000, -20, 6]], [6.2, [430, 420, 520, -8, 5]], [ROLL, [760, 470, 520, 12, 5]]],
    );

    /* Перечень: белая плитка с цветным рисунком на студии того же цвета */
    const chosen = NAMES.map((id) => TOOLS.find((x) => x.id === id)!);
    const inks = await Promise.all(chosen.map((x) => picto(x.id, TONE[x.group], '#ffffff')));
    const sheet = drawn(2048, 2048, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 2048, 2048); inks.forEach((img, i) => g.drawImage(img, (i % 4) * 512 + 76, Math.floor(i / 4) * 512 + 76, 360, 360)); });
    const hero = new Cards(world, 1, tile(2, 2, 0.54, 0.34, 0.04), { map: sheet, rough: 0.35, shine: 0.35 });

    return {
      load: (t) => (t >= WINDOW && t < ROLL ? win.load(frame(t)) : Promise.resolve()),
      pose(t): Look {
        const [digits, open] = [t < WINDOW, t >= WINDOW && t < ROLL];
        win.group.visible = open;
        pages.mesh.visible = tiles.mesh.visible = digits;
        hero.mesh.visible = t >= ROLL;
        if (digits) {
          let left = 0;
          for (let c = 0; c < COUNT; c++) {
            const [x, , z] = cells[c];
            const when = 0.12 + Math.hypot(x, z) * by(0.075, 0.07);
            const a = Math.PI * both(seg(t, when, when + 0.5));
            const rise = Math.sin(a) * 0.95;
            const page = a < Math.PI / 2;
            if (page) left++;
            pages.put(c, { at: [x, 0.006 + rise, z], turn: [-Math.PI / 2 + a, 0, 0], s: page ? 1 : 0.0001, look: face(at[c]) });
            // Потом плитки перелетают на места в числе
            const [gx, gz] = goal[c];
            const go = 1.62 + ((x + 9) / 18) * 0.34;
            const k = both(seg(t, go, go + 0.85));
            const hop = Math.sin(k * Math.PI);
            const beat = Math.exp(-Math.max(0, t - 3 - ((gx + 8) / 16) * 0.3) * 7) * (t >= 3 + ((gx + 8) / 16) * 0.3 ? 1 : 0);
            tiles.put(c, { at: [mix(x, gx, k), 0.085 + (page ? 0 : rise) + hop * (0.8 + (c % 5) * 0.35) + beat * 0.3, mix(z, gz, k)], turn: [-Math.PI / 2 + a - Math.PI, hop * (c % 2 ? 1.5 : -1.5), 0], s: page ? 0.0001 : 1, look: look(c) });
          }
          pages.flush();
          pages.mesh.visible = left > 0;
          tiles.flush();
          const start = above(p, 1);
          const k = seg(t, 1.5, WINDOW);
          const end = framed(size, by<V3>([6.4, 0, 0.7], [0, 0, 2.4]), by([31.6 - 1.2 * k, 14], [18.6 - 0.8 * k, 20]), [mix(0, by(9, 6), both(k)), mix(84, 60, both(k))], { fov: 24 });
          return {
            shot: between(start, end, both(seg(t, 1.35, 2.75))), light: { power: 0.8, sky: 0.45, key: [-3.5, 9, 4.5] },
            air: { back: ORANGE, flood: { color: WHITE, x: 0, z: 0, r: Math.max(0, (t - 0.2) / 0.075) }, tint: 0.4, mirror: 0.08 * seg(t, 1.5, 2.5) }, reach: mix(10, by(15, 13), seg(t, 1.4, 2.6)),
          };
        }
        if (open) return { shot: enter(p, win, t - WINDOW, by(1.35, 1.5), track<number[]>(t, near) as Near), light: { power: 0.8, sky: 0.44, key: [-3.4, 6.5, 6] }, air: { back: WHITE, mirror: 0.12, far: 40 }, reach: 4.2 };
        const n = TIMES.filter((x) => t >= x).length - 1;
        const d = t - TIMES[n];
        const up = pop(d + 0.03, 3.2, 11);
        const whole = seg(t, ROLL, 12);
        hero.put(0, { at: [0, by(1.62, 1.9), 0], turn: [mix(0.25, -0.04, up), (n % 2 ? 1 : -1) * mix(1.1, 0.24, up) + (n % 2 ? -0.16 : 0.16) * d, 0], s: mix(0.7, 1, up), look: [(n % 4) / 4, 1 - (Math.floor(n / 4) + 1) / 4, 0.25, 0.25] });
        hero.flush();
        return {
          shot: framed(size, by<V3>([0, 0.98, 0], [0, 1.45, 0]), by([7.4 - 0.7 * whole, 4], [4 - 0.3 * whole, 6]), [0, 7], { fov: 26, lens: 0.02 }),
          light: { power: 0.8, sky: 0.45, key: [-3.4, 6.5, 6] }, air: { back: TONE[chosen[n].group], mirror: 0.16, tint: 0.35 }, reach: 4,
        };
      },
    };
  },
  cues() {
    return [
      { at: 0.1, what: 'flaps', long: 1.35, pitch: 60, gain: 0.55 }, { at: 1.6, what: 'whoosh', long: 0.8 }, { at: 2.05, what: 'flaps', long: 0.85, pitch: 40, gain: 0.5 },
      { at: 3, what: 'hit' }, { at: 3, what: 'flaps', long: 0.35, pitch: 14, gain: 0.35 },
      { at: WINDOW, what: 'slide' }, { at: 5.4, what: 'whoosh', long: 1.1, gain: 0.3 }, ...[5.8, 6.1, 6.4, 6.75, 7.15].map((at) => ({ at, what: 'click', gain: 0.35 })),
      ...TIMES.flatMap((at, i) => [{ at, what: 'pop', pitch: i % 12, gain: 0.8 }, { at, what: 'hit', gain: i < 4 ? 0.6 : 0.45 }]),
    ];
  },
  say({ lang, by }) {
    const s = SAY[lang];
    const names = NAMES.map((id) => TOOLS.find((x) => x.id === id)!.title);
    return [
      { from: 2.55, to: WINDOW, end: 'cut', text: s.tools, size: by(lang === 'ru' ? 110 : 210, lang === 'ru' ? 142 : 220), x: by(lang === 'ru' ? 0.575 : 0.6, 0.5), y: by(0.5, 0.71), align: by('left', 'center'), color: '#1d1d1f' },
      { from: WINDOW + 0.2, to: by(5.25, 5.4), text: s.split, size: by(72, 100), x: by(0.05, 0.08), y: by(0.5, 0.14), align: 'left', color: '#1d1d1f', weight: 660, step: 0.05 },
      { from: ROLL, to: 12, start: 'cut', end: 'cut', text: ['Сжать'], live: (t) => names[TIMES.filter((x) => t + ROLL >= x).length - 1], size: by(150, 104), y: by(0.83, 0.68), weight: 680 },
    ];
  },
};
