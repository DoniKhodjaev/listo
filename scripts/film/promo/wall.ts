// Чужой сервер: стена из тысяч ячеек, в каждой чей-то документ, и один из них наш. Стену рисует видеокарта, поэтому она чёткая и вплотную, и издалека.
import { el } from '../kit';
import { PAGE, type Size } from './glass';

const VERTEX = '#version 300 es\nin vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }';
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 R; uniform float T, FAR, LIT, OWN; uniform vec2 AT, TURN; uniform sampler2D LEAVES, DEED;
out vec4 color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// Прямоугольник со скруглением: внутри меньше нуля
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
const vec2 CELL = vec2(1., 1.44);
const vec2 PAPER = vec2(.36, .465);
void main() {
  vec2 p = (gl_FragCoord.xy - .5 * R) / R.y;
  // Луч из камеры до стены: камера стоит напротив точки AT на расстоянии FAR и чуть повёрнута
  vec3 d = normalize(vec3(p, -1.35));
  float cy = cos(TURN.x), sy = sin(TURN.x), cx = cos(TURN.y), sx = sin(TURN.y);
  d = vec3(d.x, d.y * cx - d.z * sx, d.y * sx + d.z * cx);
  d = vec3(d.x * cy + d.z * sy, d.y, -d.x * sy + d.z * cy);
  vec3 eye = vec3(AT, 0.) - vec3(sy * cx, -sx, -cy * cx) * FAR * -1.;
  eye = vec3(AT.x + sy * FAR, AT.y - sx * FAR, cy * cx * FAR);
  float k = -eye.z / d.z;
  vec3 back = vec3(.008, .016, .04);
  if (k < 0.) { color = vec4(back, 1.); return; }
  vec2 w = (eye + d * k).xy;
  // Стойка из восьми ячеек, между стойками проход
  vec2 g = w / CELL + .5;
  float bay = floor(g.x / 8.);
  vec2 id = floor(g), f = (fract(g) - .5) * CELL;
  float px = length(vec2(length(dFdx(w)), length(dFdy(w)))) * .75;
  bool own = id.x == 0. && id.y == 0.;
  float h = hash(id + 7.3), h2 = hash(id * 1.7 + 2.1);
  // Ячейка: тёмное стекло и светлая грань
  float cell = box(f, vec2(.455, .665), .05);
  float glass = 1. - smoothstep(-px, px, cell);
  float rim = (1. - smoothstep(0., .008 + px, abs(cell + .008))) * .5;
  vec3 c = mix(back, vec3(.022, .042, .095) * (1. + .5 * f.y), glass);
  c += rim * vec3(.05, .1, .22);
  // Бумага внутри
  vec2 q = f - vec2(0., .075);
  float paper = 1. - smoothstep(-px, px, box(q, PAPER, .012));
  vec2 uv = clamp((q + PAPER) / (2. * PAPER), 0., 1.); uv.y = 1. - uv.y;
  // Производные берём у стены: на стыке ячеек свои дают шов
  vec2 dx = dFdx(w) / (2. * PAPER), dy = dFdy(w) / (2. * PAPER);
  vec3 page;
  if (own) page = textureGrad(DEED, vec2(uv.x, uv.y * .913), dx, dy * .913).rgb;
  else {
    float n = floor(h * 10.999);
    vec2 tile = vec2(mod(n, 6.), floor(n / 6.));
    page = textureGrad(LEAVES, (tile + mix(vec2(.004), vec2(.996), uv * vec2(1., .913))) / vec2(6., 2.), dx / vec2(6., 2.), dy * .913 / vec2(6., 2.)).rgb;
  }
  float busy = .5 + .5 * sin(T * (.7 + h2 * 1.6) + h * 40.);
  vec3 dim = page * vec3(.10, .17, .34) * (.55 + .5 * h2 + .35 * busy);
  c = mix(c, own ? mix(dim * 1.4, page * vec3(.93, .96, 1.), OWN) : dim, paper);
  // Свет от нашего листа ложится на соседей
  float near = exp(-dot(w - vec2(0., .1), w - vec2(0., .1)) * .55);
  c += near * OWN * vec3(.10, .17, .32) * (own ? .2 : 1.) * (.25 + glass);
  // Огоньки под листом
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float on = step(.38, fract(hash(id + fi * 3.1) + floor(T * (2. + 5. * hash(id + fi))) * .37));
    float dot_ = 1. - smoothstep(-px, px, length(f - vec2(-.3 + fi * .07, -.535)) - .016);
    vec3 tint = i == 0 ? vec3(.25, 1., .62) : i == 3 ? vec3(1., .62, .2) : vec3(.3, .62, 1.);
    c += dot_ * tint * (on * .95 + .06);
    c += on * tint * exp(-pow(length(f - vec2(-.3 + fi * .07, -.535)) * 13., 2.)) * .16;
  }
  float slot = 1. - smoothstep(-px, px, box(f - vec2(.21, -.535), vec2(.15, .012), .012));
  c += slot * vec3(.05, .09, .18);
  // Стойки
  float post = abs(fract(g.x / 8.) - .5) * 8.;
  c = mix(c, vec3(.004, .008, .02), smoothstep(3.93 - px, 3.95 + px, post));
  c += (1. - smoothstep(0., .01 + px, abs(post - 3.94))) * vec3(.03, .06, .14);
  // Дальше темнее, к краям темнее
  float away = length(w - AT) / (FAR * 1.15);
  c = mix(c, back, smoothstep(.15, 1.25, away) * .86);
  c += vec3(.02, .05, .13) * exp(-away * away * 3.);
  c *= LIT;
  c += (hash(gl_FragCoord.xy + fract(T) * 61.) - .5) / 110.;
  color = vec4(pow(max(c, 0.), vec3(.86)), 1.);
}`;

export interface Look { at: [x: number, y: number]; far: number; turn: [yaw: number, pitch: number]; lit?: number; own?: number }

const picture = (src: string, w: number) => new Promise<HTMLCanvasElement>((done, fail) => {
  const img = new Image();
  img.onerror = () => fail(new Error(`Нет картинки ${src}`));
  img.onload = () => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [w, Math.round((img.height * w) / img.width)];
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    done(c);
  };
  img.src = src;
});

export async function wall(root: HTMLElement, [w, h]: Size): Promise<(t: number, look: Look) => void> {
  const canvas = el<HTMLCanvasElement>(root, 'canvas.sky');
  [canvas.width, canvas.height] = [w, h];
  const g = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false })!;
  const program = g.createProgram()!;
  for (const [type, text] of [[g.VERTEX_SHADER, VERTEX], [g.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = g.createShader(type)!;
    g.shaderSource(s, text);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? 'Стена не собралась');
    g.attachShader(program, s);
  }
  g.bindAttribLocation(program, 0, 'a');
  g.linkProgram(program);
  g.useProgram(program);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  const at = (name: string) => g.getUniformLocation(program, name);
  const sharp = g.getExtension('EXT_texture_filter_anisotropic');
  for (const [unit, name, src, width] of [[0, 'LEAVES', '/media/takes/paper-en/leaves.webp', 3960], [1, 'DEED', PAGE, 1700]] as const) {
    const image = await picture(src, width);
    g.activeTexture(g.TEXTURE0 + unit);
    g.bindTexture(g.TEXTURE_2D, g.createTexture());
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, image);
    g.generateMipmap(g.TEXTURE_2D);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    if (sharp) g.texParameterf(g.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    g.uniform1i(at(name), unit);
  }
  const [R, T, FAR, LIT, OWN, AT, TURN] = ['R', 'T', 'FAR', 'LIT', 'OWN', 'AT', 'TURN'].map(at);
  return (t, { at: [x, y], far, turn, lit = 1, own = 1 }) => {
    g.viewport(0, 0, w, h);
    g.uniform2f(R, w, h);
    g.uniform1f(T, t);
    g.uniform1f(FAR, far);
    g.uniform1f(LIT, lit);
    g.uniform1f(OWN, own);
    g.uniform2f(AT, x, y);
    g.uniform2f(TURN, turn[0], turn[1]);
    g.drawArrays(g.TRIANGLES, 0, 3);
  };
}
