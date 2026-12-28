// Вещи, которые стоят в кадре: ручка, маркер, печать, стекло, таблички, окно программы, знак Listo.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, DynamicDrawUsage, ExtrudeGeometry, Group, InstancedBufferAttribute, InstancedBufferGeometry, LatheGeometry, Mesh, PlaneGeometry, Shape, SplineCurve, Vector2, Vector3, Vector4,
  Texture, type IUniform, type RawShaderMaterial,
} from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, type Clip } from '../kit';
import { drawn, sharp } from './sheet';
import type { Paint, V3, World } from './world';

export interface Place { at?: V3; turn?: V3; s?: number; hide?: boolean }
/** Поставить вещь на место */
export function place(o: Mesh | Group, { at = [0, 0, 0], turn = [0, 0, 0], s = 1, hide = false }: Place): void {
  o.visible = !hide;
  o.position.set(...at);
  o.rotation.order = 'YXZ';
  o.rotation.set(...turn);
  o.scale.setScalar(Math.max(s, 1e-4));
}
const group = (world: World, ...list: Mesh[]) => { const g = new Group(); g.add(...list); world.box.add(g); return g; };
/** Точёная вещь: радиусы по высоте. soft — провести через них плавную линию, а не ломаную */
const turned = (world: World, points: [number, number][], paint: Paint, soft = false) => {
  const line = points.map(([r, y]) => new Vector2(r, y));
  return world.mesh(toCreasedNormals(new LatheGeometry(soft ? new SplineCurve(line).getPoints(points.length * 9) : line, 72), 0.5), paint);
};

/** Прямоугольник со скруглёнными углами */
export function rounded(w: number, h: number, r: number): Shape {
  const s = new Shape();
  const [x, y] = [w / 2, h / 2];
  s.moveTo(-x + r, -y).lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0, false).lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2, false)
    .lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false).lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}
/** Плитка: скруглённая и с мягким краем. Лицо смотрит на +Z, z = 0 — середина толщины */
export function slab(w: number, h: number, r: number, depth: number, bevel = 0.01): BufferGeometry {
  const g = new ExtrudeGeometry(rounded(w, h, r), { depth: depth - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 4, curveSegments: 14 });
  g.translate(0, 0, -(depth - 2 * bevel) / 2);
  return toCreasedNormals(g, 0.6);
}

/** Ручка. Остриё в нуле, корпус идёт вверх */
export const pen = (world: World) => group(world,
  turned(world, [[0.0005, 0], [0.007, 0.012], [0.02, 0.09], [0.034, 0.17], [0.036, 0.19]], { color: '#c9ccd2', rough: 0.25, shine: 1 }),
  turned(world, [[0.036, 0.19], [0.045, 0.24], [0.047, 0.5], [0.047, 1.28], [0.045, 1.3]], { color: '#12337f', rough: 0.3, shine: 0.9 }),
  turned(world, [[0.045, 1.3], [0.05, 1.302], [0.05, 1.34], [0.045, 1.342]], { color: '#c9ccd2', rough: 0.25, shine: 1 }),
  turned(world, [[0.045, 1.342], [0.0445, 1.44], [0.041, 1.52], [0.03, 1.565], [0.0005, 1.578]], { color: '#c9ccd2', rough: 0.25, shine: 1 }, true),
);
/** Кончик маркера: скошенная лопатка шириной wide */
const nib = (wide: number) => {
  const s = new Shape();
  s.moveTo(-0.014, 0.002).lineTo(0.024, 0.012).lineTo(0.036, 0.12).lineTo(-0.034, 0.12);
  const g = new ExtrudeGeometry(s, { depth: wide - 0.012, steps: 1, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.006, bevelSegments: 3 }).translate(0, 0, 0.006 - wide / 2);
  // К корпусу лопатка сужается, иначе широкая торчит из него углами
  const p = g.getAttribute('position');
  const slim = Math.min(1, (wide > 0.06 ? 0.098 : 0.05) / wide);
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (1 + (slim - 1) * clamp((p.getY(i) - 0.03) / 0.07)));
  g.computeVertexNormals();
  return toCreasedNormals(g, 0.6);
};
/** Маркер со скошенным кончиком */
export const marker = (world: World, color = '#ffd60a', wide = 0.03) => group(world,
  world.mesh(nib(wide), { color: '#e8c400', rough: 0.9 }),
  // Гнездо шире лопатки, иначе её углы торчали бы наружу
  turned(world, wide > 0.06 ? [[0.058, 0.084], [0.064, 0.086], [0.067, 0.1], [0.071, 0.16], [0.08, 0.25], [0.082, 0.27]] : [[0.038, 0.095], [0.044, 0.13], [0.062, 0.2], [0.079, 0.255], [0.082, 0.27]], { color: '#2a2a2e', rough: 0.5, shine: 0.5 }, true),
  turned(world, [[0.082, 0.27], [0.0865, 0.276], [0.088, 0.29], [0.088, 0.6], [0.088, 1.16], [0.086, 1.21], [0.07, 1.24], [0.0005, 1.25]], { color, rough: 0.35, shine: 0.6 }, true),
);
/** Печать: низ в нуле. Диаметр оттиска 40 мм */
export const stamper = (world: World) => group(world,
  turned(world, [[0, 0], [0.2, 0], [0.2, 0.035]], { color: '#26307a', rough: 0.9 }),
  turned(world, [[0.2, 0.035], [0.221, 0.04], [0.226, 0.055], [0.226, 0.09], [0.224, 0.115], [0.212, 0.135], [0.17, 0.15], [0.11, 0.17], [0.075, 0.2], [0.057, 0.25]], { color: '#1a1a1d', rough: 0.22, shine: 1 }, true),
  turned(world, [[0.057, 0.25], [0.06, 0.256], [0.06, 0.282], [0.057, 0.288]], { color: '#c9ccd2', rough: 0.25, shine: 1 }),
  turned(world, [[0.055, 0.288], [0.054, 0.35], [0.07, 0.43], [0.108, 0.52], [0.138, 0.61], [0.14, 0.69], [0.112, 0.76], [0.06, 0.797], [0.0005, 0.806]], { color: '#1a1a1d', rough: 0.22, shine: 1 }, true),
);

/** Толстое стекло вокруг листа */
export const glass = (world: World, w: number, h: number, depth: number) => {
  const m = world.mesh(slab(w, h, 0.09, depth, 0.03), { color: '#dfe9ff', alpha: 0.07, rough: 0.05, shine: 1, defines: { GLASS: 1 } });
  m.renderOrder = 20;
  world.box.add(m);
  return m;
};

/** Столб света из лампы: вершина вверху */
export function beam(world: World, bottom: number, high: number, top = 0.25): Mesh {
  const m = world.mesh(new CylinderGeometry(top, bottom, high, 96, 1, true).translate(0, high / 2, 0), { color: '#ffffff', alpha: 0.05, defines: { BEAM: 1 } });
  m.renderOrder = 30;
  world.box.add(m);
  return m;
}

/** Табличка с рисунком на лице */
export function plate(world: World, [w, h, r, depth]: [number, number, number, number], px: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, paint: Paint = {}): Group {
  const [W, H] = [Math.round(w * px), Math.round(h * px)];
  const map = drawn(W, H, (g) => draw(g, W, H));
  const front = world.mesh(new PlaneGeometry(w, h).translate(0, 0, depth / 2 + 0.0015), { map, cut: true, defines: { ROUND: `vec3(${(w / 2).toFixed(5)}, ${(h / 2).toFixed(5)}, ${r.toFixed(5)})` }, ...paint });
  return group(world, world.mesh(slab(w, h, r, depth), { color: '#f4f4f7', rough: 0.5, shine: 0.25 }), front);
}

/* ---------- Окно программы ---------- */

/** Снятая сцена на тонкой панели. crop — какая часть окна видна, в точках окна */
export class Panel {
  readonly group: Group;
  private look: RawShaderMaterial;
  private map: Texture;
  private point?: Mesh;
  private touch?: Mesh;
  private crop = new Vector4(0, 1, 1, -1);
  private seen = -1;
  private spot: [number, number, number] = [0, 0, 0];
  view: [number, number, number, number];
  /** Показывать ли стрелку мыши */
  hand = true;
  constructor(world: World, readonly clip: Clip, readonly size: [number, number], { radius = 0.06, depth = 0.045, body = '#d9d9de', finger = false, glow = 0.12, rim = 0.006 } = {}) {
    const [w, h] = size;
    this.map = sharp(new Texture());
    this.map.flipY = false;
    const front = world.mesh(new PlaneGeometry(w, h).translate(0, 0, depth / 2 + 0.002), {
      map: this.map, cut: true, glow, rough: 0.12, shine: 0.1, defines: { CROP: 1, ROUND: `vec3(${(w / 2).toFixed(5)}, ${(h / 2).toFixed(5)}, ${radius.toFixed(5)})` }, uniforms: { uCrop: { value: this.crop } },
    });
    this.look = front.material as RawShaderMaterial;
    this.group = group(world, world.mesh(slab(w + rim * 2, h + rim * 2, radius + rim, depth), { color: body, rough: 0.3, shine: 0.8 }), front);
    this.view = [0, 0, ...clip.take.size];
    if (finger) {
      const map = drawn(128, 128, (g) => { g.fillStyle = 'rgb(30 32 40 / 0.42)'; g.beginPath(); g.arc(64, 64, 60, 0, 7); g.fill(); g.lineWidth = 5; g.strokeStyle = 'rgb(255 255 255 / 0.8)'; g.stroke(); });
      this.touch = world.mesh(new PlaneGeometry(1, 1), { map, lift: 0.0004, glow: 0.2 });
      this.touch.renderOrder = 5;
      this.group.add(this.touch);
    } else {
      const map = drawn(220, 300, (g) => { g.scale(12, 12); g.translate(2, 2); g.lineJoin = 'round'; const p = new Path2D('M0 0v17.2l4.1-3.9 2.7 6.3 2.9-1.2L7 12.2h5.6z'); g.strokeStyle = '#fff'; g.lineWidth = 2.6; g.stroke(p); g.fillStyle = '#000'; g.fill(p); });
      const k = 0.0105;
      this.point = world.mesh(new PlaneGeometry(220 / 12 * k, 300 / 12 * k).translate((110 / 12 - 2) * k, -(150 / 12 - 2) * k, 0), { map, cut: true, glow: 0.2 });
      this.group.add(this.point);
    }
  }
  /** Подгрузить снимок для этого кадра сцены */
  async load(frame: number): Promise<void> {
    const { frames, size: [W, H] } = this.clip.take;
    const f = clamp(frame, 0, frames.length - 1);
    const [a, b] = [frames[Math.floor(f)], frames[Math.min(frames.length - 1, Math.floor(f) + 1)]];
    const k = f - Math.floor(f);
    this.spot = [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3]];
    if (a[0] !== this.seen) {
      this.map.image = await this.clip.shot(a[0]) as never;
      this.map.needsUpdate = true;
      this.seen = a[0];
    }
    const [x, y, w, h] = this.view;
    // Картинка лежит в памяти верхом вниз, поэтому высоту считаем сверху
    this.crop.set(x / W, (y + h) / H, w / W, -h / H);
    const [px, py] = this.where(this.spot[0], this.spot[1]);
    if (this.touch) {
      this.touch.visible = this.spot[2] > 0.5;
      this.touch.position.set(px, py, 0.06);
      this.touch.scale.setScalar((this.size[0] / w) * 46);
    }
    if (!this.point) return;
    this.point.position.set(px, py, 0.07 - 0.035 * this.spot[2]);
    this.point.visible = this.hand && Math.abs(px) < this.size[0] / 2 && Math.abs(py) < this.size[1] / 2;
    this.point.scale.setScalar((this.size[0] / w) * 118 * (1 - 0.1 * this.spot[2]));
  }
  /** Показать готовую картинку вместо съёмки */
  show(picture: Texture): void {
    this.u.uMap.value = picture;
    this.crop.set(0, 0, 1, 1);
    for (const m of [this.point, this.touch]) if (m) m.visible = false;
  }
  /** Где на панели эта точка окна */
  where(px: number, py: number): [number, number] {
    const [x, y, w, h] = this.view;
    return [((px - x) / w - 0.5) * this.size[0], (0.5 - (py - y) / h) * this.size[1]];
  }
  get u(): Record<string, IUniform> { return this.look.uniforms; }
}

/* ---------- Много одинаковых листов ---------- */

export interface CardPose { at: V3; turn?: V3; s?: number; w?: number; look?: [u: number, v: number, w: number, h: number]; ink?: [number, number, number, number] }
export class Cards {
  readonly mesh: Mesh;
  private data: Record<'cardAt' | 'cardTurn' | 'cardLook' | 'cardInk', InstancedBufferAttribute>;
  private geometry: InstancedBufferGeometry;
  constructor(world: World, readonly n: number, shape: BufferGeometry, paint: Paint) {
    const g = this.geometry = new InstancedBufferGeometry();
    g.index = shape.index;
    for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, shape.getAttribute(k));
    this.data = Object.fromEntries(['cardAt', 'cardTurn', 'cardLook', 'cardInk'].map((k) => { const a = new InstancedBufferAttribute(new Float32Array(n * 4), 4); a.setUsage(DynamicDrawUsage); g.setAttribute(k, a); return [k, a]; })) as never;
    g.instanceCount = n;
    this.mesh = world.mesh(g, world.paint({ cut: true, ...paint, defines: { CARDS: 1, ...paint.defines } }));
    world.box.add(this.mesh);
  }
  put(i: number, { at, turn = [0, 0, 0], s = 1, w = 1, look = [0, 0, 1, 1], ink = [1, 1, 1, 1] }: CardPose): void {
    this.data.cardAt.setXYZW(i, at[0], at[1], at[2], s);
    this.data.cardTurn.setXYZW(i, turn[0], turn[1], turn[2], w);
    this.data.cardLook.setXYZW(i, ...look);
    this.data.cardInk.setXYZW(i, ...ink);
  }
  flush(count = this.n): void {
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    for (const a of Object.values(this.data)) a.needsUpdate = true;
  }
}
/** Плитка для Cards: картинка только на лице, а края берут белый угол своей клетки */
export function tile(w: number, h: number, r: number, depth: number, bevel = 0.012): BufferGeometry {
  const g = slab(w, h, r, depth, bevel);
  const [p, n, uv] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('uv') as BufferAttribute];
  for (let i = 0; i < p.count; i += 3) {
    const face = [0, 1, 2].every((k) => n.getZ(i + k) > 0.99);
    for (let k = i; k < i + 3; k++) uv.setXY(k, face ? p.getX(k) / w + 0.5 : 0.02, face ? p.getY(k) / h + 0.5 : 0.5);
  }
  return g;
}
/** Место плитки i в таблице: столбец и ряд. Неполный последний ряд встаёт посередине */
export function seat(i: number, n: number, cols: number): [col: number, row: number] {
  const [row, last] = [Math.floor(i / cols), Math.ceil(n / cols) - 1];
  return [(i % cols) + (row === last ? ((last + 1) * cols - n) / 2 : 0), row];
}
/** Одна картинка на все плитки, у каждой своя клетка. look(i) — где в картинке клетка плитки i */
export function atlas(n: number, [w, h]: [number, number], draw: (g: CanvasRenderingContext2D, i: number) => void): { map: Texture; look(i: number): [number, number, number, number] } {
  const [cols, rows] = [10, Math.ceil(n / 10)];
  const map = drawn(cols * w, rows * h, (g) => { for (let i = 0; i < n; i++) { g.save(); g.translate((i % cols) * w, Math.floor(i / cols) * h); draw(g, i); g.restore(); } });
  return { map, look: (i) => [(i % cols) / cols, 1 - (Math.floor(i / cols) + 1) / rows, 1 / cols, 1 / rows] };
}
/** Белые плитки с названиями языков, каждое своими буквами. px — кегль, длинное название мельче */
export async function names(list: string[], [w, h]: [number, number], px: number, ink: string): Promise<ReturnType<typeof atlas>> {
  // Каких букв нет в Inter, те возьмутся из системы, но сам он должен успеть загрузиться
  await document.fonts.load(`620 ${px}px Inter`, list.join(''));
  return atlas(list.length, [w, h], (g, i) => {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // Японский шрифт знает не все китайские знаки, и слово вышло бы из двух начертаний
    const east = /中/.test(list[i]) ? "'Microsoft YaHei UI'" : "'Yu Gothic UI'";
    let size = px + 4;
    do g.font = `620 ${size -= 4}px Inter, 'Segoe UI', 'Nirmala UI', 'Leelawadee UI', ${east}, 'Malgun Gothic', sans-serif`; while (g.measureText(list[i]).width > w * 0.86);
    g.fillText(list[i], w / 2, h * 0.52);
  });
}
/** Осколок стекла: клин с неровными краями */
export function shard(): BufferGeometry {
  const s = new Shape();
  s.moveTo(-0.5, -0.32).lineTo(0.42, -0.5).lineTo(0.5, 0.1).lineTo(-0.08, 0.5).lineTo(-0.02, -0.02);
  return new ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 }).translate(0, 0, -0.11);
}
/** Лист для стопки: коробка толщиной в волос. Рисунок только на лице, остальное берёт белый угол */
export function leaf(w: number, h: number, depth: number): BufferGeometry {
  const g = new BoxGeometry(w, h, depth);
  const uv = g.getAttribute('uv') as BufferAttribute;
  for (let i = 0; i < uv.count; i++) if (Math.floor(i / 4) !== 4) uv.setXY(i, 0.012, 0.008);
  return g;
}

/* ---------- Лента чернил ---------- */

/** Лента вдоль точек: сплюснутая трубка. Точки можно менять в каждом кадре */
export class Ribbon {
  readonly mesh: Mesh;
  private spot: BufferAttribute;
  private side: BufferAttribute;
  private readonly around = 8;
  constructor(world: World, readonly n: number, paint: Paint) {
    const g = new BufferGeometry();
    const a = this.around;
    this.spot = new BufferAttribute(new Float32Array(n * a * 3), 3);
    this.side = new BufferAttribute(new Float32Array(n * a * 3), 3);
    g.setAttribute('position', this.spot);
    g.setAttribute('normal', this.side);
    g.setAttribute('uv', new BufferAttribute(new Float32Array(n * a * 2), 2));
    const index: number[] = [];
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < a; k++) {
      const [p, q] = [i * a + k, i * a + ((k + 1) % a)];
      index.push(p, q, p + a, q, q + a, p + a);
    }
    g.setIndex(index);
    this.mesh = world.mesh(g, paint);
    world.box.add(this.mesh);
  }
  /** at — точки, wide — полуширина в каждой, up — куда смотрит плоская сторона (одна на всех или своя у каждой), thin — толщина относительно ширины */
  shape(at: Vector3[], wide: number[], up: Vector3 | Vector3[], thin = 0.5): void {
    const [dir, across, high] = [new Vector3(), new Vector3(), new Vector3()];
    const a = this.around;
    const [p, q] = [this.spot.array as Float32Array, this.side.array as Float32Array];
    for (let i = 0; i < this.n; i++) {
      const [prev, next] = [at[Math.max(0, i - 1)], at[Math.min(this.n - 1, i + 1)]];
      dir.subVectors(next, prev);
      if (dir.lengthSq() < 1e-12) dir.set(1, 0, 0);
      dir.normalize();
      across.crossVectors(Array.isArray(up) ? up[i] : up, dir);
      if (across.lengthSq() < 1e-6) across.set(0, 1, 0);
      across.normalize();
      high.crossVectors(dir, across);
      for (let k = 0; k < a; k++) {
        const w = (k / a) * Math.PI * 2;
        const [c, s] = [Math.cos(w), Math.sin(w)];
        const n = (i * a + k) * 3;
        for (let j = 0; j < 3; j++) {
          p[n + j] = at[i].getComponent(j) + (across.getComponent(j) * c + high.getComponent(j) * s * thin) * wide[i];
          q[n + j] = across.getComponent(j) * c * thin + high.getComponent(j) * s;
        }
        const l = Math.hypot(q[n], q[n + 1], q[n + 2]) || 1;
        q[n] /= l; q[n + 1] /= l; q[n + 2] /= l;
      }
    }
    this.spot.needsUpdate = this.side.needsUpdate = true;
  }
}

/* ---------- Знак ---------- */

/** Знак Listo: кольцо, у которого уголок листа загнут. Полувысота 1. corner: 0 — просто кольцо, 1 — знак */
export class Sign {
  readonly group: Group;
  private ring: BufferGeometry;
  private flap: Mesh;
  private readonly n = 256;
  constructor(world: World, paint: Paint, flap: Paint, private depth = 0.5) {
    this.ring = new BufferGeometry();
    const n = this.n;
    // Восемь колец вершин: у каждой грани свои, чтобы рёбра были чёткими
    this.ring.setAttribute('position', new BufferAttribute(new Float32Array((n + 1) * 8 * 3), 3));
    this.ring.setAttribute('normal', new BufferAttribute(new Float32Array((n + 1) * 8 * 3), 3));
    this.ring.setAttribute('uv', new BufferAttribute(new Float32Array((n + 1) * 8 * 2), 2));
    const index: number[] = [];
    for (let f = 0; f < 4; f++) for (let i = 0; i < n; i++) {
      const [p, q] = [f * 2 * (n + 1) + i, (f * 2 + 1) * (n + 1) + i];
      index.push(p, p + 1, q, p + 1, q + 1, q);
    }
    this.ring.setIndex(index);
    this.flap = world.mesh(new ExtrudeGeometry(Sign.corner(), { depth: 0.03, bevelEnabled: false, curveSegments: 10 }), flap);
    this.group = group(world, world.mesh(this.ring, paint), this.flap);
    this.shape(1);
  }
  private static corner(): Shape {
    // Отогнутый уголок, из того же рисунка, что и значок
    const s = new Shape();
    const f = (x: number, y: number): [number, number] => [(x - 16) / 10.2, (16 - y) / 10.2];
    s.moveTo(...f(20.3, 5.8));
    s.lineTo(...f(26.2, 11.7));
    s.lineTo(...f(22.1, 11.7));
    s.quadraticCurveTo(...f(20.3, 11.7), ...f(20.3, 9.9));
    return s;
  }
  /** Край листа в сторону угла a: четверть круга заменяет срезанный угол */
  private static rim(a: number): number {
    const [c, s] = [Math.cos(a), Math.sin(a)];
    if (c <= 0 || s <= 0) return 1;
    const cut = (10.2 + 4.3) / 10.2;
    return Math.min(1 / Math.max(c, s), cut / (c + s));
  }
  shape(corner: number, hole = 4.7 / 10.2, flap = corner): void {
    const { n, depth } = this;
    const [p, q] = [this.ring.getAttribute('position').array as Float32Array, this.ring.getAttribute('normal').array as Float32Array];
    const set = (row: number, i: number, x: number, y: number, z: number, nx: number, ny: number, nz: number) => { const k = (row * (n + 1) + i) * 3; p[k] = x; p[k + 1] = y; p[k + 2] = z; q[k] = nx; q[k + 1] = ny; q[k + 2] = nz; };
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const r = 1 + (Sign.rim(a) - 1) * corner;
      const d = 0.012;
      const [ra, rb] = [a - d, a + d].map((v) => 1 + (Sign.rim(v) - 1) * corner);
      const [tx, ty] = [Math.cos(a + d) * rb - Math.cos(a - d) * ra, Math.sin(a + d) * rb - Math.sin(a - d) * ra];
      const l = Math.hypot(tx, ty) || 1;
      const z = depth / 2;
      set(0, i, c * r, s * r, z, 0, 0, 1);
      set(1, i, c * hole, s * hole, z, 0, 0, 1);
      set(2, i, c * r, s * r, -z, ty / l, -tx / l, 0);
      set(3, i, c * r, s * r, z, ty / l, -tx / l, 0);
      set(4, i, c * hole, s * hole, z, -c, -s, 0);
      set(5, i, c * hole, s * hole, -z, -c, -s, 0);
      set(6, i, c * hole, s * hole, -z, 0, 0, -1);
      set(7, i, c * r, s * r, -z, 0, 0, -1);
    }
    this.ring.getAttribute('position').needsUpdate = this.ring.getAttribute('normal').needsUpdate = true;
    this.flap.position.z = depth / 2 + 0.002;
    this.flap.visible = flap > 0.01;
    // Уголок ложится, поворачиваясь вокруг линии сгиба
    const fold = new Vector3(1, -1, 0).normalize();
    this.flap.matrixAutoUpdate = false;
    const [ox, oy] = [(20.3 - 16) / 10.2, 1];
    this.flap.matrix.makeRotationAxis(fold, (1 - clamp(flap)) * -Math.PI * 0.75);
    this.flap.matrix.setPosition(0, 0, 0);
    const v = new Vector3(ox, oy, 0).applyMatrix4(this.flap.matrix);
    this.flap.matrix.setPosition(ox - v.x, oy - v.y, depth / 2 + 0.002 - v.z);
  }
}
