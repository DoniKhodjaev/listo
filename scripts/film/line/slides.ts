// Вторые и третьи кадры записей: та же линия, но уже в настоящей программе. Она ныряет под окно, выходит из-за края и обводит нужное место.
import { Group, PlaneGeometry, Vector3 } from 'three';
import { setLang } from '@/i18n';
import { TOOLS } from '@/tools/registry';
import { GROUPS } from '@/tools/types';
import { Clip } from '../kit';
import { ADDRESS } from '../pc';
import { READS } from '../story/scan';
import { drawn, picture } from '../story/sheet';
import { Cards, leaf, Panel, tile } from '../story/things';
import { picto, TONE } from '../story/tools';
import { World, type Look, type V3 } from '../story/world';
import { CORD, DARK, FLOOR, title, type, WHITE, type G } from './board';
import { arc, curve, R, swirl, TILE, type Lang, type Name, type P } from './path';
import { lay, tube } from './tube';

const SAY = {
  ru: {
    sites: ['Один PDF.', 'Одна программа.'], where: ['В браузере и на компьютере:', 'Windows, macOS, Linux'], mark: ['Выделите строку.', 'Добавьте заметку.'], sign: ['Подпись и печать', 'прямо в договоре.'], finger: ['Или пальцем,', 'на телефоне.'],
    typo: ['Щёлкните по тексту', 'и печатайте.'], pages: ['Перетащите страницу', 'в другой файл.'], scan: ['Читает 50 языков.'], tongue: ['Вёрстка остаётся', 'на месте.'], offline: ['Файл остаётся', 'у вас.'],
    free: ['Без регистрации.', 'Без рекламы.', 'Без водяных знаков.', 'Без дневных лимитов.'], code: 'Код открыт, лицензия MIT',
  },
  en: {
    sites: ['One PDF.', 'One app.'], where: ['In your browser and on', 'Windows, macOS, Linux'], mark: ['Highlight a line.', 'Add a note.'], sign: ['Signature and seal,', 'right on the page.'], finger: ['Or with a finger,', 'on your phone.'],
    typo: ['Click the text', 'and type.'], pages: ['Drag a page', 'into another file.'], scan: ['Reads 50 languages.'], tongue: ['The layout', 'stays in place.'], offline: ['Your file', 'stays with you.'],
    free: ['No sign-up.', 'No ads.', 'No watermarks.', 'No daily limits.'], code: 'Open source, MIT license',
  },
} as const;

const at = (x: number, y: number, high = 0): Vector3 => new Vector3((x - TILE[0] / 2) / 100, high / 100, (y - TILE[1] / 2) / 100);
const spot = (x: number, y: number, high = 0): V3 => at(x, y, high).toArray();
const FLAT = -Math.PI / 2;
/** Высота линии поверх окна */
const UP = 24;

interface Win { panel: Panel; k: number; left: number; top: number; right: number; bottom: number; at(x: number, y: number): [number, number] }
/** Место в точках окна: левый верхний и правый нижний угол */
type Spot = [x0: number, y0: number, x1: number, y1: number];

/** Линия приходит под окном, огибает его край и обводит место. side — с какой стороны от места она поднимается */
function lasso(from: P[], w: Win, s: Spot, edge: 'top' | 'bottom', side: 1 | -1): P[] {
  const [ax, ay] = w.at(s[0], s[1]);
  const [bx, by] = w.at(s[2], s[3]);
  const [cx, cy, rx, ry] = [(ax + bx) / 2, (ay + by) / 2, (bx - ax) / 2, (by - ay) / 2];
  const down = edge === 'bottom' ? 1 : -1;
  const e = down > 0 ? w.bottom : w.top;
  const [x, turn] = [cx + side * rx, e + down * 14];
  const [mid, r] = [x + side * 12, 12];
  // Полукруг за краем окна: первая половина ещё внизу, вторая уже наверху
  const [a0, a1, a2] = [side > 0 ? 0 : 180, down * 90, side > 0 ? 180 : 0];
  const half = (from: number, to: number, high: number) => arc(mid, turn, r, r, from, to, high);
  const first = side > 0 ? half(a0, a1, R) : half(180, down > 0 ? 90 : 270, R);
  const second = side > 0 ? half(a1, down * a2, UP) : half(down > 0 ? 90 : 270, down > 0 ? 0 : 360, UP);
  // Дальше почти круг, а хвост ложится крест-накрест
  const [b0, way] = [side > 0 ? 0 : 180, side * down > 0 ? -1 : 1];
  const ring = swirl(cx, cy, [rx, ry], [rx, ry], b0, b0 + way * 306, UP, 2.7);
  const last = ring[ring.length - 1];
  return [
    ...curve(...from, [mid + side * r, e - down * 34, R], [mid + side * r, e - down * 6, R], [mid + side * r, turn, R]), ...first, ...second,
    ...curve([x, turn, UP], [x, turn - down * 8, UP], [x, cy, UP]), ...ring,
    ...curve(last, [cx + side * (rx + 4), cy + down * ry * 0.6, UP], [cx + side * (rx + 19), cy + down * ry * 0.14, UP]),
  ];
}

interface Slide { of: Name; print(g: G): void; build?(): Promise<P[] | void> }

export async function slides(lang: Lang, size: [number, number], samples: number): Promise<Record<string, () => Promise<HTMLCanvasElement>>> {
  const T = SAY[lang];
  const ru = lang === 'ru';
  await setLang(lang);
  await Promise.all(['680', '640', '560', '500'].map((w) => document.fonts.load(`${w} 40px Inter`, 'Договор Contract')));
  const w3 = new World(size, samples);
  const head = (g: G, lines: readonly string[], color = DARK, px = 29.5) => {
    let s = px;
    do type(g, s -= 0.5); while (Math.max(...lines.map((l) => g.measureText(l).width)) > 262);
    title(g, lines, s, color, 20, 28);
  };
  const open = async (name: string, frame: (c: Clip) => number, view: [number, number, number, number], [left, top, wide]: [number, number, number], o: ConstructorParameters<typeof Panel>[3] = {}): Promise<Win> => {
    const clip = await Clip.open(`${name}-${lang}`);
    const high = (wide * view[3]) / view[2];
    const panel = new Panel(w3, clip, [wide / 100, high / 100], { radius: 0.07, glow: 0, ...o });
    panel.view = view;
    panel.hand = false;
    panel.group.position.set(...spot(left + wide / 2, top + high / 2, 15));
    panel.group.rotation.set(FLAT, 0, 0);
    await panel.load(frame(clip));
    const k = wide / view[2];
    return { panel, k, left, top, right: left + wide, bottom: top + high, at: (x, y) => [left + (x - view[0]) * k, top + (y - view[1]) * k] };
  };

  /* Перечень всех инструментов: три кадра по две колонки */
  type Row = { head?: string; name?: string; id?: string; group: string };
  const rows: Row[] = GROUPS.flatMap(([group, name]) => [{ head: name.split('||')[0], group } as Row, ...TOOLS.filter((x) => x.group === group).map((x): Row => ({ name: x.title, id: x.id, group }))]);
  const art = new Map(await Promise.all(TOOLS.map(async (x) => [x.id, await picto(x.id, '#ffffff', TONE[x.group])] as const)));
  const STEP = 17.9;
  const columns: Row[][] = [[]];
  const full = Math.ceil(rows.length / 6);
  for (const r of rows) {
    const now = columns[columns.length - 1];
    if (now.length >= full + 1 || (r.head && now.length >= full - 1)) columns.push([r]); else now.push(r);
  }
  const list = (part: number) => (g: G) => columns.slice(part * 2, part * 2 + 2).forEach((col, c) => col.forEach((r, i) => {
    const [x, y] = [18 + c * 138, 26 + i * STEP];
    g.textAlign = 'left';
    const fit = (text: string, px: number, weight: number, wide: number) => { let s = px; do type(g, s -= 0.2, weight, -0.022); while (g.measureText(text).width > wide); };
    if (r.head) { fit(r.head, 13, 680, 128); g.fillStyle = WHITE; g.fillText(r.head, x, y + 12.5); return; }
    g.fillStyle = TONE[r.group];
    g.beginPath();
    g.roundRect(x, y, 14, 14, 4);
    g.fill();
    g.drawImage(art.get(r.id!)!, x + 1.8, y + 1.8, 10.4, 10.4);
    fit(r.name!, 11.4, 500, 111);
    g.fillStyle = '#d4d4da';
    g.fillText(r.name!, x + 19, y + 11);
  }));

  const all: Record<string, Slide> = {
    'sites-2': {
      of: 'sites',
      print: (g) => title(g, T.sites, ru ? 32 : 40, WHITE),
      // Та же линия, но смотана ровно
      async build() {
        const [turnsN, r0, r1] = [5.6, 100, 24];
        return [...curve([20, 362], [90, 362], [158, 362]), ...swirl(158, 262, [r0, r0], [r1, r1], 90, 90 - 360 * turnsN)];
      },
    },
    'listo-2': {
      of: 'listo',
      print(g) {
        title(g, [ADDRESS], 37.5, WHITE);
        type(g, 16.5, 500, -0.02);
        g.fillStyle = '#a1a1a8';
        T.where.forEach((l, i) => g.fillText(l, 21, 84 + i * 21));
      },
      async build() {
        const w = await open('tools', () => 0, [310, 78, 660, 542], [16, 132, 268]);
        return lasso([[0, 232], [50, 234], [100, 262]], w, ru ? [441, 510, 664, 586] : [464, 510, 658, 586], 'bottom', -1);
      },
    },
    'mark-2': {
      of: 'mark',
      print: (g) => head(g, T.mark),
      async build() {
        const w = await open('marker', (c) => c.mark('typed') + 20, ru ? [186, 246, 580, 490] : [470, 236, 600, 490], [16, 120, 268]);
        return lasso([[0, 215], [40, 220], [90, 252]], w, ru ? [192, 490, 548, 726] : [628, 462, 1064, 704], 'bottom', ru ? 1 : -1);
      },
    },
    'sign-2': {
      of: 'sign',
      print: (g) => head(g, T.sign, DARK, 28),
      async build() {
        const w = await open('sign', (c) => c.length - 1, ru ? [138, 347, 560, 446] : [138, 196, 560, 446], [16, 126, 250]);
        return lasso([[284, 0], [284, 90], [280, 160], [236, 226], [150, 290]], w, ru ? [208, 526, 470, 750] : [208, 384, 470, 608], 'bottom', -1);
      },
    },
    'sign-3': {
      of: 'sign',
      print: (g) => head(g, T.finger),
      async build() {
        await open('phone-sign', (c) => c.mark('drawn') + 30, [0, 0, 390, 780], [82, 112, 136], { radius: 0.15, body: '#1d1d20', rim: 0.045, depth: 0.075 });
        return curve([284, 0], [284, 120], [276, 200], [230, 262], [150, 300], [80, 318], [36, 296], [26, 258], [44, 232], [62, 250], [52, 286], [30, 320], [22, 360]);
      },
    },
    'typo-2': {
      of: 'typo',
      print: (g) => head(g, T.typo),
      async build() {
        const w = await open('edit', (c) => c.mark('typed') + (ru ? 5 : 14), [236, 186, 470, ru ? 380 : 352], [16, 146, 268]);
        // Линия выходит сверху и концом касается исправленного слова
        const [x, y] = ru ? w.at(566, 235) : w.at(506, 237);
        return [
          ...curve([0, 272], [80, 270], [190, 240], [250, 196], [256, w.top + 20, R], [256, w.top - 14, R]), ...arc(243, w.top - 14, 13, 13, 0, -90, R), ...arc(243, w.top - 14, 13, 13, -90, -180, UP),
          ...curve([230, w.top - 14, UP], [230, w.top + 2, UP], [(x + 230) / 2 + 8, y - 11, UP], [x, y, UP - 1]),
        ];
      },
    },
    'pages-2': {
      of: 'pages',
      print: (g) => head(g, T.pages, WHITE),
      async build() {
        const w = await open('pages', (c) => c.mark('dropped') - 5, [18, 98, 440, 384], [16, 120, 268]);
        return lasso([[0, 205], [60, 214], [130, 262]], w, [176, 228, 300, 368], 'bottom', 1);
      },
    },
    'scan-2': {
      of: 'scan',
      print: (g) => head(g, T.scan, DARK, 34),
      async build() {
        const map = drawn(4000, 1300, (g) => {
          g.fillStyle = '#fff';
          g.fillRect(0, 0, 4000, 1300);
          g.fillStyle = DARK;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          READS.forEach((name, i) => {
            let px = 108;
            do g.font = `600 ${px -= 4}px Inter, 'Segoe UI', 'Nirmala UI', 'Leelawadee UI', 'Yu Gothic UI', 'Microsoft YaHei UI', 'Malgun Gothic', sans-serif`; while (g.measureText(name).width > 356);
            g.fillText(name, (i % 10) * 400 + 200, Math.floor(i / 10) * 260 + 134);
          });
        });
        const keys = new Cards(w3, READS.length, tile(0.5, 0.262, 0.055, 0.06, 0.012), { map, rough: 0.6, shine: 0.2 });
        // Свой язык стоит первым
        const order = ru ? READS : [READS[1], READS[0], ...READS.slice(2)];
        order.forEach((name, i) => { const k = READS.indexOf(name); keys.put(i, { at: spot(43 + (i % 5) * 53.6, 92 + Math.floor(i / 5) * 30.4, 4), turn: [FLAT, 0, 0], look: [(k % 10) / 10, 1 - (Math.floor(k / 10) + 1) / 5, 0.1, 0.2] }); });
        keys.flush();
        const [x, y, rx, ry] = [43, 92, 29.5, 18];
        return [...curve([0, 113, 14], [14, 111, 14], [30, y + ry, 14], [x, y + ry, 14]), ...swirl(x, y, [rx, ry], [rx, ry], 90, -196, 14, 3), ...curve([x - rx * 0.98, y + ry * 0.5, 14], [11, 112, 14], [7, 130, 14])];
      },
    },
    'tongue-2': {
      of: 'tongue',
      print: (g) => head(g, T.tongue),
      async build() {
        const [a, b] = await Promise.all([`/media/takes/paper-${lang}/page.png`, `/media/takes/tongue-${lang}/page.png`].map((u) => picture(u)));
        const [first, second] = [a, b].map((map) => { const c = new Cards(w3, 1, leaf(1.62, 2.291, 0.008), { map, rough: 0.9 }); return c; });
        first.put(0, { at: spot(98, 224, 3), turn: [FLAT, 0.06, 0] });
        second.put(0, { at: spot(206, 262, 9), turn: [FLAT, -0.03, 0] });
        first.flush();
        second.flush();
        return [...curve([0, 380], [70, 381], [200, 389], [270, 386], [291, 362], [292, 300], [290, 230, 16], [277, 194, 16], [271, 171, 16]), ...swirl(209, 171, [62, 19], [62, 19], 0, -306, 16, 2.7), ...curve([209 + 62 * 0.67, 171 + 19 * 0.86, 16], [276, 182, 16], [291, 170, 16])];
      },
    },
    'tools-2': { of: 'tools', print: list(0), build: async () => curve([0, 380], [150, 380], [300, 380]) },
    'tools-3': { of: 'tools', print: list(1), build: async () => curve([0, 380], [150, 380], [300, 380]) },
    'tools-4': { of: 'tools', print: list(2), build: async () => curve([0, 380], [150, 380], [222, 380], [262, 372], [274, 350], [256, 338], [240, 352], [254, 374], [282, 376]) },
    'offline-2': {
      of: 'offline',
      print: (g) => head(g, T.offline, WHITE, 36),
      async build() {
        const w = await open('compress', (c) => c.length - 1, [0, 46, 672, 560], [16, 128, 268], { body: '#3a3a40', glow: 0.5 });
        return lasso([[150, 240], [220, 262]], w, [-20, 214, 546, 580], 'bottom', 1);
      },
    },
    'free-2': {
      of: 'free',
      print(g) {
        title(g, T.free, ru ? 25.4 : 33);
        type(g, 15.5, 560, -0.02);
        g.fillStyle = DARK;
        g.fillText(T.code, 21, ru ? 164 : 188);
      },
      // Линия заканчивается галочкой: «listo» по-испански и есть «готово»
      build: async () => curve([0, 330], [34, 334], [62, 318], [78, 288], [92, 282], [106, 300], [126, 342], [136, 350], [146, 340], [186, 268], [236, 214], [262, 200]),
    },
  };

  const origin: V3 = [0, 0, 0];
  const high = 1540;
  const fov = (Math.atan(((size[1] / size[0]) * TILE[0]) / 2 / high) * 360) / Math.PI;
  const shown = new Map<string, Group>();
  return Object.fromEntries(Object.entries(all).map(([name, s]) => [name, async () => {
    if (!shown.has(name)) {
      const box = new Group();
      w3.scene.add(box);
      w3.box = box;
      const K = 5;
      const map = drawn(TILE[0] * K, TILE[1] * K, (g) => { g.fillStyle = FLOOR[s.of]; g.fillRect(0, 0, 1e4, 1e4); g.scale(K, K); s.print(g); });
      const floor = w3.mesh(new PlaneGeometry(TILE[0] / 100, TILE[1] / 100).rotateX(FLAT), { map, cut: true, defines: { FLOOR: 1 } });
      floor.position.set(...spot(TILE[0] / 2, TILE[1] / 2, 0.05));
      floor.renderOrder = -9;
      box.add(floor);
      const line = await s.build?.();
      if (line) box.add(w3.mesh(tube(lay(line, at).at), CORD));
      shown.set(name, box);
    }
    for (const [n, b] of shown) b.visible = n === name;
    const look: Look = { shot: { eye: [0, high / 100, 0], at: origin, fov }, light: { key: [-12, 24, -15], aim: origin, size: 4.4, power: 0.82, sky: 0.46 }, air: { back: FLOOR[s.of], far: 60, tint: 0.5 }, reach: 2.9 };
    w3.frame(0, () => look);
    return w3.canvas;
  }]));
}
