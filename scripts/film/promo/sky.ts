// Небо за всем роликом: мягкие цветные облака и свет из невидимого окна. Рисует видеокарта, кадр зависит только от времени.
import { el, track } from '../kit';

/** Пять красок: светлая и тёмная стороны неба, два облака и свет */
type Mood = [side: string, far: string, cloud: string, second: string, light: string];
export const MOODS = {
  day: ['#fbfdff', '#dcebff', '#a9d2ff', '#cfd0ff', '#ffffff'],
  mist: ['#ffffff', '#eef4ff', '#d9e8ff', '#e6e4ff', '#ffffff'],
  blue: ['#2f8dff', '#0a57d8', '#5fb4ff', '#6a6bff', '#bfe3ff'],
  dim: ['#93a7cc', '#3d5285', '#5a77b8', '#5c58a0', '#b9cdf2'],
  night: ['#0a1428', '#03060f', '#0d2a5e', '#1d1c52', '#1b4a9c'],
  dusk: ['#ffe9d2', '#ffb98f', '#ff9a86', '#a78bff', '#fff3dc'],
} satisfies Record<string, Mood>;
export type Weather = keyof typeof MOODS;

const VERTEX = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }';
const FRAGMENT = `
precision highp float;
uniform vec2 R, AT; uniform float T, B; uniform vec3 C[5];
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// Облако: мягкое пятно, которое медленно ходит по своему кругу
float blob(vec2 p, vec2 at, float size, float n) {
  at += vec2(sin(T * .17 + n * 2.1), cos(T * .13 + n * 1.7)) * .22;
  vec2 d = p - at; d.y *= 1.25;
  return exp(-dot(d, d) / (size * size));
}
void main() {
  vec2 u = gl_FragCoord.xy / R; float wide = R.x / R.y;
  vec2 p = (u - .5) * vec2(max(wide, 1.), max(1. / wide, 1.)) + AT;
  // Лёгкая волна: пятна перестают быть круглыми
  vec2 q = p + .16 * vec2(sin(p.y * 3.1 + T * .21), cos(p.x * 2.7 - T * .18)) + .07 * vec2(sin(p.y * 6.7 - T * .3), sin(p.x * 5.9 + T * .26));
  vec3 c = mix(C[0], C[1], smoothstep(-.75, .95, q.x * .45 - q.y * .9));
  c = mix(c, C[2], .8 * clamp(blob(q, vec2(.72, -.34), .46, 1.) + .7 * blob(q, vec2(-.86, .3), .36, 2.) + .5 * blob(q, vec2(-.2, -.75), .34, 5.), 0., 1.));
  c = mix(c, C[3], .75 * clamp(blob(q, vec2(.28, -.62), .4, 3.) + .75 * blob(q, vec2(.95, .4), .38, 4.), 0., 1.));
  // Свет падает сверху слева широкой полосой, края у неё размыты
  float w = q.x * .8 + q.y * .6;
  float ray = exp(-pow((w - .02 - .05 * sin(T * .2)) / .3, 2.)) + .55 * exp(-pow((w - .82) / .16, 2.));
  c = mix(c, C[4], clamp(ray, 0., 1.) * B * smoothstep(1.5, .1, length(p - vec2(-.35, .4))));
  // Зерно прячет ступеньки на плавных переходах
  c += (hash(gl_FragCoord.xy + fract(T) * 61.) - .5) / 100.;
  gl_FragColor = vec4(c, 1.);
}`;

const rgb = (s: string): number[] => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
export type SkyKey = [time: number, mood: Weather];

/** Небо меняет погоду по дорожке: к этой секунде — такое */
export function sky(root: HTMLElement, [w, h]: [number, number], keys: SkyKey[], drift: (t: number) => [x: number, y: number] = () => [0, 0], beam = 0.7): (t: number) => void {
  const canvas = el<HTMLCanvasElement>(root, 'canvas.sky');
  [canvas.width, canvas.height] = [w, h];
  const g = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false })!;
  const program = g.createProgram()!;
  for (const [type, text] of [[g.VERTEX_SHADER, VERTEX], [g.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const s = g.createShader(type)!;
    g.shaderSource(s, text);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? 'Небо не собралось');
    g.attachShader(program, s);
  }
  g.linkProgram(program);
  g.useProgram(program);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  g.enableVertexAttribArray(0);
  g.bindAttribLocation(program, 0, 'a');
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  const at = (name: string) => g.getUniformLocation(program, name);
  const [R, T, B, C, AT] = ['R', 'T', 'B', 'C', 'AT'].map(at);
  const paints = keys.map(([time, mood]) => [time, MOODS[mood].flatMap(rgb)] as [number, number[]]);
  return (t) => {
    g.viewport(0, 0, w, h);
    g.uniform2f(R, w, h);
    g.uniform1f(T, t);
    g.uniform1f(B, beam);
    g.uniform2f(AT, ...drift(t));
    g.uniform3fv(C, track(t, paints));
    g.drawArrays(g.TRIANGLES, 0, 3);
  };
}
