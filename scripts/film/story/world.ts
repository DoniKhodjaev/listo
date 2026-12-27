// Объёмный мир длинного ролика: студия с мягким светом.
// Кадр складывается из десятков проходов: в каждом чуть сдвинуты лампа, небо, объектив и время.
// Поэтому тени мягкие, фон размыт, а быстрое движение смазано, как у настоящей камеры.
import {
  AddEquation, Color, CustomBlending, DepthTexture, DoubleSide, FloatType, FrontSide, GLSL3, HalfFloatType, LessEqualCompare, LinearSRGBColorSpace,
  Matrix4, Mesh, NearestFilter, NoBlending, type Object3D, OneFactor, OrthographicCamera, PerspectiveCamera, PlaneGeometry, RawShaderMaterial, Scene, ShaderMaterial,
  Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget, type IUniform, type Side, type Texture,
} from 'three';

export type V3 = [number, number, number];
/** Одна единица мира — десять сантиметров: лист A4 занимает 2,1 × 2,97 */
export const A4: [number, number] = [2.1, 2.97];

export interface Shot {
  eye: V3;
  at: V3;
  /** Угол обзора по высоте, градусы */
  fov: number;
  /** Наклон камеры вбок, градусы */
  tilt?: number;
  /** Размытие: радиус объектива. 0 — резко всё */
  lens?: number;
  /** Что стоит в фокусе; если не сказано, то, на что смотрит камера */
  focus?: V3;
}
export interface Light {
  /** Лампа: где стоит, какого размера и насколько яркая */
  key?: V3;
  size?: number;
  power?: number;
  /** Свет со всех сторон сверху */
  sky?: number;
  /** Луч: углы в градусах, внутри которого светло и за которым темно. Без него лампа светит всюду */
  cone?: [number, number];
  /** Куда смотрит луч */
  aim?: V3;
}
export interface Air {
  /** Цвет пола и дали */
  back: string;
  /** Новый цвет растекается кругом от точки */
  flood?: { color: string; x: number; z: number; r: number };
  /** Где пол растворяется в фоне */
  far?: number;
  /** Насколько тёмными бывают тени на полу, от 0 до 1 */
  shade?: number;
  /** Насколько пол глянцевый: 0 — матовый, 0.2 — вещи слегка отражаются */
  mirror?: number;
  /** Насколько пол красит вещи своим цветом: на ярком полу белому нужно поменьше */
  tint?: number;
}
export interface Look {
  shot: Shot;
  light?: Light;
  air: Air;
  exposure?: number;
  /** Радиус вокруг точки, куда светит лампа, внутри которого считаются тени. Крупному плану нужен маленький */
  reach?: number;
}

const halton = (n: number, base: number) => { let [f, r] = [1, 0]; for (let i = n; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };
/** Равномерно по кругу */
const disc = (u: number, v: number): [number, number] => { const r = Math.sqrt(u); return [r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v)]; };

/** Гнуть лист: перегибы по очереди, каждый со своей линией, радиусом и углом. Та же функция есть в sheet.ts */
export const BEND = /* glsl */ `
uniform vec4 uRollA[4];
uniform float uRollB[4];
uniform vec4 uWave;
uniform vec4 uDrop;
vec3 roll(vec3 p, vec4 a, float angle) {
  vec2 n = vec2(cos(a.z), sin(a.z));
  float d = dot(p.xy - a.xy, n);
  if (d <= 0. || abs(angle) < 1e-4) return p;
  float s = sign(angle), full = abs(angle), r = a.w;
  float k = min(d / r, full);
  float rest = max(d - r * full, 0.);
  vec2 c = vec2(r * sin(k), s * r * (1. - cos(k))) + vec2(cos(k), s * sin(k)) * rest + vec2(-s * sin(k), cos(k)) * p.z;
  return vec3(p.xy + n * (c.x - d), c.y);
}
vec3 bend(vec3 p) {
  for (int i = 0; i < 4; i++) p = roll(p, uRollA[i], uRollB[i]);
  p.z += uWave.x * sin(uWave.y * p.y + uWave.w * p.x + uWave.z);
  // Круги от удара, как на воде
  if (uDrop.z > 0.) { float q = distance(p.xy, uDrop.xy); p.z += uDrop.z * (1. + sin(q * 12. - uDrop.w)) * exp(-q * 1.5) * smoothstep(0., .25, q) * smoothstep(uDrop.w / 12. + .5, uDrop.w / 12., q); }
  return p;
}`;

const VERTEX = /* glsl */ `
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 uSee;
uniform float uLift;
uniform float uFlip;
out vec3 vPos;
out vec3 vNor;
out vec2 vUv;
out vec3 vPaper;
out float vTint;
#ifdef BENDS
${BEND}
#endif
#ifdef LETTERS
in float letter;
uniform vec4 uMove[LETTERS];
uniform vec4 uTurn[LETTERS];
mat3 turn(vec3 a) {
  vec3 s = sin(a), c = cos(a);
  return mat3(c.y * c.z, c.y * s.z, -s.y, s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y, c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y);
}
in vec3 pivot;
#endif
#ifdef CARDS
in vec4 cardAt;
in vec4 cardTurn;
in vec4 cardLook;
in vec4 cardInk;
out vec4 vInk;
#endif
#ifdef CROP
uniform vec4 uCrop;
#endif
void main() {
  vec3 p = position, n = normal;
  vUv = uv;
  vTint = 1.;
#ifdef LETTERS
  int i = int(letter + .5);
  vec4 m = uMove[i], q = uTurn[i];
  mat3 r = turn(q.xyz);
  p = r * (vec3((p.xy - pivot.xy) * m.w, p.z * q.w)) + pivot + m.xyz;
  n = normalize(r * (n * vec3(1., 1., 1. / max(q.w, .02))));
#endif
#ifdef BENDS
  const float e = .002;
  vec3 o = bend(p), x = (bend(p + vec3(e, 0, 0)) - o) / e, y = (bend(p + vec3(0, e, 0)) - o) / e;
  n = normalize(x * n.x + y * n.y + normalize(cross(x, y)) * n.z);
  p = o;
#endif
  vPaper = position;
#ifdef CARDS
  // Карточка: место, поворот вокруг своих осей и размер
  vec3 s3 = sin(cardTurn.xyz), c3 = cos(cardTurn.xyz);
  mat3 rx = mat3(1, 0, 0, 0, c3.x, s3.x, 0, -s3.x, c3.x), ry = mat3(c3.y, 0, -s3.y, 0, 1, 0, s3.y, 0, c3.y), rz = mat3(c3.z, s3.z, 0, -s3.z, c3.z, 0, 0, 0, 1);
  mat3 rr = rz * ry * rx;
  p = rr * (p * vec3(cardTurn.w, 1., 1.) * cardAt.w) + cardAt.xyz;
  n = rr * n;
  vUv = cardLook.xy + uv * vec2(cardLook.z, cardLook.w);
  vInk = cardInk;
#endif
#ifdef CROP
  vUv = uCrop.xy + uv * uCrop.zw;
#endif
  vec4 w = modelMatrix * vec4(p, 1.);
  vPos = w.xyz;
  vNor = normalize(mat3(modelMatrix) * n);
  gl_Position = uSee * vec4(w.x, w.y * uFlip, w.z, 1.);
  gl_Position.z -= uLift * gl_Position.w;
}`;

const FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
in vec3 vPos;
in vec3 vNor;
in vec2 vUv;
in vec3 vPaper;
in float vTint;
#ifdef CARDS
in vec4 vInk;
#endif
uniform float uFlip;
uniform float uMirror;
uniform int uPass;
uniform vec3 uEye;
uniform vec3 uKey;
uniform vec3 uAim;
uniform vec4 uKeyLook;
uniform mat4 uKeySee;
uniform sampler2DShadow uKeyMap;
uniform vec3 uSky;
uniform float uSkyPower;
uniform mat4 uSkySee;
uniform sampler2DShadow uSkyMap;
uniform vec3 uBounce;
uniform vec3 uColor;
uniform vec3 uReverse;
uniform float uAlpha;
uniform float uRough;
uniform float uShine;
uniform float uGlow;
uniform vec3 uBack;
uniform vec3 uHaze;
uniform vec3 uFloodColor;
uniform vec4 uFlood;
uniform float uFar;
uniform float uShade;
#ifdef MAP
uniform sampler2D uMap;
#endif
#ifdef EXTRA
${'EXTRA_UNIFORMS'}
#endif
out vec4 color;

float seen(sampler2DShadow map, mat4 see, vec3 p, float bias) {
  vec4 q = see * vec4(p, 1.);
  vec3 c = q.xyz / q.w * .5 + .5;
  if (any(lessThan(c, vec3(0.))) || any(greaterThan(c, vec3(1.)))) return 1.;
  vec2 s = 1. / vec2(textureSize(map, 0));
  float z = c.z - bias, r = 0.;
  for (int x = -1; x <= 1; x += 2) for (int y = -1; y <= 1; y += 2) r += textureLod(map, vec3(c.xy + s * vec2(x, y) * .75, z), 0.);
  return r * .25;
}
// Студия, которая отражается в гладком: светлый верх, большое окно слева и тёмный низ
vec3 studio(vec3 d, float rough) {
  float up = smoothstep(-.4, 1., d.y);
  vec3 c = mix(vec3(.16), vec3(.72), up);
  vec2 w = vec2(dot(d, normalize(vec3(-.75, .1, .65))), d.y);
  float k = mix(.02, .5, rough);
  c += 1.6 * smoothstep(.72 - k, .72 + k, w.x) * smoothstep(-.15 - k, -.15 + k, w.y);
  c += .9 * smoothstep(.86 - k, .86 + k, d.y);
  return c;
}
void main() {
#ifdef BEAM
  // Столб света: чем толще слой воздуха, тем ярче, к полу и к краям гаснет
  if (uPass == 1 || uFlip < 0.) discard;
  float thick = abs(dot(normalize(vNor), normalize(uEye - vPos)));
  float high = clamp(vUv.y, 0., 1.);
  color = vec4(uColor * uAlpha * pow(thick, 2.2) * mix(.12, 1., high * high), 0.);
  return;
#endif
#ifdef HALO
  // Сияние вокруг яркого: считается на месте, поэтому без ступенек и без края
  if (uPass == 1) discard;
  float fade = max(0., 1. - length(vUv * 2. - 1.));
  color = vec4(uColor * uAlpha * fade * fade * fade, 0.);
  return;
#endif
#ifdef MAP
  vec4 tex = texture(uMap, vUv);
  float alpha = tex.a * uAlpha;
#else
  vec4 tex = vec4(1.);
  float alpha = uAlpha;
#endif
#ifdef ROUND
  // Скруглённый прямоугольник: углы срезаны по расстоянию
  vec2 q = abs(vPaper.xy) - ROUND.xy + ROUND.z;
  float edge = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - ROUND.z;
  if (edge > 0.) discard;
#endif
#ifdef CARDS
  alpha *= vInk.a;
#endif
  if (alpha < .004) discard;
#ifdef FLOOR
  if (uPass == 1) discard;
#endif
  if (uPass == 1) { if (alpha < .5) discard; color = vec4(1.); return; }
  vec3 view = normalize(uEye - vPos);
  bool front = gl_FrontFacing == (uFlip > 0.);
  vec3 n = normalize(vNor) * (front ? 1. : -1.);
#ifdef FLOOR
  n = vec3(0., 1., 0.);
#endif
  vec3 toKey = uKey - vPos;
  vec3 l = normalize(toKey);
  float cone = 1.;
  if (uKeyLook.w > 0.) cone = smoothstep(uKeyLook.w, uKeyLook.z, dot(-l, normalize(uAim - uKey)));
  float facing = dot(n, l);
  float key = facing > 0. ? seen(uKeyMap, uKeySee, vPos + n * .008, .0012) : 0.;
  float up = dot(n, uSky);
  float sky = up > 0. ? seen(uSkyMap, uSkySee, vPos + n * .014, .0025) : 0.;
#ifdef FLOOR
  // Пол без теней ровно того цвета, что и даль, поэтому горизонта не видно
  float d = length(vPos.xz - uFlood.xy);
  float wave = uFlood.z <= 0. ? 0. : 1. - smoothstep(uFlood.z - uFlood.w, uFlood.z, d);
  vec3 base = mix(uBack, uFloodColor, wave);
#ifdef MAP
  base = tex.rgb;
#endif
  float open = uKeyLook.x * cone + uSkyPower;
  float lit = uKeyLook.x * cone * key + uSkyPower * sky * 2. * up;
  float far = smoothstep(uFar * .55, uFar, length(vPos.xz - uAim.xz));
  float full = uKeyLook.w > 0. ? 1. : max(open, 1e-4);
  color = vec4(base * mix(mix(1., lit / full, uShade), uKeyLook.w > 0. ? uSkyPower : 1., far), 1.);
  // Сквозь глянцевый пол видны отражения, нарисованные до него
  float glossy = uMirror * (1. - far) * mix(.35, 1., pow(1. - max(view.y, 0.), 3.));
  color *= 1. - glossy;
  color.a = 1. - glossy;
  return;
#endif
#ifdef GLASS
  float edge = pow(1. - abs(dot(n, view)), 2.6);
  vec3 seenIn = studio(reflect(-view, n), .04) * (uSkyPower + uKeyLook.x * cone * .35);
  float glint = pow(max(dot(n, normalize(l + view)), 0.), 260.) * key * cone * uKeyLook.x * 2.5;
  float veil = clamp(uAlpha + edge * .45, 0., 1.);
  color = vec4(uColor * uAlpha * (uKeyLook.x * cone * key + uSkyPower) + seenIn * (.035 + .6 * edge) + glint, veil);
  return;
#endif
  vec3 body = tex.rgb * (front ? uColor : uReverse);
#ifdef CARDS
  body *= vInk.rgb;
#endif
#ifdef EXTRA
  extra(body, n, front);
#endif
  vec3 c = body * (uKeyLook.x * cone * key * max(facing, 0.) + uSkyPower * sky * 2. * max(up, 0.) + uBounce * (.55 - .45 * n.y));
  if (uShine > 0.) {
    vec3 h = normalize(l + view);
    float a = max(uRough * uRough, .002), nh = max(dot(n, h), 0.);
    float dd = nh * nh * (a * a - 1.) + 1.;
    float spec = a * a / (3.1416 * dd * dd);
    float rim = pow(1. - max(dot(n, view), 0.), 5.);
    vec3 r = reflect(-view, n);
    c += uShine * (spec * key * cone * uKeyLook.x * .22 * max(facing, 0.) + studio(r, uRough) * (.06 + .94 * rim) * (uSkyPower + .15));
  }
  c += body * uGlow;
  // Отражение гаснет с высотой
  if (uFlip < 0.) c = mix(c, uHaze, clamp(vPos.y * .45, 0., 1.));
  color = vec4(c * alpha, alpha);
}`;

export interface Paint {
  /** Картинка с ровными краями: рисуется как твёрдая вещь и отбрасывает тень */
  cut?: boolean;
  color?: string;
  /** Обратная сторона, если она другая */
  reverse?: string;
  map?: Texture;
  alpha?: number;
  /** Шероховатость: 0 — зеркало, 1 — бумага */
  rough?: number;
  /** Блеск */
  shine?: number;
  /** Светится сам: для экранов и лампочек */
  glow?: number;
  /** Чуть ближе к камере, чем есть: для надписей на листе */
  lift?: number;
  side?: Side;
  defines?: Record<string, string | number>;
  uniforms?: Record<string, IUniform>;
  /** Свой кусок шейдера: описание и функция extra(body, n, front) */
  extra?: string;
}

const lin = (hex: string) => new Color(hex);

export class World {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  /** Куда ставить новые вещи: у каждой сцены свой ящик, и видно только его */
  box: Object3D = this.scene;
  readonly canvas: HTMLCanvasElement;
  private key: WebGLRenderTarget;
  private sky: WebGLRenderTarget;
  private pass: WebGLRenderTarget;
  private sum: WebGLRenderTarget;
  private flat = new Scene();
  private eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private add: ShaderMaterial;
  private last: ShaderMaterial;
  private quad: Mesh;
  private lamp = new OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
  private cam = new PerspectiveCamera();
  /** Общее для всех материалов: свет, камера и тени */
  readonly shared: Record<string, IUniform>;
  readonly floor: Mesh;
  private reach = 5;

  constructor(readonly size: [number, number], public samples = 64) {
    const [w, h] = size;
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: `${w}px`, height: `${h}px` });
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.renderer.autoClear = false;
    const shadow = (n: number) => {
      const t = new WebGLRenderTarget(n, n, { depthBuffer: true, generateMipmaps: false });
      t.depthTexture = new DepthTexture(n, n, FloatType);
      t.depthTexture.compareFunction = LessEqualCompare;
      return t;
    };
    this.key = shadow(2048);
    this.sky = shadow(1024);
    this.pass = new WebGLRenderTarget(w, h, { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter });
    this.sum = new WebGLRenderTarget(w, h, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
    this.shared = {
      uPass: { value: 0 }, uSee: { value: new Matrix4() }, uEye: { value: new Vector3() }, uKey: { value: new Vector3() }, uAim: { value: new Vector3() }, uKeyLook: { value: new Vector4() },
      uKeySee: { value: new Matrix4() }, uKeyMap: { value: null }, uSky: { value: new Vector3() }, uSkyPower: { value: 0 }, uSkySee: { value: new Matrix4() }, uSkyMap: { value: null },
      uFlip: { value: 1 }, uMirror: { value: 0 }, uBounce: { value: new Color() }, uBack: { value: new Color() }, uHaze: { value: new Color() }, uFloodColor: { value: new Color() }, uFlood: { value: new Vector4() }, uFar: { value: 30 }, uShade: { value: 1 },
    };
    const full = (fragmentShader: string, uniforms: Record<string, IUniform>, more: object) => new ShaderMaterial({
      vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader, uniforms, depthTest: false, depthWrite: false, ...more,
    });
    this.add = full('uniform sampler2D map; uniform float k; varying vec2 at; void main() { gl_FragColor = vec4(min(texture2D(map, at).rgb, vec3(12.)) * k, k); }', { map: { value: this.pass.texture }, k: { value: 1 } },
      { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor });
    // Проявка: яркое не выгорает рывком, края чуть темнее, а зерно прячет ступеньки на плавных переходах
    this.last = full(`uniform sampler2D map; uniform float exposure, seed, edge; varying vec2 at;
      float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
      void main() {
        vec3 c = texture2D(map, at).rgb * exposure;
        vec2 q = at - .5;
        c *= 1. - edge * smoothstep(.2, .95, dot(q, q) * 2.4);
        vec3 over = max(c - .86, 0.);
        c = min(c, .86) + .14 * (1. - exp(-over / .14));
        c = mix(12.92 * c, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c));
        c += (grain(gl_FragCoord.xy) + grain(gl_FragCoord.yx + 7.) - 1.) * .9 / 255.;
        gl_FragColor = vec4(c, 1.);
      }`, { map: { value: this.sum.texture }, exposure: { value: 1 }, seed: { value: 0 }, edge: { value: 0.1 } }, { blending: NoBlending });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.add);
    this.quad.frustumCulled = false;
    this.flat.add(this.quad);
    this.floor = this.mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), { defines: { FLOOR: 1 } });
    Object.assign(this.floor.material, { transparent: true, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: 205, depthWrite: true });
    this.floor.renderOrder = -10;
    this.scene.add(this.floor);
  }

  paint({ cut = false, color = '#ffffff', reverse, map, alpha = 1, rough = 1, shine = 0, glow = 0, lift = 0, side = DoubleSide, defines = {}, uniforms = {}, extra }: Paint = {}): RawShaderMaterial {
    const solid = cut || (alpha === 1 && !map);
    return new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT.replace('#ifdef EXTRA\nEXTRA_UNIFORMS\n#endif', extra ?? ''),
      defines: { ...defines, ...(map && { MAP: 1 }), ...(extra && { EXTRA: 1 }) },
      uniforms: {
        ...this.shared, uColor: { value: lin(color) }, uReverse: { value: lin(reverse ?? color) }, uAlpha: { value: alpha }, uRough: { value: rough }, uShine: { value: shine }, uGlow: { value: glow }, uLift: { value: lift },
        ...(map && { uMap: { value: map } }), ...uniforms,
      },
      side,
      transparent: !solid,
      depthWrite: solid,
      ...(!solid && { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: 205 as never }),
    });
  }
  mesh(geometry: PlaneGeometry | import('three').BufferGeometry, paint: Paint | RawShaderMaterial): Mesh {
    const m = new Mesh(geometry, paint instanceof RawShaderMaterial ? paint : this.paint(paint));
    m.frustumCulled = false;
    return m;
  }

  /** Поставить лампу для теней: вид оттуда на то, что в кадре */
  private look(from: Vector3, at: Vector3, map: WebGLRenderTarget, see: Matrix4): void {
    const c = this.lamp;
    const r = this.reach;
    Object.assign(c, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: from.distanceTo(at) + r * 2.5 });
    c.updateProjectionMatrix();
    c.position.copy(from);
    c.up.set(Math.abs(from.x - at.x) + Math.abs(from.z - at.z) < 1e-3 ? 1 : 0, Math.abs(from.x - at.x) + Math.abs(from.z - at.z) < 1e-3 ? 0 : 1, 0);
    c.lookAt(at);
    c.updateMatrixWorld();
    see.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    this.shared.uSee.value.copy(see);
    this.shared.uPass.value = 1;
    // Карту, в которую рисуем, читать нельзя
    this.shared.uKeyMap.value = this.shared.uSkyMap.value = null;
    this.floor.visible = false;
    this.renderer.setRenderTarget(map);
    this.renderer.clear();
    this.renderer.render(this.scene, c);
    this.floor.visible = true;
    this.shared.uPass.value = 0;
  }

  /** Нарисовать кадр. pose расставляет всё в мире для своей доли кадра и говорит, откуда смотреть */
  frame(t: number, pose: (time: number) => Look, shutter = 1 / 125): void {
    const { renderer: g, shared: u, samples: N } = this;
    const [W, H] = this.size;
    g.setRenderTarget(this.sum);
    g.setClearColor(0, 0);
    g.clear();
    let exposure = 1;
    const [at, eye, key, aim, focus, right, up, dir] = Array.from({ length: 8 }, () => new Vector3());
    for (let i = 0; i < N; i++) {
      // Затвор открывается в начале кадра и закрывается до его середины: склейка не попадает внутрь кадра
      const time = t + ((i * 0.6180339887) % 1) * shutter;
      const { shot, light = {}, air, exposure: e = 1, reach = 5 } = pose(time);
      this.reach = reach;
      exposure = e;
      const { key: lamp = [-3.2, 6.5, 5.5], size = 1.5, power = 0.72, sky = 0.42, cone, aim: where } = light;
      at.set(...shot.at);
      eye.set(...shot.eye);
      focus.set(...(shot.focus ?? shot.at));
      aim.set(...(where ?? shot.at));
      // Лампа — светящийся круг: в каждом проходе светит другая его точка
      key.set(...lamp);
      dir.subVectors(aim, key).normalize();
      right.set(dir.z, 0, -dir.x).normalize();
      up.crossVectors(right, dir);
      const [a, b] = disc(halton(i + 1, 2), halton(i + 1, 3));
      key.addScaledVector(right, a * size).addScaledVector(up, b * size);
      (u.uKey.value as Vector3).copy(key);
      (u.uAim.value as Vector3).copy(aim);
      const rad = Math.PI / 180;
      (u.uKeyLook.value as Vector4).set(power, 0, cone ? Math.cos(cone[0] * rad) : 0, cone ? Math.cos(cone[1] * rad) : -1);
      this.look(key, aim, this.key, u.uKeySee.value);
      // Небо: каждый проход светит с другой стороны, вместе выходит ровный рассеянный свет
      const [h, f] = [halton(i + 1, 5), halton(i + 1, 7) * 2 * Math.PI];
      const s = Math.sqrt(1 - h * h);
      const ray = (u.uSky.value as Vector3).set(s * Math.cos(f), h, s * Math.sin(f));
      u.uSkyPower.value = sky;
      this.look(ray.clone().multiplyScalar(this.reach * 2).add(aim), aim, this.sky, u.uSkySee.value);
      u.uKeyMap.value = this.key.depthTexture;
      u.uSkyMap.value = this.sky.depthTexture;
      (u.uBack.value as Color).set(air.back);
      // Под лучом даль темнее пола: до неё достаёт только рассеянный свет
      const haze = (u.uHaze.value as Color).copy(u.uBack.value as Color).multiplyScalar(cone ? sky : 1);
      (u.uFloodColor.value as Color).set(air.flood?.color ?? air.back);
      (u.uFlood.value as Vector4).set(air.flood?.x ?? 0, air.flood?.z ?? 0, air.flood?.r ?? 0, 0.02 + (air.flood?.r ?? 0) * 0.04);
      u.uFar.value = air.far ?? 26;
      u.uShade.value = air.shade ?? 1;
      const mood = (u.uBounce.value as Color).copy(u.uBack.value as Color);
      if (air.flood && air.flood.r > 1) mood.lerp(u.uFloodColor.value as Color, Math.min(1, (air.flood.r - 1) / 4));
      mood.multiplyScalar(0.34 * Math.min(1, power * 0.6 + sky) * (air.tint ?? 1));
      // Камера: точка в фокусе остаётся на месте, остальное расплывается
      const c = this.cam;
      c.position.copy(eye);
      c.up.set(0, 1, 0);
      if (shot.tilt) c.up.set(Math.sin(shot.tilt * rad), Math.cos(shot.tilt * rad), 0);
      c.lookAt(at);
      c.updateMatrixWorld();
      const depth = -focus.applyMatrix4(c.matrixWorldInverse).z;
      const [near, far] = [0.05, 200];
      const top = near * Math.tan((shot.fov * rad) / 2);
      const side = (top * W) / H;
      const [lx, ly] = disc(halton(i + 1, 11), halton(i + 1, 13)).map((v) => v * (shot.lens ?? 0));
      const [jx, jy] = [((halton(i + 1, 2) * 7.3) % 1 - 0.5) * 2 * side / W, ((halton(i + 1, 3) * 5.7) % 1 - 0.5) * 2 * top / H];
      const [dx, dy] = [(-lx * near) / depth + jx, (-ly * near) / depth + jy];
      c.projectionMatrix.makePerspective(-side + dx, side + dx, top + dy, -top + dy, near, far);
      c.translateX(lx);
      c.translateY(ly);
      c.updateMatrixWorld();
      (u.uSee.value as Matrix4).multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
      (u.uEye.value as Vector3).copy(c.position);
      g.setRenderTarget(this.pass);
      g.setClearColor(haze, 1);
      g.clear();
      u.uMirror.value = air.mirror ?? 0;
      if (air.mirror) {
        // Сначала всё вверх ногами под полом, потом пол поверх, потом сами вещи
        u.uFlip.value = -1;
        this.floor.visible = false;
        g.render(this.scene, c);
        g.clearDepth();
        this.floor.visible = true;
        u.uFlip.value = 1;
      }
      g.render(this.scene, c);
      this.quad.material = this.add;
      this.add.uniforms.k.value = 1 / N;
      g.setRenderTarget(this.sum);
      g.render(this.flat, this.eye);
    }
    this.quad.material = this.last;
    this.last.uniforms.exposure.value = exposure;
    this.last.uniforms.seed.value = (t * 60) % 97;
    g.setRenderTarget(null);
    g.render(this.flat, this.eye);
  }
}

/** Поставить камеру так, чтобы прямоугольник w × h вокруг точки влез в кадр. Углы в градусах: слева направо и сверху вниз */
export function framed(size: [number, number], at: V3, [w, h]: [number, number], [yaw, pitch]: [number, number] = [0, 0], more: Partial<Shot> = {}): Shot {
  const fov = more.fov ?? 24;
  const half = Math.tan((fov * Math.PI) / 360);
  const far = Math.max(h / 2 / half, w / 2 / (half * (size[0] / size[1])));
  const [a, b] = [(yaw * Math.PI) / 180, (pitch * Math.PI) / 180];
  return { at, eye: [at[0] + far * Math.sin(a) * Math.cos(b), at[1] + far * Math.sin(b), at[2] + far * Math.cos(a) * Math.cos(b)], fov, ...more };
}
export { FrontSide, Vector2 };
