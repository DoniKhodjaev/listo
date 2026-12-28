// Объёмные буквы из настоящих шрифтов программы. Каждая буква двигается сама по себе.
import fontkit from '@cantoo/fontkit';
import { BufferAttribute, ExtrudeGeometry, ShapePath, Vector4, type BufferGeometry, type IUniform, type Mesh } from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { both, seg } from '../kit';
import type { Paint, V3, World } from './world';

interface Command { command: string; args: number[] }
interface Glyph { path: { commands: Command[] } }
interface Face { unitsPerEm: number; capHeight: number; layout(text: string): { glyphs: Glyph[]; positions: { xAdvance: number }[] } }

const faces = new Map<string, Promise<Face>>();
/** weight — толщина для Inter: у него она любая от 100 до 900 */
export function face(file: string, weight = 0): Promise<Face> {
  const key = `${file}:${weight}`;
  let f = faces.get(key);
  if (!f) faces.set(key, f = (async () => {
    const font = (fontkit as unknown as { create(b: Uint8Array): never }).create(new Uint8Array(await (await fetch(file)).arrayBuffer())) as Face & { getGlyph(n: number): Glyph; getVariation(o: object): Face; _transformedGlyphs: unknown };
    if (!weight) return font;
    // Сжатый шрифт библиотека распаковывает верно, только пока толщина обычная: отдаём распакованное готовым
    void font.getGlyph(1).path;
    return Object.assign(font.getVariation({ wght: weight, opsz: 32 }), { _transformedGlyphs: font._transformedGlyphs });
  })());
  return f;
}
const UI = { latin: '/fonts/ui/inter-latin.woff2', cyrillic: '/fonts/ui/inter-cyrillic.woff2', greek: '/fonts/ui/inter-greek.woff2', more: '/fonts/ui/inter-latin-ext.woff2', far: '/fonts/ui/inter-vietnamese.woff2' };
/** Буквы Inter лежат в нескольких файлах: берём каждую из своего */
const home = (c: string) => (/[\u0400-\u045f\u0490\u0491№]/.test(c) ? UI.cyrillic : /[\u0370-\u03ff]/.test(c) ? UI.greek : /[\u1ea0-\u1ef9\u0102\u0103\u01a0\u01a1\u01af\u01b0]/.test(c) ? UI.far : /[\u0100-\u02ba\u20a0-\u20ab\u20ad-\u20c0]/.test(c) ? UI.more : UI.latin);

export interface LetterPose { x?: number; y?: number; z?: number; s?: number; rx?: number; ry?: number; rz?: number; d?: number }
interface Kind { size: number; depth?: number; bevel?: number; track?: number; weight?: number; font?: string; base?: boolean; left?: boolean; fine?: number }

export class Letters {
  readonly mesh: Mesh;
  readonly n: number;
  /** Середины букв и ширина всего слова */
  readonly mid: V3[] = [];
  readonly width: number;
  private move: Vector4[];
  private turn: Vector4[];
  private constructor(world: World, parts: BufferGeometry[], mid: V3[], width: number, paint: Paint) {
    this.n = parts.length;
    this.mid = mid;
    this.width = width;
    this.move = parts.map(() => new Vector4(0, 0, 0, 1));
    this.turn = parts.map(() => new Vector4(0, 0, 0, 1));
    const uniforms: Record<string, IUniform> = { uMove: { value: this.move }, uTurn: { value: this.turn } };
    this.mesh = world.mesh(mergeGeometries(parts), world.paint({ ...paint, defines: { LETTERS: parts.length, ...paint.defines }, uniforms: { ...uniforms, ...paint.uniforms } }));
    this.mesh.rotation.order = 'YXZ';
    world.box.add(this.mesh);
  }
  /** Собрать слово. base — буквы вертятся у строки, а не вокруг середины; left — слово начинается в нуле, а не стоит посередине; fine — из скольких отрезков изгиб: мелкому слову хватит четырёх */
  static async make(world: World, text: string, { size, depth = 0.2, bevel = 0.012, track = -0.035, weight = 700, font, base = false, left = false, fine = 14 }: Kind, paint: Paint = {}): Promise<Letters> {
    const parts: BufferGeometry[] = [];
    const mid: V3[] = [];
    let x = 0;
    const rows: { g: BufferGeometry; from: number; long: number }[] = [];
    let cap = 0;
    for (const c of text) {
      const f = await face(font ?? home(c), font ? 0 : weight);
      const k = size / f.unitsPerEm;
      cap = f.capHeight * k;
      const { glyphs: [glyph], positions: [{ xAdvance }] } = f.layout(c);
      const long = xAdvance * k;
      const cmds = glyph.path.commands;
      if (cmds.length) {
        const p = new ShapePath();
        for (const { command, args: a } of cmds) {
          const v = a.map((n) => n * k);
          if (command === 'moveTo') p.moveTo(v[0], v[1]);
          if (command === 'lineTo') p.lineTo(v[0], v[1]);
          if (command === 'quadraticCurveTo') p.quadraticCurveTo(v[0], v[1], v[2], v[3]);
          if (command === 'bezierCurveTo') p.bezierCurveTo(v[0], v[1], v[2], v[3], v[4], v[5]);
        }
        const solid = new ExtrudeGeometry(p.toShapes(), { depth, curveSegments: fine, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: Math.ceil(fine / 4) });
        rows.push({ g: toCreasedNormals(solid, 0.6), from: x, long });
      }
      x += long + track * size;
    }
    const width = x - track * size;
    rows.forEach(({ g, from, long }, i) => {
      const shift = from - (left ? 0 : width / 2);
      g.translate(shift, 0, 0);
      const at: V3 = [shift + long / 2, base ? 0 : cap / 2, 0];
      const count = g.getAttribute('position').count;
      g.setAttribute('letter', new BufferAttribute(new Float32Array(count).fill(i), 1));
      const pivot = new Float32Array(count * 3);
      for (let n = 0; n < count; n++) pivot.set(at, n * 3);
      g.setAttribute('pivot', new BufferAttribute(pivot, 3));
      parts.push(g);
      mid.push(at);
    });
    return new Letters(world, parts, mid, width, paint);
  }
  put(i: number, { x = 0, y = 0, z = 0, s = 1, rx = 0, ry = 0, rz = 0, d = 1 }: LetterPose): void {
    this.move[i].set(x, y, z, Math.max(s, 1e-4));
    this.turn[i].set(rx, ry, rz, Math.max(d * s, 1e-4));
  }
  pose({ at = [0, 0, 0], turn = [0, 0, 0], s = 1, hide = false }: { at?: V3; turn?: V3; s?: number; hide?: boolean }): void {
    this.mesh.visible = !hide;
    this.mesh.position.set(...at);
    this.mesh.rotation.set(...turn);
    this.mesh.scale.setScalar(Math.max(s, 1e-4));
  }
}

/** Буквы переворачиваются одна за другой, как на вокзальном табло: come — насколько слово пришло, go — насколько ушло */
export function turnOver(w: Letters, come: number, go = 0): void {
  for (let i = 0; i < w.n; i++) {
    const own = (k: number) => both(seg(k, (i / w.n) * 0.4, (i / w.n) * 0.4 + 0.6));
    const rx = Math.PI * (go > 0 ? own(go) : own(come) - 1);
    w.put(i, { rx, s: Math.abs(rx) < Math.PI / 2 ? 1 : 0 });
  }
}
