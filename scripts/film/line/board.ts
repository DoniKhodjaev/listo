// Двенадцать плиток и линия над ними в той же студии, что и длинный ролик: свет, тени и вещи настоящие.
import { BoxGeometry, CylinderGeometry, Group, Mesh, PlaneGeometry, SphereGeometry, Vector3 } from 'three';
import { TOOLS } from '@/tools/registry';
import { demands, face as nag } from '../story/demands';
import { drawn, picture } from '../story/sheet';
import { hold } from '../story/stage';
import { face as leafFace, LEAF } from '../story/stack';
import { Cards, leaf, marker, pen, slab, tile } from '../story/things';
import { picto, TONE } from '../story/tools';
import { World, type Look, type V3 } from '../story/world';
import { corner, ORDER, R, TILE, type Fit, type Lang, type Name } from './path';
import { run, tube, world as at, type Run } from './tube';

export const [INK, DARK, WHITE] = ['#1b6ef3', '#1d1d1f', '#ffffff'];
/** Из чего сделана линия */
export const CORD = { color: INK, rough: 0.24, shine: 0.95 };
export const FLOOR: Record<Name, string> = {
  sites: '#ff5a1f', listo: '#0a0a0c', mark: '#ffd60a', pages: '#ff5a1f', typo: '#bdf0d3', sign: '#dbe4ff', scan: '#c8c5bd', tongue: '#f3f3f6', tools: '#0a0a0c', film: '#e4e5eb', free: '#ffd60a', offline: '#0a0a0c',
};
const SAY = {
  ru: {
    sites: ['Один PDF.', 'Пять сайтов.'], listo: 'Одна программа для PDF', mark: 'Отметьте.', pages: ['Соберите.'], typo: ['Исправьте', 'опечт', 'аку.'], sign: ['Подпишите.'], line: 'Подпись', scan: ['Превратите', 'скан в текст.'],
    tongue: ['Переведите.'], words: ['合同', 'Vertrag', 'Contract', 'Договор'], tools: 'инструментов', film: ['История', 'одного листа'], free: ['Бесплатно.'], money: '₽', offline: ['Интернет', 'не нужен.'],
  },
  en: {
    sites: ['One PDF.', 'Five websites.'], listo: 'One app for everything PDF', mark: 'Mark it.', pages: ['Put it together.'], typo: ['Fix the', 'tp', 'yo.'], sign: ['Sign it.'], line: 'Signature', scan: ['Turn a scan', 'into text.'],
    tongue: ['Translate it.'], words: ['合同', 'Vertrag', 'Договор', 'Contract'], tools: 'tools', film: ['The story', 'of one sheet'], free: ['Free.'], money: '$', offline: ['No internet', 'needed.'],
  },
} as const;

export type G = CanvasRenderingContext2D;
export const type = (g: G, size: number, weight = 680, gap = -0.045) => { g.font = `${weight} ${size}px Inter`; g.letterSpacing = `${gap * size}px`; g.textBaseline = 'alphabetic'; };
/** Заголовок плитки: строки от верхнего левого угла */
export function title(g: G, lines: readonly string[], size: number, color = DARK, x = 20, y = 28): void {
  type(g, size);
  g.fillStyle = color;
  g.textAlign = 'left';
  lines.forEach((l, i) => g.fillText(l, x, y + size * 0.76 + i * size * 1.04));
}

export interface Board {
  world: World;
  line: Run;
  /** Показать только эту плитку или все сразу */
  only(name?: Name): void;
  /** Сколько линии уже видно, в точках от начала */
  grow(to: number): void;
  look(name: Name, high?: number): Look;
}

export async function board(lang: Lang, size: [number, number], samples: number): Promise<Board> {
  const T = SAY[lang];
  const ru = lang === 'ru';
  await Promise.all(['680', '560', '500'].map((w) => document.fonts.load(`${w} 40px Inter`, 'Договор Contract ₽$')));
  const w3 = new World(size, samples);
  const dir = `/media/takes/paper-${lang}`;
  const [raw, clean, seal, leaves] = await Promise.all([`/media/takes/art-${lang}/raw.webp`, `/media/takes/art-${lang}/clean.webp`, `/media/takes/art-${lang}/seal.png`].map(async (u) => createImageBitmap(await (await fetch(u)).blob())).concat([] as never)
    .concat([picture(`${dir}/leaves.webp`)] as never)) as unknown as [ImageBitmap, ImageBitmap, ImageBitmap, Awaited<ReturnType<typeof picture>>];

  /* Размеры слов решают, где пройдёт линия */
  const probe = document.createElement('canvas').getContext('2d')!;
  const wide = (text: string, px: number) => { type(probe, px); return probe.measureText(text).width; };
  const [MARK, TYPO, HOLE] = [ru ? 39 : 46, ru ? 47 : 64, 15];
  const half = wide(T.typo[1], TYPO);
  const fit: Fit = { word: wide(T.mark, MARK), swap: 20 + half + HOLE / 2, zero: ru ? 88 : 214 };
  const line = run(fit);

  /* Что напечатано на плитках */
  const lens = { x: 138, y: 235, r: 80 };
  const print: Record<Name, (g: G) => void> = {
    sites: (g) => title(g, T.sites, ru ? 40 : 36, WHITE),
    listo(g) { type(g, 21.5, 560, -0.02); g.fillStyle = '#a1a1a8'; g.textAlign = 'center'; g.fillText(T.listo, 150, 312); },
    mark(g) { type(g, MARK); g.fillStyle = DARK; g.textAlign = 'center'; g.fillText(T.mark, 149, 150 + MARK * 0.34); },
    pages: (g) => title(g, T.pages, ru ? 46 : 40, WHITE),
    typo(g) {
      title(g, [T.typo[0]], TYPO, DARK, 20, 152 - TYPO * 0.76);
      title(g, [T.typo[1]], TYPO, DARK, 20, 253 - TYPO * 0.76);
      title(g, [T.typo[2]], TYPO, DARK, 20 + half + HOLE, 253 - TYPO * 0.76);
    },
    sign(g) {
      title(g, T.sign, 44);
      g.fillStyle = '#8b97bd';
      g.fillRect(36, 311, 228, 1.4);
      type(g, 13, 500, -0.01);
      g.textAlign = 'left';
      g.fillText(T.line, 37, 327);
      g.save();
      g.translate(206, 322);
      g.rotate(-0.22);
      g.globalAlpha = 0.86;
      g.globalCompositeOperation = 'multiply';
      g.drawImage(seal, -45, -45, 90, 90);
      g.restore();
    },
    scan(g) {
      // Зерно и тень бумаги, на которой лежит криво отснятый лист
      g.save();
      g.translate(152, 262);
      g.rotate(0.05);
      g.shadowColor = 'rgb(0 0 0 / 0.35)';
      g.shadowBlur = 90;
      g.shadowOffsetY = 30;
      const PW = 292;
      const PH = (PW * raw.height) / raw.width;
      g.filter = 'blur(3px) contrast(0.82) brightness(0.93)';
      g.drawImage(raw, -PW / 2, -122, PW, PH);
      g.restore();
      title(g, T.scan, 40);
      // Под стеклом то же место, но чистое и крупнее
      g.save();
      g.beginPath();
      g.arc(lens.x, lens.y, lens.r, 0, 7);
      g.clip();
      g.fillStyle = '#fff';
      g.fillRect(0, 0, 300, 400);
      const zoom = ru ? 392 : 322;
      g.filter = 'contrast(1.5) brightness(0.94)';
      g.drawImage(clean, lens.x - zoom / 2, lens.y - zoom * 0.185, zoom, (zoom * clean.height) / clean.width);
      g.restore();
    },
    tongue(g) {
      title(g, T.tongue, ru ? 42 : 44);
      g.textAlign = 'left';
      T.words.forEach((x, i) => { type(g, 37, 660, i ? -0.04 : 0.02); g.fillStyle = i < 3 ? '#a9a9b2' : DARK; g.fillText(x, i ? 60 : 58, 165 + i * 40); });
    },
    tools(g) { type(g, ru ? 33 : 44); g.fillStyle = WHITE; g.textAlign = 'center'; g.fillText(T.tools, 152, ru ? 285 : 291); },
    film: (g) => title(g, T.film, ru ? 40 : 42),
    free(g) {
      title(g, T.free, 44);
      type(g, 186, 640, 0);
      g.textAlign = 'center';
      g.fillStyle = DARK;
      g.fillText(T.money, ru ? 222 : 83, 290);
    },
    offline: (g) => title(g, T.offline, ru ? 46 : 42, WHITE),
  };

  /* Плитки пола и вещи на них */
  const K = 5;
  const boxes = {} as Record<Name, Group>;
  const spot = (n: Name, x: number, y: number, high = 0): V3 => { const [cx, cy] = corner(n); return at(cx + x, cy + y, high).toArray(); };
  for (const n of ORDER) {
    const box = boxes[n] = new Group();
    w3.scene.add(box);
    const map = drawn(TILE[0] * K, TILE[1] * K, (g) => { g.fillStyle = FLOOR[n]; g.fillRect(0, 0, 1e4, 1e4); g.scale(K, K); print[n](g); });
    const floor = w3.mesh(new PlaneGeometry(TILE[0] / 100, TILE[1] / 100).rotateX(-Math.PI / 2), { map, cut: true, defines: { FLOOR: 1 } });
    floor.position.set(...spot(n, TILE[0] / 2, TILE[1] / 2, 0.05));
    floor.renderOrder = -9;
    box.add(floor);
  }
  const put = <M extends Mesh | Group>(n: Name, o: M): M => { boxes[n].add(o); return o; };
  const inside = (n: Name) => { w3.box = boxes[n]; };
  const [flat, turn] = [-Math.PI / 2, (deg: number) => (deg * Math.PI) / 180];

  // Чужие окна: на них лежит клубок, а верхнее прячет начало линии
  inside('sites');
  const nags = await demands(w3, lang);
  const pile: [number, number, number, number, number, number][] = [[80, 176, 14, 0, 0.62, 2], [226, 182, -9, 3, 0.6, 2], [78, 348, -12, 5, 0.64, 2], [236, 346, 11, 1, 0.62, 2]];
  pile.forEach(([x, y, r, k, s, h], i) => nags.put(i, { at: spot('sites', x, y, h), turn: [flat, turn(r), 0], s, look: nag(k, lang) }));
  nags.flush(pile.length);

  // Точка над «i» и перекладина у «t» — единственное, что линия рисует отдельно
  const paint = CORD;
  put('listo', w3.mesh(new SphereGeometry((R * 1.35) / 100, 40, 28), paint)).position.set(...spot('listo', 127, 158, R * 1.35));
  const bar = Array.from({ length: 44 }, (_, i) => { const k = i / 43; return at(...([corner('listo')[0] + 184 + 44 * k, corner('listo')[1] + 178 - 7 * k + 3 * Math.sin(k * 3.1)] as const), R + 11.6 * Math.sin(Math.min(1, k * 1.8, (1 - k) * 2.4) * (Math.PI / 2))); });
  put('listo', w3.mesh(tube(bar), paint));

  inside('mark');
  const m = marker(w3, '#1d1d20', 0.03);
  hold(m, spot('mark', 52, 338, 10), [0.95, 0.035, -0.31], 0.4, 1.75);

  inside('pages');
  const cards = new Cards(w3, 7, leaf(LEAF[0], LEAF[1], 0.006), { map: leaves, rough: 0.85 });
  const stack: [number, number, number, number][] = [[186, 262, 19, 10], [128, 268, -17, 5], [176, 270, 9, 30], [138, 272, -8, 3], [164, 268, 4, 21], [150, 270, -3, 8], [152, 268, 0.5, 94]];
  stack.forEach(([x, y, r, k], i) => cards.put(i, { at: spot('pages', x, y, 12.6 + i * 1.1), turn: [flat, turn(r), 0], s: 1.6, look: leafFace(k) }));
  cards.flush();

  inside('sign');
  const p = pen(w3);
  hold(p, spot('sign', 42, 384, 7), [0.96, 0.02, -0.12], 0, 1.35);

  // Стекло лупы и рукоятка
  inside('scan');
  const glass = put('scan', w3.mesh(new CylinderGeometry(0.78, 0.78, 0.05, 90), { color: '#eaf1ff', alpha: 0.05, rough: 0.05, shine: 1, defines: { GLASS: 1 } }));
  glass.position.set(...spot('scan', lens.x, lens.y, 6));
  glass.renderOrder = 20;

  inside('tools');
  const picks = 'merge pages-split sign stamp translate ocr compare watermark to-word to-excel compress protect redact forms booklet poster qr crop bookmarks read-aloud repair mail-merge to-pdf rotate numbers attachments pdfa'.split(' ');
  const chosen = [...picks.map((id) => TOOLS.find((x) => x.id === id)).filter((x) => x != null), ...TOOLS].filter((x, i, all) => all.indexOf(x) === i).slice(0, 27);
  const art = await Promise.all(chosen.map((x) => picto(x.id, '#ffffff', TONE[x.group])));
  const map = drawn(2048, 1024, (g) => chosen.forEach((x, i) => { const [cx, cy] = [(i % 8) * 256, Math.floor(i / 8) * 256]; g.fillStyle = TONE[x.group]; g.fillRect(cx, cy, 256, 256); g.drawImage(art[i], cx + 44, cy + 44, 168, 168); }));
  const tiles = new Cards(w3, chosen.length, tile(1, 1, 0.27, 0.22, 0.03), { map, rough: 0.4, shine: 0.35 });
  chosen.forEach((_, i) => tiles.put(i, { at: spot('tools', 34 + (i % 9) * 27.4, 320 + Math.floor(i / 9) * 27.4, 2.6), turn: [flat, 0, 0], s: 0.225, look: [(i % 8) / 8, 1 - (Math.floor(i / 8) + 1) / 4, 1 / 8, 1 / 4] }));
  tiles.flush();

  // Чистый лист, с которого начинается длинный ролик
  const blank = put('film', w3.mesh(new BoxGeometry(1.62, 2.29, 0.006), { color: '#ffffff', rough: 0.9 }));
  blank.position.set(...spot('film', 158, 236, 1.2));
  blank.rotation.set(flat, 0, turn(-7));

  // Штекер на конце провода: вынут из розетки
  const [tip, back] = [line.at[line.at.length - 1], line.at[line.at.length - 14]];
  const plug = put('offline', new Group());
  const add = (o: Mesh, x: number, y: number, z: number) => { o.position.set(x, y, z); plug.add(o); };
  // Вдоль провода смотрит ось Z штекера
  add(w3.mesh(slab(0.36, 0.2, 0.045, 0.5, 0.025), { color: '#e9ecf2', rough: 0.18, shine: 1 }), 0, 0, 0.33);
  add(w3.mesh(slab(0.24, 0.15, 0.05, 0.2, 0.03), { color: INK, rough: 0.4, shine: 0.6 }), 0, 0, 0.02);
  for (let i = 0; i < 8; i++) add(w3.mesh(new BoxGeometry(0.021, 0.012, 0.2), { color: '#e2ab35', rough: 0.25, shine: 1 }), (i - 3.5) * 0.038, 0.101, 0.46);
  add(w3.mesh(slab(0.13, 0.03, 0.012, 0.34, 0.008), { color: '#d5dae3', rough: 0.2, shine: 1 }), 0, 0.13, 0.2);
  plug.position.copy(tip);
  plug.position.y = 0.1;
  plug.lookAt(plug.position.clone().add(new Vector3().subVectors(tip, back).setY(0)));

  const cable = w3.mesh(tube(line.at), paint);
  w3.scene.add(cable);
  const rings = 18 * 6;
  return {
    world: w3, line,
    only(name) { for (const n of ORDER) boxes[n].visible = !name || n === name; },
    grow(to) { cable.geometry.setDrawRange(0, Math.max(0, Math.floor(to) + 14) * rings); },
    look(name, high = 1540) {
      const c = spot(name, TILE[0] / 2, TILE[1] / 2);
      const fov = (Math.atan(((size[1] / size[0]) * TILE[0]) / 2 / high) * 360) / Math.PI;
      return {
        shot: { eye: [c[0], high / 100, c[2]], at: c, fov }, light: { key: [c[0] - 12, 24, c[2] - 15], aim: c, size: 4.4, power: 0.82, sky: 0.46 },
        air: { back: FLOOR[name], far: 60, tint: 0.5 }, reach: 2.9,
      };
    },
  };
}
