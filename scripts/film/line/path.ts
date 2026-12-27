// Одна линия через двенадцать записей Instagram. В каждой она становится чем-то новым: росчерком, скрепкой, лупой, нулём.
// Плитка сетки — 300 на 400 точек, начало в левом верхнем углу. Плитки идут в том порядке, в каком через них проходит линия.
export type Lang = 'ru' | 'en';
/** Точка и её высота над столом, если она важна */
export type P = [x: number, y: number, high?: number];

export const TILE: [number, number] = [300, 400];
/** Щель между записями в профиле */
export const GAP = 3;
/** Полутолщина линии */
export const R = 5.7;
export type Name = 'sites' | 'listo' | 'mark' | 'pages' | 'typo' | 'sign' | 'scan' | 'tongue' | 'tools' | 'film' | 'free' | 'offline';
/** Где плитка стоит в профиле: столбец и ряд. Первой выкладывают правую нижнюю, последней — левую верхнюю */
export const CELL: Record<Name, [number, number]> = {
  sites: [2, 3], listo: [1, 3], mark: [0, 3], pages: [0, 2], typo: [1, 2], sign: [2, 2], scan: [2, 1], tongue: [1, 1], tools: [0, 1], film: [0, 0], free: [1, 0], offline: [2, 0],
};
export const ORDER = Object.keys(CELL) as Name[];
/** Левый верхний угол плитки в общей картинке */
export const corner = (n: Name): [number, number] => [CELL[n][0] * (TILE[0] + GAP), CELL[n][1] * (TILE[1] + GAP)];

/** Плавная кривая через точки */
export function curve(...at: P[]): P[] {
  const out: P[] = [];
  const get = (i: number) => at[Math.max(0, Math.min(at.length - 1, i))];
  for (let i = 0; i < at.length - 1; i++) {
    const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    const gap = (p: P, q: P) => Math.max(1e-3, Math.sqrt(Math.hypot(q[0] - p[0], q[1] - p[1])));
    const [t1, t2, t3] = [gap(a, b), gap(b, c), gap(c, d)];
    const n = Math.max(2, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1])));
    for (let k = 0; k < n; k++) {
      const u = k / n;
      const p = [0, 1].map((j) => {
        const [A, B, C, D] = [a, b, c, d].map((v) => v[j] as number);
        const m1 = i ? t2 * ((B - A) / t1 - (C - A) / (t1 + t2) + (C - B) / t2) : C - B;
        const m2 = i < at.length - 2 ? t2 * ((C - B) / t2 - (D - B) / (t2 + t3) + (D - C) / t3) : C - B;
        return (2 * u ** 3 - 3 * u ** 2 + 1) * B + (u ** 3 - 2 * u ** 2 + u) * m1 + (3 * u ** 2 - 2 * u ** 3) * C + (u ** 3 - u ** 2) * m2;
      });
      out.push([p[0], p[1], b[2] == null || c[2] == null ? undefined : b[2] + (c[2] - b[2]) * u]);
    }
  }
  out.push(at[at.length - 1]);
  return out;
}
/** Прямые отрезки, а углы скруглены: у каждой точки свой радиус */
export function turns(...at: [x: number, y: number, r?: number, high?: number][]): P[] {
  const out: P[] = [[at[0][0], at[0][1], at[0][3]]];
  for (let i = 1; i < at.length; i++) {
    const [x, y, r = 0, high] = at[i];
    const next = at[i + 1];
    const [px, py] = out[out.length - 1];
    if (!next || !r) { out.push([x, y, high]); continue; }
    const [a, b] = [Math.atan2(py - y, px - x), Math.atan2(next[1] - y, next[0] - x)];
    let turn = b - a;
    while (turn > Math.PI) turn -= 2 * Math.PI;
    while (turn < -Math.PI) turn += 2 * Math.PI;
    const far = r / Math.tan(Math.abs(turn) / 2);
    const mid = a + turn / 2;
    const c = r / Math.sin(Math.abs(turn) / 2);
    const [cx, cy] = [x + Math.cos(mid) * c, y + Math.sin(mid) * c];
    const [from, to] = [Math.atan2(y + Math.sin(a) * far - cy, x + Math.cos(a) * far - cx), Math.atan2(y + Math.sin(b) * far - cy, x + Math.cos(b) * far - cx)];
    let arc = to - from;
    while (arc > Math.PI) arc -= 2 * Math.PI;
    while (arc < -Math.PI) arc += 2 * Math.PI;
    const n = Math.max(3, Math.ceil(Math.abs(arc) * r));
    for (let k = 0; k <= n; k++) out.push([cx + Math.cos(from + (arc * k) / n) * r, cy + Math.sin(from + (arc * k) / n) * r, high]);
  }
  return out;
}
/** Дуга эллипса: углы в градусах, ноль справа, дальше вниз */
export const arc = (x: number, y: number, rx: number, ry: number, from: number, to: number, high?: number): P[] => {
  const n = Math.ceil((Math.abs(to - from) * Math.PI) / 180 * Math.max(rx, ry));
  return Array.from({ length: n + 1 }, (_, k) => { const a = ((from + ((to - from) * k) / n) * Math.PI) / 180; return [x + Math.cos(a) * rx, y + Math.sin(a) * ry, high]; });
};

/** Витки, которые понемногу сужаются или расходятся. square — насколько круг похож на прямоугольник со скруглёнными углами: 2 — круг */
export const swirl = (x: number, y: number, [w1, h1]: [number, number], [w2, h2]: [number, number], from: number, to: number, high?: number, square = 2): P[] => {
  const n = Math.ceil((Math.abs(to - from) * Math.PI) / 180 * Math.max(w1, w2));
  const soft = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
  return Array.from({ length: n + 1 }, (_, i) => { const k = i / n; const a = ((from + (to - from) * k) * Math.PI) / 180; return [x + soft(Math.cos(a)) * (w1 + (w2 - w1) * k), y + soft(Math.sin(a)) * (h1 + (h2 - h1) * k), high]; });
};

/** Что зависит от языка: где в слове «опечтаку» стоят перепутанные буквы, как широк обведённый текст и с какой стороны ноль */
export interface Fit { swap: number; word: number; zero: number }

export function strokes(fit: Fit): Record<Name, P[]> {
  const knot: P[] = Array.from({ length: 170 }, (_, i) => {
    const k = i / 169;
    const a = k * Math.PI * 2;
    // Клубок: круги разного размера, у каждого свой наклон
    return [158 + 74 * Math.cos(a * 5 + 0.6) * (0.62 + 0.38 * Math.cos(a * 3 + 1.1)) + 16 * Math.cos(a * 2), 262 + 66 * Math.sin(a * 4 + 0.2) * (0.66 + 0.34 * Math.sin(a * 2 + 2)) + 12 * Math.sin(a * 7)];
  });
  return {
    sites: [...knot, ...curve(knot[knot.length - 1], [120, 214], [62, 236], [0, 232])],
    listo: curve(
      [300, 232], [286, 214], [270, 203], [257, 196], [250, 187], [237, 194], [229, 214], [236, 235], [250, 241], [264, 230], [267, 209], [259, 192], [247, 187], [234, 205], [226, 230], [214, 240], [204, 228], [201, 190], [203, 138], [209, 127], [212, 140],
      [201, 190], [188, 232], [174, 241], [152, 233], [147, 235], [158, 242], [172, 230], [171, 210], [162, 188], [160, 182], [154, 205], [141, 236], [129, 239], [122, 222], [123, 192], [119, 183], [114, 191], [104, 230],
      [92, 241], [74, 239], [50, 226], [34, 222], [26, 232], [37, 241], [50, 226], [56, 190], [54, 150], [53, 118], [63, 104], [74, 113], [69, 138], [50, 176], [26, 206], [0, 215],
    ),
    mark: [...curve([300, 215], [262, 215], [210, 214], [150, 212]), ...swirl(150, 150, [fit.word / 2 + 35, 62], [fit.word / 2 + 19, 46], 90, 540), ...curve([131 - fit.word / 2, 150], [135 - fit.word / 2, 112], [36, 62], [30, 26], [30, 0])],
    pages: [
      ...turns([30, 400, 0, R], [30, 300, 40, R], [112, 300, 40, R], [112, 104, 36, R], [184, 104, 36, 30], [184, 292, 24, 30], [136, 292, 24, 30], [136, 126, 12, 30], [160, 126, 12, R], [160, 205, 24, R], [300, 205, 0, R]),
    ],
    typo: curve([0, 205], [fit.swap * 0.3, 201], [fit.swap - 46, 202], [fit.swap - 18, 207], [fit.swap, 236], [fit.swap + 18, 266], [fit.swap + 58, 272], [272, 272], [300, 272]),
    sign: curve([0, 272], [34, 290], [66, 304], [92, 262], [118, 178], [130, 160], [136, 190], [142, 262], [146, 306], [128, 284], [104, 262], [126, 252], [156, 262], [168, 292], [176, 266], [186, 262], [193, 290], [202, 266], [212, 262], [219, 288], [230, 264], [240, 268], [246, 284], [262, 276], [280, 232], [284, 160], [284, 60], [284, 0]),
    scan: [...curve([284, 400], [283, 384], [262, 345], [214, 295]), ...arc(138, 235, 82, 82, 38, -307), ...curve([187, 300], [214, 328], [234, 350], [240, 366], [226, 379], [190, 380], [100, 380], [0, 380])],
    tongue: turns([300, 380], [222, 380, 30], [180, 306, 14], [34, 306, 40], [34, 112, 40], [266, 112, 40], [266, 306, 40], [214, 306, 14], [172, 380, 30], [0, 380]),
    tools: [
      ...turns([300, 380], [283, 380, 17], [283, 76, 20], [196, 76, 10], [189, 136, 6], [200, 134]),
      ...curve([200, 134], [222, 128], [246, 138], [258, 162], [254, 190], [236, 212], [208, 222], [170, 228], [130, 240], [88, 242], [62, 230], [70, 214], [98, 206], [124, 180], [134, 142], [133, 112]),
      ...curve([133, 112], [122, 88], [96, 76], [68, 88], [58, 116], [70, 144], [98, 152], [124, 136], [139, 104], [139, 72], [118, 48], [100, 26], [96, 0]),
    ],
    film: [...turns([96, 400, 0], [96, 118, 22], [250, 215, 20], [96, 312, 0], [84, 319.5]), ...curve([84, 319.5], [58, 340], [58, 366], [84, 373], [120, 360], [180, 338], [240, 330], [300, 330])],
    free: [...curve([0, 330], [Math.min(40, fit.zero - 60), 330], [fit.zero, 306]), ...arc(fit.zero, 222, 55, 84, 90, -270), ...curve([fit.zero, 306], [Math.max(210, fit.zero + 46), 330], [300, 330])],
    offline: curve([0, 330], [40, 332], [78, 350], [120, 352], [142, 322], [124, 292], [98, 310], [116, 342], [160, 330], [186, 284], [206, 244]),
  };
}
