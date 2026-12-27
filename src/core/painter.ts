import { PDFName, type PDFDocument, type PDFFont, type PDFImage, type PDFRef } from '@cantoo/pdf-lib';
import { BLEND_MODES, num, runs, type Blend, type Face, type PageForm } from './doc';
import { spacesIn } from './fonts';

/**
 * Рисует на прозрачном «листе» и отдаёт его как форму PDF.
 * Координаты как на экране: ноль слева сверху, y вниз. Один лист можно поставить
 * на сотни страниц, и в файле он останется в одном экземпляре.
 */
export class Painter {
  private ops: string[] = [];
  private fonts = new Map<PDFRef, string>();
  private xobjects = new Map<PDFRef, string>();
  private states = new Map<string, { name: string; ref: PDFRef }>();

  constructor(readonly doc: PDFDocument, readonly width: number, readonly height: number) {}

  raw(op: string): this {
    this.ops.push(op);
    return this;
  }
  save(): this {
    return this.raw('q');
  }
  restore(): this {
    return this.raw('Q');
  }

  /** Повернуть всё, что нарисовано внутри fn, по часовой стрелке вокруг точки */
  rotated(deg: number, cx: number, cy: number, fn: () => void): this {
    if (!deg) {
      fn();
      return this;
    }
    const r = (deg * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    this.save();
    this.raw(`${num(c)} ${num(s)} ${num(-s)} ${num(c)} ${num(cx - cx * c + cy * s)} ${num(cy - cx * s - cy * c)} cm`);
    fn();
    return this.restore();
  }

  state(opts: { opacity?: number; blend?: Blend }): this {
    const opacity = opts.opacity ?? 1;
    const blend = opts.blend ?? 'normal';
    if (opacity >= 1 && blend === 'normal') return this;
    const key = `${opacity}|${blend}`;
    let s = this.states.get(key);
    if (!s) {
      const ref = this.doc.context.register(this.doc.context.obj({ Type: 'ExtGState', ca: opacity, CA: opacity, BM: BLEND_MODES[blend] }));
      s = { name: `G${this.states.size}`, ref };
      this.states.set(key, s);
    }
    return this.raw(`/${s.name} gs`);
  }

  fill(color: string): this {
    return this.raw(`${rgbOps(color)} rg`);
  }
  stroke(color: string, width = 1, dash?: number[]): this {
    this.raw(`${rgbOps(color)} RG ${num(width)} w`);
    return this.raw(`[${(dash ?? []).map(num).join(' ')}] 0 d`);
  }

  rect(x: number, y: number, w: number, h: number, style: ShapeStyle): this {
    const r = Math.min(style.radius ?? 0, w / 2, h / 2);
    if (r <= 0) return this.shape(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re`, style);
    const k = r * 0.44772;
    const p = [
      `${num(x + r)} ${num(y)} m`,
      `${num(x + w - r)} ${num(y)} l`,
      `${num(x + w - k)} ${num(y)} ${num(x + w)} ${num(y + k)} ${num(x + w)} ${num(y + r)} c`,
      `${num(x + w)} ${num(y + h - r)} l`,
      `${num(x + w)} ${num(y + h - k)} ${num(x + w - k)} ${num(y + h)} ${num(x + w - r)} ${num(y + h)} c`,
      `${num(x + r)} ${num(y + h)} l`,
      `${num(x + k)} ${num(y + h)} ${num(x)} ${num(y + h - k)} ${num(x)} ${num(y + h - r)} c`,
      `${num(x)} ${num(y + r)} l`,
      `${num(x)} ${num(y + k)} ${num(x + k)} ${num(y)} ${num(x + r)} ${num(y)} c h`,
    ];
    return this.shape(p.join('\n'), style);
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, style: ShapeStyle): this {
    const kx = rx * 0.55228;
    const ky = ry * 0.55228;
    const p = [
      `${num(cx - rx)} ${num(cy)} m`,
      `${num(cx - rx)} ${num(cy - ky)} ${num(cx - kx)} ${num(cy - ry)} ${num(cx)} ${num(cy - ry)} c`,
      `${num(cx + kx)} ${num(cy - ry)} ${num(cx + rx)} ${num(cy - ky)} ${num(cx + rx)} ${num(cy)} c`,
      `${num(cx + rx)} ${num(cy + ky)} ${num(cx + kx)} ${num(cy + ry)} ${num(cx)} ${num(cy + ry)} c`,
      `${num(cx - kx)} ${num(cy + ry)} ${num(cx - rx)} ${num(cy + ky)} ${num(cx - rx)} ${num(cy)} c h`,
    ];
    return this.shape(p.join('\n'), style);
  }

  line(x1: number, y1: number, x2: number, y2: number, style: ShapeStyle): this {
    return this.shape(`${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l`, { ...style, fill: undefined });
  }

  /** Контур в записи SVG, только абсолютные команды M L C Q Z */
  path(d: string, style: ShapeStyle): this {
    return this.shape(svgToPdf(d), style);
  }

  private shape(path: string, s: ShapeStyle): this {
    if (!s.fill && !s.stroke) return this;
    this.save();
    this.state({ opacity: s.opacity, blend: s.blend });
    if (s.fill) this.fill(s.fill);
    if (s.stroke) {
      this.stroke(s.stroke, s.lineWidth ?? 1, s.dash);
      this.raw(`${s.cap === 'butt' ? 0 : 1} J ${s.join === 'miter' ? 0 : 1} j`);
    }
    this.raw(path);
    const eo = s.evenOdd ? '*' : '';
    this.raw(s.fill && s.stroke ? `B${eo}` : s.fill ? `f${eo}` : 'S');
    return this.restore();
  }

  /** Обрезать всё, что рисует fn, по контуру */
  clipped(d: string, fn: () => void): this {
    this.save().raw(svgToPdf(d)).raw('W n');
    fn();
    return this.restore();
  }

  /** Строка текста. y — базовая линия, wordSpace — на сколько раздвинуть каждый пробел. */
  text(face: Face, text: string, x: number, y: number, size: number, opts: { color?: string; charSpace?: number; wordSpace?: number; hscale?: number; invisible?: boolean; skew?: number } = {}): this {
    if (!text) return this;
    this.raw('BT');
    if (opts.invisible) this.raw('3 Tr');
    else this.fill(opts.color ?? '#000000');
    if (opts.charSpace) this.raw(`${num(opts.charSpace)} Tc`);
    const hs = opts.hscale ?? 1;
    const gap = opts.wordSpace ?? 0;
    let cx = x;
    for (const run of runs(face, text)) {
      // Оператор Tw для двухбайтных шрифтов не действует, поэтому пробел раздвигаем сами
      const words = gap ? run.text.match(/[^ \u00a0]*[ \u00a0]|[^ \u00a0]+$/g)! : [run.text];
      this.raw(`/${this.fontName(run.font)} ${num(size)} Tf`);
      this.raw(`${num(hs)} 0 ${num(opts.skew ?? 0)} -1 ${num(cx)} ${num(y)} Tm`);
      this.raw(words.length > 1 ? `[${words.map((w) => run.font.encodeText(w)).join(` ${num((-gap / size) * 1000)} `)}] TJ` : `${run.font.encodeText(run.text)} Tj`);
      cx += (run.font.widthOfTextAtSize(run.text, size) + (opts.charSpace ?? 0) * [...run.text].length + gap * spacesIn(run.text)) * hs;
    }
    this.raw('ET');
    return this;
  }

  image(img: Pick<PDFImage, 'ref'>, x: number, y: number, w: number, h: number): this {
    this.save();
    this.raw(`${num(w)} 0 0 ${num(-h)} ${num(x)} ${num(y + h)} cm`);
    this.raw(`/${this.xobject(img.ref)} Do`);
    return this.restore();
  }

  form(form: PageForm, x: number, y: number, w: number, h: number): this {
    this.save();
    this.raw(`${num(w / form.width)} 0 0 ${num(-h / form.height)} ${num(x)} ${num(y + h)} cm`);
    this.raw(`/${this.xobject(form.ref)} Do`);
    return this.restore();
  }

  private fontName(font: PDFFont): string {
    let n = this.fonts.get(font.ref);
    if (!n) this.fonts.set(font.ref, (n = `F${this.fonts.size}`));
    return n;
  }

  private xobject(ref: PDFRef): string {
    let n = this.xobjects.get(ref);
    if (!n) this.xobjects.set(ref, (n = `X${this.xobjects.size}`));
    return n;
  }

  get empty(): boolean {
    return this.ops.length === 0;
  }

  /** bleed — насколько рисунок может выходить за край листа. open — смешивать цвета с тем, что лежит под рисунком. */
  toForm(bleed = 0, open = false): PageForm {
    const { context } = this.doc;
    const map = (m: Map<PDFRef, string>) => {
      const d = context.obj({});
      for (const [ref, name] of m) d.set(PDFName.of(name), ref);
      return d;
    };
    const gs = context.obj({});
    for (const s of this.states.values()) gs.set(PDFName.of(s.name), s.ref);
    const body = `q 1 0 0 -1 0 ${num(this.height)} cm\n${this.ops.join('\n')}\nQ\n`;
    const stream = context.flateStream(body, {
      Type: 'XObject',
      Subtype: 'Form',
      FormType: 1,
      BBox: [-bleed, -bleed, this.width + bleed, this.height + bleed],
      Resources: { Font: map(this.fonts), XObject: map(this.xobjects), ExtGState: gs } as never,
      Group: { Type: 'Group', S: 'Transparency', I: !open, ...(open ? {} : { CS: 'DeviceRGB' }) } as never,
    });
    return { ref: context.register(stream), width: this.width, height: this.height };
  }
}

export interface ShapeStyle {
  fill?: string;
  stroke?: string;
  lineWidth?: number;
  radius?: number;
  dash?: number[];
  opacity?: number;
  blend?: Blend;
  cap?: 'round' | 'butt';
  join?: 'round' | 'miter';
  evenOdd?: boolean;
}

export function parseColor(c: string): [number, number, number] {
  let h = c.trim().replace('#', '');
  if (h.length === 3) h = [...h].map((x) => x + x).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [0, 0, 0];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const rgbOps = (c: string) => parseColor(c).map(num).join(' ');

export function svgToPdf(d: string): string {
  const out: string[] = [];
  const tokens = d.match(/[MLCQZ]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  const n = () => +tokens[i++];
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i])) cmd = tokens[i++].toUpperCase();
    if (cmd === 'Z') {
      out.push('h');
      continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      x = n();
      y = n();
      out.push(`${num(x)} ${num(y)} ${cmd === 'M' ? 'm' : 'l'}`);
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'C') {
      const [a, b, c, e] = [n(), n(), n(), n()];
      x = n();
      y = n();
      out.push([a, b, c, e, x, y].map(num).join(' ') + ' c');
    } else if (cmd === 'Q') {
      const qx = n();
      const qy = n();
      const ex = n();
      const ey = n();
      out.push([x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey].map(num).join(' ') + ' c');
      x = ex;
      y = ey;
    } else i++;
  }
  return out.join('\n');
}
