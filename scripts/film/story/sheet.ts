// Бумажный лист: гнётся, сворачивается, на нём проступают текст, маркер, подпись и печать.
import { CanvasTexture, Color, DoubleSide, Euler, LinearFilter, LinearMipmapLinearFilter, Mesh, NoColorSpace, PlaneGeometry, Quaternion, SRGBColorSpace, Texture, Vector2, Vector3, Vector4, type IUniform, type RawShaderMaterial } from 'three';
import { A4, type Paint, type V3, type World } from './world';

/** Перегиб: прямая через точку, куда гнуть (угол её нормали), радиус трубки и угол. Плюс — к себе, минус — от себя */
export interface Fold { x?: number; y?: number; to?: number; radius?: number; turn: number }
export interface SheetPose {
  at?: V3;
  /** Повороты вокруг X, Y и Z, радианы */
  turn?: V3;
  /** Наклон поверх поворота, вокруг осей мира: вбок (Z) и вперёд (X) */
  tip?: [z: number, x: number];
  s?: number;
  folds?: Fold[];
  /** Волна по листу: размах, сколько волн по высоте, сдвиг, наклон гребня */
  wave?: [number, number, number, number?];
  /** Круги от удара: где, высота и насколько разошлись */
  drop?: [x: number, y: number, high: number, run: number];
  hide?: boolean;
}

export const sharp = <T extends Texture>(t: T, color = true): T => {
  t.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 16;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
};
export async function picture(url: string, color = true): Promise<Texture> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Нет картинки ${url}`);
  const bmp = await createImageBitmap(await r.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new Texture(bmp as never);
  t.flipY = false;
  return sharp(t, color);
}
export function drawn(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, color = true): CanvasTexture {
  const c = document.createElement('canvas');
  [c.width, c.height] = [w, h];
  draw(c.getContext('2d')!);
  return sharp(new CanvasTexture(c), color);
}

const [TIP, EULER] = [new Quaternion(), new Euler()];

export class Sheet {
  readonly mesh: Mesh;
  readonly u: Record<string, IUniform>;
  constructor(world: World, paint: Paint = {}, size: [number, number] = A4, parts: [number, number] = [84, 118]) {
    this.u = {
      uRollA: { value: Array.from({ length: 4 }, () => new Vector4(0, 0, 0, 1)) }, uRollB: { value: [0, 0, 0, 0] }, uWave: { value: new Vector4() }, uDrop: { value: new Vector4() }, ...paint.uniforms,
    };
    const { uniforms: _, defines, ...rest } = paint;
    this.mesh = world.mesh(new PlaneGeometry(...size, ...parts), world.paint({ color: '#ffffff', side: DoubleSide, ...rest, defines: { BENDS: 1, ...defines }, uniforms: this.u }));
    this.mesh.rotation.order = 'YXZ';
    world.box.add(this.mesh);
  }
  get look(): Record<string, IUniform> { return (this.mesh.material as RawShaderMaterial).uniforms; }
  pose({ at = [0, 0, 0], turn = [0, 0, 0], tip, s = 1, folds = [], wave, drop, hide = false }: SheetPose): void {
    const m = this.mesh;
    m.visible = !hide;
    if (hide) return;
    m.position.set(...at);
    m.rotation.set(...turn);
    if (tip) m.quaternion.premultiply(TIP.setFromEuler(EULER.set(tip[1], 0, tip[0])));
    m.scale.setScalar(s);
    m.updateMatrixWorld();
    const [a, b] = [this.u.uRollA.value as Vector4[], this.u.uRollB.value as number[]];
    for (let i = 0; i < 4; i++) {
      const f = folds[i];
      if (f) a[i].set(f.x ?? 0, f.y ?? 0, f.to ?? 0, f.radius ?? 0.2);
      b[i] = f?.turn ?? 0;
    }
    (this.u.uDrop.value as Vector4).set(...(drop ?? [0, 0, 0, 0]));
    (this.u.uWave.value as Vector4).set(wave?.[0] ?? 0, wave?.[1] ?? 0, wave?.[2] ?? 0, wave?.[3] ?? 0);
  }
}


/* ---------- Лист, на котором пишут ---------- */

/** Рамка на странице в долях её размера, от левого верхнего угла */
export type Box = [x: number, y: number, w: number, h: number];

const INK = /* glsl */ `
uniform float uPrint;
uniform vec4 uRow[4];
uniform vec4 uRowInk[4];
uniform sampler2D uPen;
uniform vec4 uPenAt[2];
uniform vec4 uPenInk[2];
uniform sampler2D uSeal;
uniform vec4 uSealAt;
uniform vec2 uSealLook;
uniform vec2 uPaper;
uniform vec4 uGone;
uniform vec3 uGoneLook;
uniform sampler2D uOther;
uniform float uSwap;
uniform float uWipe;
float rough(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  #define R(a) fract(sin(dot(a, vec2(127.1, 311.7))) * 43758.5453)
  return mix(mix(R(i), R(i + vec2(1, 0)), f.x), mix(R(i + vec2(0, 1)), R(i + vec2(1, 1)), f.x), f.y); }
void extra(inout vec3 body, vec3 n, bool front) {
  if (!front) return;
  vec2 p = vec2(vUv.x, 1. - vUv.y);
  if (uSwap > 0.) body = mix(body, texture(uOther, vUv).rgb, uSwap);
  // Другая картинка открывается сверху вниз, до этой высоты
  if (uWipe > -1.) body = mix(body, texture(uOther, vUv).rgb, smoothstep(uWipe + .002, uWipe - .002, p.y));
  // Слово, которое убрали: на его месте чистая бумага
  vec2 g = abs(p - uGone.xy - uGone.zw * .5) - uGone.zw * .5;
  if (max(g.x, g.y) < 0.) body = mix(body, vec3(1.), uGoneLook.x);
  // Текст проступает сверху вниз
  if (uPrint < 1.) { float line = floor(p.y * 46.) / 46.; float k = clamp((uPrint * 1.25 - line) * 9. - p.x, 0., 1.); body = mix(vec3(1.), body, k); }
  for (int i = 0; i < 4; i++) {
    vec4 r = uRow[i], ink = uRowInk[i];
    if (ink.a <= 0.) continue;
    float wob = (rough(vec2(p.x * 90., float(i) * 7.)) - .5) * .0016;
    float end = r.x + r.z * ink.a + (rough(vec2(p.y * 420., 3.)) - .5) * .006;
    float a = smoothstep(r.y + wob - .0004, r.y + wob + .0004, p.y) * smoothstep(r.y + r.w + wob + .0004, r.y + r.w + wob - .0004, p.y) * smoothstep(r.x - .0006, r.x + .0006, p.x) * smoothstep(end + .0006, end - .0006, p.x);
    a *= .93 + .07 * rough(vec2(p.x * 30., p.y * 900.));
    body *= mix(vec3(1.), ink.rgb, a);
  }
  for (int i = 0; i < 2; i++) {
    vec4 r = uPenAt[i], ink = uPenInk[i];
    if (ink.a <= 0.) continue;
    vec2 q = (p - r.xy) / r.zw;
    if (min(q.x, q.y) < 0. || max(q.x, q.y) > 1.) continue;
    vec2 s = texture(uPen, vec2(q.x, 1. - q.y)).rg;
    float when = s.g / max(s.r, .02);
    body = mix(body, ink.rgb, clamp(s.r * 1.25, 0., 1.) * smoothstep(ink.a + .003, ink.a - .003, when));
  }
  if (uSealLook.y > 0.) {
    vec2 q = (p - uSealAt.xy) * uPaper;
    float c = cos(uSealLook.x), s = sin(uSealLook.x);
    q = vec2(c * q.x - s * q.y, s * q.x + c * q.y) / uSealAt.zw + .5;
    if (min(q.x, q.y) > 0. && max(q.x, q.y) < 1.) { vec4 k = texture(uSeal, vec2(q.x, 1. - q.y)); body *= mix(vec3(1.), k.rgb, k.a * uSealLook.y); }
  }
}`;

const blank = () => drawn(2, 2, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 2, 2); });

export interface Inks { print?: number; rows?: { at: Box; color: string; go: number }[]; pens?: { at: Box; color: string; go: number }[]; seal?: { x: number; y: number; angle: number; go: number; size?: number }; gone?: { at: Box; go: number }; swap?: number; wipe?: number }

export class Page extends Sheet {
  readonly size: [number, number];
  constructor(world: World, o: { map: Texture; pen: Texture; seal: Texture; other?: Texture; parts?: [number, number]; size?: [number, number] }, paint: Paint = {}) {
    super(world, {
      map: o.map, cut: true, rough: 0.8, ...paint, extra: INK, uniforms: {
        uPaper: { value: new Vector2(...(o.size ?? A4)) }, uPrint: { value: 1 }, uRow: { value: Array.from({ length: 4 }, () => new Vector4()) }, uRowInk: { value: Array.from({ length: 4 }, () => new Vector4()) },
        uPen: { value: o.pen }, uPenAt: { value: [new Vector4(), new Vector4()] }, uPenInk: { value: [new Vector4(), new Vector4()] },
        uSeal: { value: o.seal }, uSealAt: { value: new Vector4() }, uSealLook: { value: new Vector2() }, uGone: { value: new Vector4() }, uGoneLook: { value: new Vector3() }, uOther: { value: o.other ?? blank() }, uSwap: { value: 0 }, uWipe: { value: -1 },
      },
    }, o.size ?? A4, o.parts);
    this.size = o.size ?? A4;
  }
  ink({ print = 1, rows = [], pens = [], seal, gone, swap = 0, wipe = -1 }: Inks): void {
    const u = this.u;
    const c = new Color();
    u.uPrint.value = print;
    u.uSwap.value = swap;
    u.uWipe.value = wipe;
    for (let i = 0; i < 4; i++) {
      const r = rows[i];
      if (r) { u.uRow.value[i].set(...r.at); c.set(r.color); }
      u.uRowInk.value[i].set(c.r, c.g, c.b, r?.go ?? 0);
    }
    for (let i = 0; i < 2; i++) {
      const r = pens[i];
      if (r) { u.uPenAt.value[i].set(...r.at); c.set(r.color); }
      u.uPenInk.value[i].set(c.r, c.g, c.b, r?.go ?? 0);
    }
    u.uSealLook.value.set(seal?.angle ?? 0, seal?.go ?? 0);
    if (seal) u.uSealAt.value.set(seal.x, seal.y, seal.size ?? 0.4, seal.size ?? 0.4);
    if (gone) u.uGone.value.set(...gone.at);
    u.uGoneLook.value.set(gone?.go ?? 0, 0, 0);
  }
  /** Где в мире эта точка страницы (в долях) и сколько над листом. Перегибы не считает */
  spot(x: number, y: number, up = 0): V3 {
    const v = new Vector3((x - 0.5) * this.size[0], (0.5 - y) * this.size[1], up);
    this.mesh.updateMatrixWorld();
    return v.applyMatrix4(this.mesh.matrixWorld).toArray();
  }
}
