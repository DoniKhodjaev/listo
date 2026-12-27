import { ASCENT, FONT_FAMILIES, family, matchFamily } from '@/core/fonts';
import type { DisplayDoc, DisplayItem } from '@/core/ops/convert-in';
import type { OutlineNode } from '@/core/outline';
import { mm, paperSize } from '@/core/pages';
import { t } from '@/i18n';
import { call, rasterizeSvg } from '@/worker/client';
import { pdfFontFaces } from '@/ui/pdf-fonts';
import type { Ctx } from './ocr';

/**
 * HTML → PDF без сервера. Раскладку делает сам браузер теми же шрифтами, что попадут в файл,
 * а мы снимаем с неё координаты: текст остаётся текстом, ссылки — ссылками, заголовки — закладками.
 */
export interface PageOptions {
  paper: string;
  landscape: boolean;
  /** Миллиметры */
  margin: number;
  font: string;
  size: number;
  numbers: boolean;
  title?: string;
  author?: string;
  /** Оставить оформление самого файла */
  own?: boolean;
  attachments?: DisplayDoc['attachments'];
}

const PX = 72 / 96;
/** На сколько округлённая рамка слова может отстоять от настоящей: точка и чуть-чуть */
const ROUND = 1.01;
/** Мягкий перенос: разрешение разорвать слово. Чёрточка появляется, только если его разорвали здесь */
const SOFT = '\u00ad';
/** Письменности, которых нет в наших шрифтах: такие слова кладём картинкой, рисует их система */
const ALIEN = /\p{Extended_Pictographic}|[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0fff\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufb1d-\ufdff\ufe70-\ufeff]/u;

const sheet = (o: PageOptions) => `
html{font-size:${o.size}pt}
body{margin:0;font-family:'${family(o.font).css}';font-size:${o.size}pt;line-height:1.45;color:#1b2320;background:#fff;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{line-height:1.2;margin:1.2em 0 .5em;break-after:avoid}
h1{font-size:1.9em}h2{font-size:1.45em}h3{font-size:1.2em}h4,h5,h6{font-size:1em}
body>:first-child,.page>:first-child{margin-top:0}
p,ul,ol,dl,pre,table,blockquote,figure{margin:0 0 .8em}
ul,ol{padding-left:1.7em}li{margin:.15em 0}li>p{margin-bottom:.3em}
a{color:#2b3fa8}
blockquote{padding:.1em 0 .1em 1em;border-left:3px solid #b4bfba;color:#4a5551}
code,pre,kbd,samp{font-family:'PDF Mono';font-size:.9em}
code{background:#eef1f0;padding:.1em .3em;border-radius:3px}
pre{background:#eef1f0;padding:.8em 1em;white-space:pre-wrap;border-radius:4px}pre code{background:none;padding:0;font-size:1em}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #b4bfba;padding:.35em .6em;text-align:left;vertical-align:top}th{background:#e6ebe9}
hr{border:0;border-top:1px solid #b4bfba;margin:1.4em 0}
figcaption{font-size:.85em;color:#4a5551}
.page{break-before:page}.txt{white-space:pre-wrap;margin:0}.center{text-align:center}.small{font-size:.85em;color:#4a5551}
.poem{margin:0 0 .8em 2em}.poem p{margin:0}
`;

export async function htmlToPdf(html: string, o: PageOptions, ctx: Ctx): Promise<Uint8Array> {
  const [W, H] = paperSize(o.paper, o.landscape);
  const pad = mm(o.margin);
  const innerH = (H - 2 * pad - (o.numbers ? 8 : 0)) / PX;
  const innerW = (W - 2 * pad) / PX;
  const frame = document.createElement('iframe');
  // Скрипты из чужого файла не запускаются: разрешаем только читать раскладку
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${innerW}px;height:1200px;border:0;visibility:hidden`;
  const csp = `default-src 'none';img-src blob: data:;style-src 'unsafe-inline';font-src ${location.protocol === 'file:' ? 'file:' : location.origin} ${location.protocol}`;
  const system = `*{font-kerning:none!important;font-variant-ligatures:none!important;letter-spacing:0!important;-webkit-text-size-adjust:none}img,svg,video{max-width:100%!important;max-height:${innerH - 4}px!important}img{height:auto}`;
  const loaded = new Promise<void>((ok) => (frame.onload = () => ok()));
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${pdfFontFaces()}</style><style>${sheet(o)}</style>${html}<style>${system}</style>`;
  document.body.append(frame);
  try {
    await loaded;
    // Safari даёт рамке ширину отложенной задачей. До неё текст ложится столбиком по одной букве
    for (let i = 0; i < 200 && Math.abs(frame.contentWindow!.innerWidth - innerW) > 1; i++) await new Promise((ok) => setTimeout(ok, 15));
    const doc = frame.contentDocument!;
    ctx.progress(0.1, t('Раскладываю текст'));
    if (!o.own) doc.body.style.background = '#fff';
    useOurFonts(doc);
    await Promise.all([...doc.images].map((i) => (i.complete ? null : i.decode().catch(() => null))));
    void doc.body.offsetHeight;
    await doc.fonts.ready;
    void doc.body.offsetHeight;
    await doc.fonts.ready;
    const shot = new Snapshot(doc);
    await shot.take(ctx);
    const breaks = paginate(shot, innerH);
    const out = shot.pages(breaks, { W, H, pad, innerH });
    ctx.progress(0.55, t`Собираю PDF: страниц ${out.length}`);
    const pageAt = (y: number) => Math.max(0, breaks.findLastIndex((b) => b <= y + 1));
    const display: DisplayDoc = {
      pages: out, images: shot.images, title: o.title, author: o.author, attachments: o.attachments,
      footer: o.numbers ? 'numbers' : 'none', outline: outline(shot.heads, pageAt),
    };
    return await call('renderDisplay', [display], { signal: ctx.signal, onProgress: (d, l) => ctx.progress(0.55 + d * 0.45, l) });
  } finally {
    frame.remove();
  }
}

/** Подменить шрифты документа на наши с тем же характером */
function useOurFonts(doc: Document): void {
  const ours = new Set(FONT_FAMILIES.map((f) => f.css));
  const win = doc.defaultView!;
  const plan: [HTMLElement, string][] = [];
  for (const el of doc.body.querySelectorAll<HTMLElement>('*')) {
    const first = win.getComputedStyle(el).fontFamily.split(',').map((x) => x.trim().replace(/^["']|["']$/g, ''));
    if (ours.has(first[0])) continue;
    plan.push([el, family(matchFamily(first.join(' '), { serif: first.includes('serif'), mono: first.includes('monospace') })).css]);
  }
  for (const [el, css] of plan) el.style?.setProperty('font-family', `'${css}'`, 'important');
}

interface Mark {
  top: number;
  bottom: number;
  /** Куда попадёт на странице, решим после разбивки */
  item: DisplayItem;
  /** Фон и рамки можно резать между страницами */
  cut?: boolean;
}

/** Кусок строки, который пойдёт в PDF одной надписью */
interface Piece {
  left: number;
  right: number;
  top: number;
  bottom: number;
  text: string;
  /** Откуда и докуда он взят из текста узла */
  start: number;
  end: number;
  alien: boolean;
  /** Кончается чёрточкой переноса: правый край уже точный */
  torn?: boolean;
}

/**
 * Поставить куски по краям строк. Safari растягивает рамку отдельного слова до целых точек, и пробелы
 * в готовом PDF сжимались бы до слипшихся слов. Рамка всего куска строки точна в любом браузере.
 */
function toEdges(pieces: Piece[], rows: DOMRect[], raw: string, size: number, keep: boolean): void {
  let n = 0;
  const own = pieces.map((p) => {
    for (let k = n; k < rows.length; k++) {
      const r = rows[k];
      if (Math.abs(r.top - p.top) < size * 0.3 && p.left > r.left - ROUND && (p.torn || p.right < r.right + ROUND)) return rows[(n = k)];
    }
  });
  pieces.forEach((p, i) => {
    const row = own[i];
    if (!row) return;
    // Пробел у края тоже занял место: «слово <b>жирное</b>». Берём его в надпись, тогда и край точный
    const spare = (at: number) => !keep && !p.alien && /\s/.test(raw[at] ?? '');
    if (p.left < row.left + ROUND) p.left = row.left;
    else if (own[i - 1] !== row && spare(p.start - 1)) [p.left, p.text] = [row.left, ` ${p.text}`];
    if (p.torn) return;
    if (p.right > row.right - ROUND) p.right = row.right;
    else if (own[i + 1] !== row && spare(p.end)) [p.right, p.text] = [row.right, `${p.text} `];
  });
}

const alpha = (c: string) => {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  const p = m?.[1].split(/[\s,/]+/).filter(Boolean) ?? [];
  return p.length > 3 ? parseFloat(p[3]) : m ? 1 : 0;
};
const hex = (c: string) => {
  const p = /rgba?\(([^)]+)\)/.exec(c)?.[1].split(/[\s,/]+/).map(parseFloat) ?? [0, 0, 0];
  return '#' + p.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
};

class Snapshot {
  marks: Mark[] = [];
  /** Что нельзя разрезать пополам: строки, картинки, ряды таблиц */
  solid: { top: number; bottom: number }[] = [];
  forced: number[] = [];
  heads: { title: string; y: number; level: number }[] = [];
  images: Record<string, Uint8Array> = {};
  height = 0;
  private win: Window & typeof globalThis;
  private left = 0;
  private families = new Map(FONT_FAMILIES.map((f) => [f.css, f.id]));

  constructor(private doc: Document) {
    this.win = doc.defaultView as Window & typeof globalThis;
  }

  async take(ctx: Ctx): Promise<void> {
    const { doc, win } = this;
    this.height = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight);
    const all = [...doc.body.querySelectorAll<HTMLElement>('*')];
    let n = 0;
    for (const el of [doc.body, ...all]) {
      if (++n % 400 === 0) {
        ctx.progress(0.1 + (n / all.length) * 0.3, t('Раскладываю текст'));
        await new Promise((ok) => setTimeout(ok));
      }
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' && el !== doc.body && win.getComputedStyle(doc.body).visibility !== 'hidden') continue;
      this.box(el, cs);
      if (el instanceof win.HTMLImageElement) await this.image(el, el.currentSrc || el.src);
      else if (el.localName === 'svg') await this.image(el, 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(el)));
      else if (el instanceof win.HTMLInputElement && el.type === 'checkbox') this.checkbox(el);
      if (cs.display === 'list-item') this.bullet(el, cs);
      if (/^h[1-4]$/.test(el.localName) && el.textContent?.trim()) {
        const r = el.getBoundingClientRect();
        this.heads.push({ title: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 200), y: r.top, level: +el.localName[1] });
        // Заголовок не должен остаться внизу страницы один
        this.solid.push({ top: r.top, bottom: r.bottom + parseFloat(cs.fontSize) * 2.4 });
      }
      if (/page|always/.test(cs.breakBefore) || el.classList.contains('page')) this.forced.push(el.getBoundingClientRect().top);
      if (el.localName === 'tr') {
        const r = el.getBoundingClientRect();
        this.solid.push({ top: r.top, bottom: r.bottom });
      }
    }
    const walk = doc.createTreeWalker(doc.body, 4 /* только текст */);
    n = 0;
    while (walk.nextNode()) {
      this.text(walk.currentNode as Text);
      if (++n % 300 === 0) await new Promise((ok) => setTimeout(ok));
    }
    for (const a of doc.querySelectorAll<HTMLAnchorElement>('a[href]')) this.link(a);
  }

  private add(top: number, bottom: number, item: DisplayItem, cut = false): void {
    this.marks.push({ top, bottom, item, cut });
  }

  private box(el: HTMLElement, cs: CSSStyleDeclaration): void {
    const bg = alpha(cs.backgroundColor) > 0.02 ? cs.backgroundColor : '';
    const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map((s) => {
      const w = parseFloat(cs[`border${s}Width`]);
      const c = cs[`border${s}Color`];
      return w > 0 && cs[`border${s}Style`] !== 'none' && alpha(c) > 0.02 ? { w, c } : null;
    });
    if (!bg && !sides.some(Boolean)) return;
    const rects = cs.display === 'inline' ? [...el.getClientRects()] : [el.getBoundingClientRect()];
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    for (const r of rects) {
      if (r.width < 0.5 && r.height < 0.5) continue;
      if (bg) this.add(r.top, r.bottom, { t: 'rect', x: r.left, y: r.top, w: r.width, h: r.height, fill: hex(bg), radius, opacity: alpha(bg) }, true);
      const [t, rt, b, l] = sides;
      const line = (x: number, y: number, w: number, h: number, c: string) => this.add(y, y + h, { t: 'rect', x, y, w, h, fill: hex(c), opacity: alpha(c) }, true);
      if (t) line(r.left, r.top, r.width, t.w, t.c);
      if (b) line(r.left, r.bottom - b.w, r.width, b.w, b.c);
      if (l) line(r.left, r.top, l.w, r.height, l.c);
      if (rt) line(r.right - rt.w, r.top, rt.w, r.height, rt.c);
    }
  }

  private async image(el: Element, src: string): Promise<void> {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || !src) return;
    if (!this.images[src]) {
      try {
        let bytes = new Uint8Array(await (await fetch(src)).arrayBuffer());
        if (/^data:image\/svg|<svg/i.test(src.slice(0, 40)) || new TextDecoder().decode(bytes.subarray(0, 300)).includes('<svg')) {
          const pic = await rasterizeSvg(bytes, Math.min(3000, Math.max(r.width, r.height) * 3));
          bytes = await toPng(pic.data, pic.width, pic.height);
        }
        this.images[src] = bytes;
      } catch {
        return;
      }
    }
    this.solid.push({ top: r.top, bottom: r.bottom });
    this.add(r.top, r.bottom, { t: 'image', x: r.left, y: r.top, w: r.width, h: r.height, id: src });
  }

  private checkbox(el: HTMLInputElement): void {
    const r = el.getBoundingClientRect();
    this.add(r.top, r.bottom, { t: 'rect', x: r.left + 1, y: r.top + 1, w: r.width - 2, h: r.height - 2, stroke: '#4a5551', line: 1, radius: 2, fill: el.checked ? '#2b3fa8' : undefined });
  }

  private bullet(el: HTMLElement, cs: CSSStyleDeclaration): void {
    const type = cs.listStyleType;
    if (type === 'none' || el.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]')) return;
    const walk = this.doc.createTreeWalker(el, 4);
    let node: Node | null = walk.nextNode();
    while (node && !node.textContent?.trim()) node = walk.nextNode();
    const range = this.doc.createRange();
    if (node) range.selectNodeContents(node);
    const first = (node ? range.getClientRects()[0] : null) ?? el.getBoundingClientRect();
    const size = parseFloat(cs.fontSize);
    const family = this.families.get(cs.fontFamily.replace(/["']/g, '').split(',')[0].trim()) ?? 'arial';
    let mark = '•';
    if (type === 'circle') mark = '◦';
    else if (type === 'square') mark = '▪';
    else if (type !== 'disc') {
      const list = el.parentElement;
      const items = list ? [...list.children].filter((x) => x.localName === 'li') : [el];
      const start = +(list?.getAttribute('start') ?? 1) || 1;
      const own = el.getAttribute('value');
      const i = own ? +own : start + items.indexOf(el);
      const abc = (k: number, from: string) => { let s = ''; for (let v = k; v > 0; v = Math.floor((v - 1) / 26)) s = String.fromCharCode(from.charCodeAt(0) + ((v - 1) % 26)) + s; return s; };
      const roman = (k: number) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, t]) => { while (k >= +v) { s += t; k -= +v; } return s; }, '');
      mark = (type === 'lower-alpha' || type === 'lower-latin' ? abc(i, 'a') : type === 'upper-alpha' || type === 'upper-latin' ? abc(i, 'A') : type === 'lower-roman' ? roman(i) : type === 'upper-roman' ? roman(i).toUpperCase() : String(i)) + '.';
    }
    const w = this.width(mark, cs);
    const y = first.top + size * ASCENT + (first.height - size * 1.16) / 2;
    this.add(first.top, first.bottom, { t: 'text', x: el.getBoundingClientRect().left + parseFloat(cs.paddingLeft) - w - size * 0.45, y, w, size, text: mark, font: family, bold: +cs.fontWeight >= 600, italic: cs.fontStyle !== 'normal', color: hex(cs.color) });
  }

  /** Сколько места текст занимает сам по себе. Меряем в этом же документе: на странице программы наших шрифтов может не быть */
  private width(text: string, cs: CSSStyleDeclaration): number {
    const key = [cs.fontStyle, cs.fontWeight, cs.fontSize, cs.fontFamily, text].join('|');
    let w = this.widths.get(key);
    if (w === undefined) {
      if (!this.ruler) {
        this.ruler = this.doc.createElement('listo-ruler');
        this.ruler.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:1px;contain:strict;visibility:hidden';
        this.doc.documentElement.append(this.ruler);
      }
      const el = this.doc.createElement('listo-ruler');
      Object.assign(el.style, { position: 'absolute', whiteSpace: 'pre', fontStyle: cs.fontStyle, fontWeight: cs.fontWeight, fontSize: cs.fontSize, fontFamily: cs.fontFamily });
      el.textContent = text;
      this.ruler.replaceChildren(el);
      this.widths.set(key, (w = el.getBoundingClientRect().width));
    }
    return w;
  }

  private ruler: HTMLElement | null = null;
  private widths = new Map<string, number>();

  private text(node: Text): void {
    // Для JavaScript пробел нулевой ширины из старых страниц — настоящий пробел, хотя на странице его не видно
    const raw = node.data.replace(/\ufeff/g, '\u2060');
    if (!raw.trim()) return;
    const el = node.parentElement;
    if (!el || /^(style|script|title|noscript|template)$/.test(el.localName)) return;
    const cs = this.win.getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    if (cs.display === 'none' || size < 1 || alpha(cs.color) < 0.02) return;
    const css = cs.fontFamily.replace(/["']/g, '').split(',')[0].trim();
    const deco = cs.textDecorationLine + this.lineage(el);
    const base = {
      size, font: this.families.get(css) ?? 'arial', bold: +cs.fontWeight >= 600, italic: cs.fontStyle !== 'normal', color: hex(cs.color),
      under: deco.includes('underline'), strike: deco.includes('line-through'),
    };
    const change = cs.textTransform === 'uppercase' ? (s: string) => s.toUpperCase() : cs.textTransform === 'lowercase' ? (s: string) => s.toLowerCase() : (s: string) => s;
    const near = (a: { top: number }, b: { top: number }) => Math.abs(a.top - b.top) < size * 0.3;
    const range = this.doc.createRange();
    const rects = (start: number, end: number) => {
      range.setStart(node, start);
      range.setEnd(node, end);
      return [...range.getClientRects()].filter((r) => r.width > 0.01);
    };
    const whole = (list: DOMRect[]) => (list.length < 2 ? list[0] : new DOMRect(list[0].left, list[0].top, list.at(-1)!.right - list[0].left, list[0].height));
    const rows = rects(0, raw.length);
    const spread = cs.textAlign === 'justify';
    const keep = cs.whiteSpace.startsWith('pre') || cs.whiteSpace === 'break-spaces';
    const pieces: Piece[] = [];
    const put = (r: DOMRect, text: string, at: number, end: number) => {
      const cur = pieces.at(-1);
      const alien = ALIEN.test(text);
      if (cur && near(cur, r) && r.left >= cur.right - 1 && alien === cur.alien && !(alien && spread)) {
        const gap = raw.slice(cur.end, at);
        cur.text += (keep ? gap.replace(/\t/g, '    ') : gap ? ' ' : '') + text;
        cur.right = r.right;
        cur.end = end;
      } else pieces.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, text, start: at, end, alien });
    };
    // На месте переноса браузер рисует чёрточку, которой в тексте нет, и прибавляет её к последнему знаку строки
    const dash = (r: DOMRect, ch: string) => {
      const cur = pieces.at(-1)!;
      if (cur.alien || r.width - (ch === SOFT ? 0 : this.width(change(ch), cs)) <= Math.max(ROUND, size * 0.2)) return;
      cur.text += '-';
      cur.torn = true;
    };
    for (const m of raw.matchAll(/\S+/g)) {
      const at = m.index;
      const boxes = rects(at, at + m[0].length);
      if (!boxes.length) continue;
      if (near(boxes[0], boxes.at(-1)!) && !m[0].endsWith(SOFT)) {
        put(whole(boxes), m[0], at, at + m[0].length);
        continue;
      }
      // Слово перенесено на другую строку: идём по буквам
      let i = at;
      let last: [DOMRect, string] | undefined;
      for (const ch of m[0]) {
        // Chrome отдаёт чёрточку отдельной рамкой и последнему знаку строки, и первому знаку следующей
        const own = rects(i, i + ch.length);
        const r = whole(own.filter((x) => near(x, own.at(-1)!)));
        if (r) {
          if (last && !near(last[0], r)) dash(...last);
          put(r, ch, i, i + ch.length);
          last = [r, ch];
        } else if (last) {
          // Ударение и другие знаки без своей ширины держатся за букву
          pieces.at(-1)!.text += ch;
          pieces.at(-1)!.end = i + ch.length;
        }
        i += ch.length;
      }
      if (last?.[1] === SOFT) dash(...last);
    }
    toEdges(pieces, rows, raw, size, keep);
    for (const p of pieces) {
      const text = change(p.text);
      const [x, w] = [p.left, p.right - p.left];
      this.solid.push({ top: p.top, bottom: p.bottom });
      // Наша высота символа — 1.16 кегля; остальное браузер делит поровну сверху и снизу
      const y = p.top + (p.bottom - p.top - size * 1.16) / 2 + size * ASCENT;
      if (p.alien) {
        const id = `t${Object.keys(this.images).length}:${text}`;
        this.alien.push({ id, text, font: `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`, color: cs.color, w, size });
        this.images[id] = new Uint8Array();
        this.add(p.top, p.bottom, { t: 'image', x, y: y - size, w, h: size * 1.3, id });
      } else this.add(p.top, p.bottom, { t: 'text', x, y, w, text, ...base, ...(spread ? { spread } : {}) });
    }
  }

  alien: { id: string; text: string; font: string; color: string; w: number; size: number }[] = [];

  /** Подчёркивание рисует предок, а не сам текст */
  private lineage(el: Element): string {
    let s = '';
    for (let p = el.parentElement; p && p !== this.doc.body; p = p.parentElement) {
      const cs = this.win.getComputedStyle(p);
      if (cs.display !== 'inline') break;
      s += ' ' + cs.textDecorationLine;
    }
    return s;
  }

  private link(a: HTMLAnchorElement): void {
    const href = a.getAttribute('href') ?? '';
    const inner = href.startsWith('#') ? this.doc.getElementById(decodeURIComponent(href.slice(1))) ?? this.doc.getElementsByName(decodeURIComponent(href.slice(1)))[0] : null;
    if (!inner && !/^(https?:|mailto:|tel:)/i.test(href)) return;
    for (const r of a.getClientRects()) {
      if (r.width < 1) continue;
      const item: DisplayItem = { t: 'link', x: r.left, y: r.top, w: r.width, h: r.height, ...(inner ? { to: { page: 0 } } : { url: href }) };
      if (inner) this.jumps.set(item, inner.getBoundingClientRect().top);
      this.add(r.top, r.bottom, item);
    }
  }

  private jumps = new Map<DisplayItem, number>();

  pages(breaks: number[], o: { W: number; H: number; pad: number; innerH: number }): DisplayDoc['pages'] {
    for (const a of this.alien) this.images[a.id] = drawWord(a);
    const pages = breaks.map(() => ({ width: o.W, height: o.H, items: [] as DisplayItem[] }));
    const pageAt = (y: number) => Math.max(0, breaks.findLastIndex((b) => b <= y + 0.5));
    for (const m of this.marks) {
      const first = pageAt(m.cut ? m.top : (m.top + m.bottom) / 2);
      const last = m.cut ? pageAt(m.bottom - 1) : first;
      for (let p = first; p <= last; p++) {
        const y0 = breaks[p];
        const y1 = Math.min(breaks[p + 1] ?? Infinity, y0 + o.innerH);
        let { y } = m.item;
        let h = 'h' in m.item ? m.item.h : 0;
        if (m.cut) {
          const top = Math.max(m.top, y0);
          h = Math.min(m.bottom, y1) - top;
          y = top;
          if (h <= 0.2) continue;
        }
        const it = { ...m.item, x: o.pad + (m.item.x - this.left) * PX, y: o.pad + (y - y0) * PX, w: m.item.w * PX } as DisplayItem;
        if ('h' in it) it.h = h * PX;
        if (it.t === 'text') it.size *= PX;
        if (it.t === 'rect') {
          if (it.line) it.line *= PX;
          if (it.radius) it.radius *= PX;
        }
        if (it.t === 'link' && it.to) it.to = { page: pageAt(this.jumps.get(m.item) ?? 0) };
        pages[p].items.push(it);
      }
    }
    // Фон под текстом, ссылки поверх всего
    const order = { rect: 0, image: 1, text: 2, link: 3 };
    for (const p of pages) p.items.sort((a, b) => order[a.t] - order[b.t]);
    return pages;
  }
}

/** Где начинается каждая страница. Строки, картинки и ряды таблиц не режем. */
function paginate(s: Snapshot, H: number): number[] {
  const solid = s.solid.filter((x) => x.bottom - x.top < H * 0.98).sort((a, b) => a.top - b.top);
  const end = Math.max(0, ...s.marks.filter((m) => m.item.t !== 'rect' || (m.item.fill && m.item.fill !== '#ffffff')).map((m) => m.bottom));
  const forced = [...new Set(s.forced)].sort((a, b) => a - b);
  const out = [0];
  for (let y = 0; out.length < 5000; ) {
    let cut = y + H;
    const jump = forced.find((f) => f > y + 2 && f <= cut);
    if (jump !== undefined) cut = jump;
    else {
      if (cut >= end) break;
      for (let again = true; again; ) {
        again = false;
        for (const b of solid) {
          if (b.top >= cut) break;
          if (b.top > y + 1 && b.bottom > cut + 0.5) {
            cut = b.top;
            again = true;
            break;
          }
        }
      }
      if (cut < y + H * 0.12) cut = y + H;
    }
    // Пустое место между абзацами не переносим на новую страницу
    const next = solid.find((b) => b.bottom > cut + 1);
    y = jump === undefined && next && next.top > cut && next.top - cut < 60 ? next.top : cut;
    if (y >= end) break;
    out.push(y);
  }
  return out;
}

function outline(heads: Snapshot['heads'], pageAt: (y: number) => number): OutlineNode[] {
  if (heads.length < 2) return [];
  const root: OutlineNode[] = [];
  const stack: { level: number; list: OutlineNode[] }[] = [{ level: 0, list: root }];
  for (const h of heads) {
    while (stack.length > 1 && stack[stack.length - 1].level >= h.level) stack.pop();
    const node: OutlineNode = { title: h.title, page: pageAt(h.y), children: [] };
    stack[stack.length - 1].list.push(node);
    stack.push({ level: h.level, list: node.children });
  }
  return root;
}

function drawWord(a: { text: string; font: string; color: string; w: number; size: number }): Uint8Array {
  const k = 4;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(a.w * k));
  c.height = Math.max(1, Math.ceil(a.size * 1.3 * k));
  const g = c.getContext('2d')!;
  g.scale(k, k);
  g.font = a.font;
  g.fillStyle = a.color;
  g.fillText(a.text, 0, a.size);
  const raw = atob(c.toDataURL('image/png').split(',')[1]);
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}

async function toPng(data: Uint8ClampedArray, w: number, h: number): Promise<Uint8Array<ArrayBuffer>> {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
