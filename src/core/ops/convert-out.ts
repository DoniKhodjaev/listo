import { strToU8, zipSync, type Zippable } from 'fflate';
import { lang, t } from '@/i18n';
import { env, UserError, type OpCtx, type OutFile, type PdfFile, type Raster } from '../env';
import { withPdfium, type Patch, type PdfiumDoc } from '../pdfium';
import { officeFont, readFlow, type FlowBlock, type FlowPage } from '../flow';
import { leveled, mainSize, pageLines, paragraphSpans, paragraphText, type Line, type Paragraph, type Span, type TableBlock } from '../layout';
import { baseName, pageSet, plural } from '../pages';
import { fromGray, toGray, threshold } from '../pixels';
import { toCsv, writeXlsx, type Sheet } from '../table';
import { family, matchFamily } from '../fonts';
import { seenGlyphs } from '../scanned';
import { tongue } from '../tongue';
import { flattened, plain, safeName } from './organize';

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  epub: 'application/epub+zip',
  html: 'text/html',
  md: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  cbz: 'application/vnd.comicbook+zip',
};
const text8 = (s: string) => new TextEncoder().encode(s);
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ------------------------------ Картинки ------------------------------ */

export interface ToImagesOptions {
  format: 'png' | 'jpeg' | 'webp';
  dpi: number;
  quality: number;
  color: 'color' | 'gray' | 'bw';
  transparent: boolean;
  /** По страницам, одной длинной картинкой или комиксом CBZ */
  layout: 'pages' | 'long' | 'cbz';
  pages?: string;
}

export async function toImages(file: PdfFile, o: ToImagesOptions, ctx: OpCtx): Promise<OutFile[]> {
  const mime = `image/${o.format}` as const;
  const ext = o.format === 'jpeg' ? 'jpg' : o.format;
  const name = baseName(file.name);
  return withPdfium(file, async (d) => {
    const list = [...pageSet(o.pages, d.pageCount)];
    const digits = Math.max(2, String(d.pageCount).length);
    const clear = o.transparent && o.format !== 'jpeg';
    const draw = (i: number, scale: number) => {
      const r = d.render(i, scale, { transparent: clear });
      return o.color === 'gray' ? fromGray(toGray(r), r.width, r.height) : o.color === 'bw' ? threshold(r) : r;
    };
    if (o.layout === 'long') {
      const sizes = list.map((i) => d.page(i));
      const W = Math.max(...sizes.map((s) => s.width));
      const H = sizes.reduce((s, p) => s + (p.height * W) / p.width, 0);
      // Браузеры не умеют картинки выше 65 535 точек, WebP — выше 16 383
      const cap = o.format === 'webp' ? 16000 : 60000;
      const scale = Math.min(o.dpi / 72, cap / H, Math.sqrt(180_000_000 / (W * H)));
      const width = Math.round(W * scale);
      const parts = [];
      for (const [k, i] of list.entries()) {
        ctx.progress(k / list.length, t`Страница ${i + 1}`);
        parts.push(draw(i, (scale * W) / d.page(i).width));
      }
      const height = parts.reduce((s, p) => s + p.height, 0);
      const data = new Uint8ClampedArray(width * height * 4);
      if (!clear) data.fill(255);
      let y = 0;
      for (const p of parts) {
        const w = Math.min(width, p.width);
        for (let r = 0; r < p.height; r++) data.set(p.data.subarray(r * p.width * 4, (r * p.width + w) * 4), (y + r) * width * 4);
        y += p.height;
      }
      const lowered = scale < (o.dpi / 72) * 0.98 ? t`разрешение снижено до ${Math.round(scale * 72)} dpi, иначе картинка не откроется` : undefined;
      return [{ name: `${name}.${ext}`, bytes: await env().encodeImage({ width, height, data }, mime, o.quality), mime, note: lowered }];
    }
    const out: OutFile[] = [];
    for (const [k, i] of list.entries()) {
      ctx.progress(k / list.length, t`Страница ${i + 1}`);
      out.push({ name: `${name}-${String(i + 1).padStart(digits, '0')}.${ext}`, bytes: await env().encodeImage(draw(i, o.dpi / 72), mime, o.quality), mime });
    }
    if (o.layout === 'cbz') {
      const zip: Zippable = {};
      out.forEach((f, k) => (zip[`${String(k + 1).padStart(4, '0')}.${ext}`] = [f.bytes, { level: 0 }]));
      return [{ name: `${name}.cbz`, bytes: zipSync(zip), mime: MIME.cbz }];
    }
    return out;
  });
}

/** Достать из файла исходные картинки: фотографии отдаём байт в байт, без пережатия */
export async function extractImages(file: PdfFile, o: { minSize: number; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const name = baseName(file.name);
  return withPdfium({ name: file.name, bytes: await plain(file) }, async (d) => {
    const seen = new Set<string>();
    const out: OutFile[] = [];
    for (const i of pageSet(o.pages, d.pageCount)) {
      ctx.progress(i / d.pageCount, t`Страница ${i + 1}`);
      for (const m of d.images(i)) {
        if (Math.min(m.width, m.height) < o.minSize) continue;
        const r = d.extractImage(i, m.index);
        if (!r) continue;
        const bytes = r.jpeg ?? (await env().encodeImage(r.raster!, 'image/png'));
        const key = `${bytes.length}|${m.width}x${m.height}|${bytes.subarray(bytes.length >> 1, (bytes.length >> 1) + 32).join()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ name: t`${name}-стр${i + 1}-${out.length + 1}.${r.jpeg ? 'jpg' : 'png'}`, bytes, mime: r.jpeg ? 'image/jpeg' : 'image/png', note: `${m.width} × ${m.height}` });
      }
    }
    if (!out.length) throw new UserError(t`В «${file.name}» нет картинок${o.minSize > 1 ? t` крупнее ${o.minSize} точек` : ''}`);
    return out;
  });
}

/* ------------------------------ Текст ------------------------------ */

const emptyText = (file: PdfFile) => new UserError(t`В «${file.name}» нет текста: похоже, это скан. Сначала распознайте его.`, 'no-text');

export async function toText(file: PdfFile, o: { layout: 'flow' | 'lines'; dropRunning: boolean; pageMarks: boolean; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  let body: string;
  if (o.layout === 'lines') {
    body = await withPdfium({ name: file.name, bytes: await plain(file) }, (d) =>
      [...pageSet(o.pages, d.pageCount)].map((i) => (o.pageMarks ? `--- ${i + 1} ---\n` : '') + placedText(pageLines(d.glyphs(i)))).join(o.pageMarks ? '\n\n' : '\n\f'),
    );
  } else {
    const flow = await readFlow(file, { pages: o.pages, pictures: false, dropRunning: o.dropRunning, joinPages: !o.pageMarks }, ctx);
    body = flow.pages.map((p) => (o.pageMarks ? `--- ${p.index + 1} ---\n\n` : '') + p.blocks.map(blockText).join('\n\n')).filter(Boolean).join('\n\n');
  }
  if (!/[\p{L}\p{N}]/u.test(body.replace(/--- \d+ ---/g, ''))) throw emptyText(file);
  return [{ name: `${baseName(file.name)}.txt`, bytes: text8('\ufeff' + body.trim() + '\n'), mime: MIME.txt }];
}

/** Весь текст подряд: по нему узнаём язык документа */
const flowText = (pages: FlowPage[]) => pages.flatMap((p) => p.blocks.map(blockText)).join('\n');

function blockText(b: FlowBlock): string {
  if (b.kind === 'paragraph') return paragraphText(b);
  if (b.kind === 'table') return b.rows.map((r) => r.cells.map((c) => c.text).join('\t')).join('\n');
  return '';
}

/** Строки с пробелами вместо отступов: колонки остаются на своих местах */
function placedText(lines: Line[]): string {
  const [straight] = leveled(lines.filter((l) => l.angle < 1 || l.angle > 359));
  if (!straight.length) return '';
  const char = mainSize(straight) * 0.5;
  const left = Math.min(...straight.map((l) => l.x));
  const rows: { by: number; parts: Line[] }[] = [];
  for (const l of [...straight].sort((a, b) => a.by - b.by || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.by - l.by) < l.size * 0.5) row.parts.push(l);
    else rows.push({ by: l.by, parts: [l] });
  }
  const out: string[] = [];
  rows.forEach((r, i) => {
    if (i && r.by - rows[i - 1].by > r.parts[0].size * 2.1) out.push('');
    let s = '';
    for (const p of r.parts.sort((a, b) => a.x - b.x)) {
      const at = Math.round((p.x - left) / char);
      s = s.padEnd(Math.max(s ? s.length + 2 : 0, at)) + p.text;
    }
    out.push(s);
  });
  return out.join('\n');
}

export async function toMarkdown(file: PdfFile, o: { pictures: boolean; dropRunning: boolean; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const flow = await readFlow(file, { pages: o.pages, pictures: o.pictures, dropRunning: o.dropRunning, joinPages: true }, ctx);
  const files: OutFile[] = [];
  const md = flow.pages.flatMap((p) => p.blocks).map((b) => {
    if (b.kind === 'table') return mdTable(b);
    if (b.kind === 'picture') {
      const name = t`картинка-${files.length + 1}.${b.mime === 'image/png' ? 'png' : 'jpg'}`;
      files.push({ name, bytes: b.bytes, mime: b.mime });
      return `![](${encodeURI(name)})`;
    }
    const line = mdSpans(paragraphSpans(b), !b.heading);
    if (b.heading) return `${'#'.repeat(b.heading)} ${line}`;
    if (b.list === 'bullet') return `- ${line.replace(/^(\*\*|\*)?[•●▪■◦○–—‣∙·*-]\s+/, '$1')}`;
    return b.list === 'number' ? line : line.replace(/^(#|>|\+|-)(?=\s)/, '\\$1');
  });
  if (!md.length) throw emptyText(file);
  const joined = md.reduce((s, x, i) => s + (i ? (/^(- |\d+[.)] )/.test(x) && /^(- |\d+[.)] )/.test(md[i - 1]) ? '\n' : '\n\n') : '') + x, '');
  return [{ name: `${baseName(file.name)}.md`, bytes: text8(joined + '\n'), mime: MIME.md }, ...files];
}

function mdSpans(spans: Span[], styles: boolean): string {
  return spans.map((s) => {
    const t = s.text.replace(/([*_`[\]<>\\])/g, '\\$1');
    const mark = !styles ? '' : (s.bold ? '**' : '') + (s.italic ? '*' : '');
    const [, a, core, z] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t)!;
    const inner = mark && core ? mark + core + [...mark].reverse().join('') : core;
    return a + (safe(s.href) && core ? `[${inner}](${s.href!.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)})` : inner) + z;
  }).join('').trim();
}

const mdTable = (t: TableBlock) => {
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ') || ' ';
  const row = (r: TableBlock['rows'][number]) => `| ${r.cells.map((c) => cell(c.text)).join(' | ')} |`;
  return [row(t.rows[0]), `|${t.columns.map(() => ' --- |').join('')}`, ...t.rows.slice(1).map(row)].join('\n');
};

/* ------------------------------ HTML ------------------------------ */

export async function toHtml(file: PdfFile, o: { mode: 'exact' | 'flow'; pictures: boolean; dropRunning: boolean; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const title = xml(baseName(file.name));
  const head = (css: string, text: string) => `<!doctype html>\n<html lang="${tongue(text) || lang()}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title}</title>\n<style>${css}</style>\n</head>\n<body>\n`;
  if (o.mode === 'flow') {
    const flow = await readFlow(file, { pages: o.pages, pictures: o.pictures, dropRunning: o.dropRunning, joinPages: true }, ctx);
    const html = flowHtml(flow.pages, flow.body, (p) => `data:${p.mime};base64,${b64(p.bytes)}`);
    const css = 'body{max-width:46rem;margin:2rem auto;padding:0 1rem;font:1rem/1.55 Georgia,"Times New Roman",serif;color:#1d2321}img{max-width:100%;height:auto}table{border-collapse:collapse;margin:1em 0}td,th{border:1px solid #b9bfbb;padding:.3em .6em;text-align:left;vertical-align:top}h1,h2,h3{line-height:1.25}';
    return [{ name: `${baseName(file.name)}.html`, bytes: text8(head(css, flowText(flow.pages)) + html + '\n</body>\n</html>\n'), mime: MIME.html }];
  }
  const src = await flattened(file);
  let words = '';
  const pages = await withPdfium(src, async (d) => {
    const list = [...pageSet(o.pages, d.pageCount)];
    const seen = await eachPage(list, (i) => seenGlyphs(d, i));
    const lines = seen.map((s) => pageLines(s.glyphs));
    words = lines.flat().map((l) => l.text).join('\n');
    const backs = await backgrounds(d, list, 144, ctx, seen.map((s) => s.patches));
    return list.map((i, k) => {
      const { width, height } = d.page(i);
      const spans = lines[k].flatMap((l) => l.words.length && (l.angle < 1 || l.angle > 359) ? [exactLine(l)] : l.words.map((w) => exactLine({ ...l, words: [w], text: w.text, x: w.x, w: w.w, by: w.by, y: w.y, spans: [{ ...l.spans[0], text: w.text }] })));
      return `<section style="width:${width.toFixed(1)}pt;height:${height.toFixed(1)}pt${backs[k] ? `;background-image:url(data:${backs[k]!.mime};base64,${b64(backs[k]!.bytes)})` : ''}">\n${spans.join('\n')}\n</section>`;
    });
  });
  const css = 'body{margin:0;background:#dfe3e0}section{position:relative;margin:16px auto;background:#fff center/100% 100% no-repeat;overflow:hidden;box-shadow:0 1px 6px #0003}section span{position:absolute;white-space:pre;line-height:1;transform-origin:0 0}@media print{body{background:none}section{margin:0;box-shadow:none;break-after:page}}';
  // Ширину строк подгоняем в браузере: шрифты у читателя могут отличаться от исходных
  const fit = '<script>for(const s of document.querySelectorAll("span[data-w]")){const w=s.getBoundingClientRect().width;if(w)s.style.transform+=" scaleX("+(+s.dataset.w*96/72/w)+")"}</script>';
  return [{ name: `${baseName(file.name)}.html`, bytes: text8(head(css, words) + pages.join('\n') + '\n' + fit + '\n</body>\n</html>\n'), mime: MIME.html }];
}

function exactLine(l: Line): string {
  const inner = l.spans.map((s) => {
    const css = [s.bold !== l.bold && `font-weight:${s.bold ? 700 : 400}`, s.italic !== l.italic && `font-style:${s.italic ? 'italic' : 'normal'}`, s.color !== l.color && `color:${s.color}`, Math.abs(s.size - l.size) > 0.6 && `font-size:${s.size.toFixed(1)}pt`].filter(Boolean).join(';');
    return css ? `<b style="font-weight:inherit;${css}">${xml(s.text)}</b>` : xml(s.text);
  }).join('');
  const font = family(matchFamily(l.font, l)).kind === 'mono' ? '"Courier New",monospace' : l.serif ? '"Times New Roman",serif' : 'Arial,sans-serif';
  const turn = l.angle && !(l.angle > 359) ? `;transform:rotate(${l.angle}deg)` : '';
  return `<span data-w="${(turn ? Math.max(l.w, l.h) : l.w).toFixed(1)}" style="left:${l.x.toFixed(1)}pt;top:${(l.by - l.size * 0.86).toFixed(1)}pt;font:${l.italic ? 'italic ' : ''}${l.bold ? '700 ' : ''}${l.size.toFixed(1)}pt/1 ${xml(font).replace(/&quot;/g, "'")};color:${l.color}${turn}">${inner}</span>`;
}

/** Страницы по очереди: движок один, и снимок каждой занимает много памяти */
async function eachPage<T>(list: number[], fn: (i: number) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (const i of list) out.push(await fn(i));
  return out;
}

/** Страницы без текста: фон для HTML и презентаций. Буквы скана нарисованы, на их месте появляется чистая бумага. */
async function backgrounds(d: PdfiumDoc, list: number[], dpi: number, ctx: OpCtx, patches: Patch[][]): Promise<({ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' } | null)[]> {
  const out: ({ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' } | null)[] = [];
  for (const [k, i] of list.entries()) {
    ctx.progress((0.8 * k) / list.length, t`Страница ${i + 1}`);
    const r = d.bared(i, dpi / 72, patches[k], { without: [1] });
    const tones = palette(r);
    if (!tones) out.push(null);
    else {
      const mime = tones > 200 ? 'image/jpeg' : 'image/png';
      out.push({ bytes: await env().encodeImage(r, mime, 0.85), mime });
    }
  }
  return out;
}

/** 0 — чистый лист, иначе примерное число цветов */
function palette(r: Raster): number {
  const set = new Set<number>();
  let ink = false;
  for (let p = 0; p < r.data.length; p += 4) {
    const v = (r.data[p] >> 3) * 1024 + (r.data[p + 1] >> 3) * 32 + (r.data[p + 2] >> 3);
    if (v !== 32767) ink = true;
    if (set.size < 300) set.add(v);
  }
  return ink ? set.size : 0;
}

type Pic = Extract<FlowBlock, { kind: 'picture' }>;

/** Абзацы → HTML. Списки собираем в ul и ol, таблицы остаются таблицами. */
function flowHtml(pages: FlowPage[], body: number, src: (p: Pic) => string, close = ''): string {
  const out: string[] = [];
  let list: string | null = null;
  const endList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const b of pages.flatMap((p) => p.blocks)) {
    if (b.kind === 'paragraph' && b.list) {
      const tag = b.list === 'bullet' ? 'ul' : 'ol';
      if (list !== tag) {
        endList();
        const start = b.list === 'number' ? /^\d+/.exec(b.lines[0].text)?.[0] : undefined;
        out.push(`<${tag}${start && start !== '1' ? ` start="${start}"` : ''}>`);
        list = tag;
      }
      out.push(`<li>${htmlSpans(trimMarker(paragraphSpans(b)), body)}</li>`);
      continue;
    }
    endList();
    if (b.kind === 'picture') out.push(`<p><img src="${src(b)}" width="${Math.round(b.w * 1.333)}" alt=""${close}></p>`);
    else if (b.kind === 'table') out.push(`<table>\n${b.rows.map((r) => `<tr>${r.cells.map((c) => `<td>${htmlSpans(c.spans, body)}</td>`).join('')}</tr>`).join('\n')}\n</table>`);
    else {
      const tag = b.heading ? `h${b.heading}` : 'p';
      const align = b.align === 'center' || b.align === 'right' ? ` style="text-align:${b.align}"` : '';
      out.push(`<${tag}${align}>${htmlSpans(paragraphSpans(b), body, !!b.heading)}</${tag}>`);
    }
  }
  endList();
  return out.join('\n');
}

function trimMarker(spans: Span[]): Span[] {
  const [first, ...rest] = spans;
  return [{ ...first, text: first.text.replace(/^(?:[•●▪■◦○–—‣∙·*-]|(?:\d{1,3}|[a-zа-я])[.)])\s+/i, '') }, ...rest].filter((s) => s.text);
}

/** В чужом документе ссылка может оказаться скриптом: такие не переносим */
const safe = (href: string | undefined) => (href && /^(https?|mailto|tel|ftp):/i.test(href) ? href : undefined);
const anchor = (inner: string, href: string | undefined) => (safe(href) ? `<a href="${xml(href!)}">${inner}</a>` : inner);

/** Цвет букв на белом листе. Белые буквы с тёмной полосы там пропали бы, поэтому становятся обычными. */
function onWhite(color: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2);
  return r * 0.21 + g * 0.72 + b * 0.07 > 0.79 ? '#000000' : color;
}

const htmlSpans = (spans: Span[], body: number, heading = false) => spans.map((s) => {
  let t = xml(s.text);
  const color = onWhite(s.color);
  if (color !== '#000000' && !/^#([0-3]\d){3}$/.test(color)) t = `<span style="color:${color}">${t}</span>`;
  if (!heading && s.size < body * 0.85) t = `<small>${t}</small>`;
  if (s.italic) t = `<em>${t}</em>`;
  if (s.bold && !heading) t = `<strong>${t}</strong>`;
  return anchor(t, s.href);
}).join('').trim();

export function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/* ------------------------------ EPUB ------------------------------ */

export async function toEpub(file: PdfFile, o: { title?: string; author?: string; pictures: boolean; dropRunning: boolean }, ctx: OpCtx): Promise<OutFile[]> {
  const flow = await readFlow(file, { pictures: o.pictures, dropRunning: o.dropRunning, joinPages: true }, ctx);
  const blocks = flow.pages.flatMap((p) => p.blocks);
  if (!blocks.length) throw emptyText(file);
  const title = o.title?.trim() || baseName(file.name);
  const speech = tongue(flowText(flow.pages)) || lang();
  const top = Math.min(...blocks.map((b) => (b.kind === 'paragraph' && b.heading ? b.heading : 9)));
  const chapters: { title: string; blocks: FlowBlock[] }[] = [];
  for (const b of blocks) {
    const start = b.kind === 'paragraph' && b.heading === top;
    if (start || !chapters.length) chapters.push({ title: start ? paragraphText(b as Paragraph) : title, blocks: [] });
    chapters.at(-1)!.blocks.push(b);
  }
  const zip: Zippable = { mimetype: [strToU8('application/epub+zip'), { level: 0 }] };
  zip['META-INF/container.xml'] = strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const items: string[] = [];
  const cover = await withPdfium({ name: file.name, bytes: await plain(file) }, (d) => env().encodeImage(d.render(0, Math.min(3, 1200 / d.page(0).height)), 'image/jpeg', 0.82));
  zip['OEBPS/cover.jpg'] = [cover, { level: 0 }];
  items.push('<item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>');
  let n = 0;
  chapters.forEach((c, i) => {
    const page: FlowPage = { index: 0, width: 0, height: 0, scan: false, blocks: c.blocks };
    const html = flowHtml([page], flow.body, (p) => {
      const name = `img${++n}.${p.mime === 'image/png' ? 'png' : 'jpg'}`;
      zip[`OEBPS/${name}`] = [p.bytes, { level: 0 }];
      items.push(`<item id="i${n}" href="${name}" media-type="${p.mime}"/>`);
      return name;
    }, '/');
    zip[`OEBPS/ch${i + 1}.xhtml`] = strToU8(`<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${speech}"><head><title>${xml(c.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>\n${html}\n</body></html>`);
    items.push(`<item id="c${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`);
  });
  const id = crypto.randomUUID();
  zip['OEBPS/style.css'] = strToU8('body{line-height:1.5}img{max-width:100%}table{border-collapse:collapse}td{border:1px solid #999;padding:.2em .5em;vertical-align:top}');
  zip['OEBPS/nav.xhtml'] = strToU8(t`<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Содержание</title></head><body><nav epub:type="toc"><h1>Содержание</h1><ol>${chapters.map((c, i) => `<li><a href="ch${i + 1}.xhtml">${xml(c.title)}</a></li>`).join('')}</ol></nav></body></html>`);
  zip['OEBPS/toc.ncx'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="urn:uuid:${id}"/></head><docTitle><text>${xml(title)}</text></docTitle><navMap>${chapters.map((c, i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${xml(c.title)}</text></navLabel><content src="ch${i + 1}.xhtml"/></navPoint>`).join('')}</navMap></ncx>`);
  zip['OEBPS/content.opf'] = strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:${id}</dc:identifier><dc:title>${xml(title)}</dc:title><dc:language>${speech}</dc:language>${o.author ? `<dc:creator>${xml(o.author)}</dc:creator>` : ''}<meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta><meta name="cover" content="cover"/></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/>${items.join('')}</manifest><spine toc="ncx">${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`);
  return [{ name: `${safeName(title)}.epub`, bytes: zipSync(zip), mime: MIME.epub, note: t`глав: ${chapters.length}` }];
}

/* ------------------------------ Word ------------------------------ */

export async function toDocx(file: PdfFile, o: { pictures: boolean; dropRunning: boolean; pageBreaks: boolean; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const D = await import('docx');
  const flow = await readFlow(file, { pages: o.pages, pictures: o.pictures, dropRunning: o.dropRunning, joinPages: !o.pageBreaks }, ctx);
  const usable = flow.pages.filter((p) => p.blocks.length);
  if (!usable.length) throw emptyText(file);
  const first = usable[0];
  const texts = usable.filter((p) => !p.scan).flatMap((p) => p.blocks.map((b) => ({ b, p })));
  const pick = (fn: (x: (typeof texts)[number]) => number, fallback: number) => {
    const v = texts.map(fn).sort((a, b) => a - b);
    return Math.min(110, Math.max(18, v.length ? v[Math.floor(v.length * 0.05)] : fallback));
  };
  const margin = { left: pick(({ b }) => b.x, 40), right: pick(({ b, p }) => p.width - b.x - b.w, 40), top: pick(({ b }) => b.y, 40), bottom: pick(({ b, p }) => p.height - b.y - b.h, 40) };
  const room = first.width - margin.left - margin.right;
  const tw = (pt: number) => Math.round(pt * 20);

  const run = (s: Span) => {
    const color = onWhite(s.color);
    return new D.TextRun({
      text: s.text, bold: s.bold || undefined, italics: s.italic || undefined,
      size: Math.max(2, Math.round(s.size * 2)), font: officeFont(s.font, s), color: color === '#000000' ? undefined : color.slice(1),
    });
  };
  const linked = (s: Span) => (safe(s.href) ? new D.ExternalHyperlink({ link: s.href!, children: [run(s)] }) : run(s));
  const para = (b: Paragraph, pageBreakBefore: boolean, prevBottom: number | null) => {
    const lead = b.lines.length > 1 ? (b.lines.at(-1)!.by - b.lines[0].by) / (b.lines.length - 1) : b.size * 1.18;
    const gap = prevBottom === null ? 0 : Math.max(0, Math.min(40, b.y - prevBottom - Math.max(0, lead - b.size)));
    const align = { left: D.AlignmentType.LEFT, center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT, justify: D.AlignmentType.JUSTIFIED }[b.align];
    const free = b.align === 'left' || b.align === 'justify';
    let left = free ? Math.max(0, Math.min(...b.lines.map((l) => l.x)) - margin.left) : 0;
    let red = free && b.lines.length > 1 ? b.indent : 0;
    // Одинокая строка с небольшим отступом — это красная строка, а не сдвинутый абзац
    if (free && b.lines.length === 1 && left > 3 && left < 60 && !b.list && !b.heading) [left, red] = [0, left];
    return new D.Paragraph({
      children: paragraphSpans(b).map(linked), alignment: align, pageBreakBefore,
      heading: b.heading ? [D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3][b.heading - 1] : undefined,
      spacing: { before: tw(gap), after: 0, line: Math.round(Math.min(2.5, Math.max(0.9, lead / (b.size * 1.16))) * 240) },
      indent: { left: left > 3 && left < room * 0.8 ? tw(left) : 0, firstLine: red > 3 ? tw(red) : 0 },
    });
  };
  const line = { style: D.BorderStyle.SINGLE, size: 4, color: 'A0A6A2' };
  const table = (t: TableBlock) => {
    const raw = t.columns.map((c, i) => Math.max(24, (t.columns[i + 1] ?? 0) - c, t.ends[i] - c + 14));
    const k = Math.min(1, room / raw.reduce((a, b) => a + b, 0));
    const widths = raw.map((w) => tw(w * k));
    return new D.Table({
      width: { size: widths.reduce((a, b) => a + b, 0), type: D.WidthType.DXA }, columnWidths: widths, layout: D.TableLayoutType.FIXED,
      borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line },
      rows: t.rows.map((r) => new D.TableRow({ children: r.cells.map((c, i) => new D.TableCell({ width: { size: widths[i], type: D.WidthType.DXA }, margins: { left: 80, right: 80, top: 30, bottom: 30 }, children: [new D.Paragraph({ children: c.spans.map((s, j) => linked(j ? { ...s, text: ' ' + s.text } : s)) })] })) })),
    });
  };
  const picture = (b: Pic, page: FlowPage, pageBreakBefore: boolean) => {
    const maxH = page.height - margin.top - margin.bottom - 12;
    const k = Math.min(1, room / b.w, maxH / b.h);
    const right = page.width - b.x - b.w;
    const center = Math.abs(b.x - right) < 30;
    return new D.Paragraph({
      pageBreakBefore, spacing: { before: 60, after: 60 }, alignment: page.scan || center ? D.AlignmentType.CENTER : b.x > page.width / 2 ? D.AlignmentType.RIGHT : D.AlignmentType.LEFT,
      children: [new D.ImageRun({ type: b.mime === 'image/png' ? 'png' : 'jpg', data: b.bytes, transformation: { width: Math.round((b.w * k * 96) / 72), height: Math.round((b.h * k * 96) / 72) } } as never)],
    });
  };
  const children: InstanceType<typeof D.Paragraph | typeof D.Table>[] = [];
  usable.forEach((p, i) => {
    let bottom: number | null = null;
    p.blocks.forEach((b, k) => {
      const brk = i > 0 && k === 0 && (o.pageBreaks || p.scan || usable[i - 1].scan);
      if (b.kind === 'paragraph') children.push(para(b, brk, bottom));
      else if (b.kind === 'picture') children.push(picture(b, p, brk));
      else {
        const gap = bottom === null ? 0 : Math.min(40, b.y - bottom);
        if (brk || gap > 4) children.push(new D.Paragraph({ pageBreakBefore: brk, spacing: { before: 0, after: 0, line: Math.max(20, tw(gap)), lineRule: D.LineRuleType.EXACT } }));
        children.push(table(b), new D.Paragraph({ children: [], spacing: { after: 0, line: 120 } }));
      }
      bottom = b.y + b.h;
    });
  });
  const main = usable.flatMap((p) => p.blocks).find((b): b is Paragraph => b.kind === 'paragraph' && !b.heading);
  const font = main ? officeFont(main.lines[0].font, main.lines[0]) : 'Times New Roman';
  const heading = (n: number) => ({ run: { size: Math.round(flow.body * [1.7, 1.4, 1.15][n] * 2), bold: true, font, color: '1D2321' }, paragraph: { spacing: { before: 160, after: 80 } } });
  const doc = new D.Document({
    creator: 'Listo', title: baseName(file.name),
    styles: { default: { document: { run: { font, size: Math.round(flow.body * 2) } }, heading1: heading(0), heading2: heading(1), heading3: heading(2) } },
    sections: [{ properties: { page: { size: { width: tw(Math.min(first.width, first.height)), height: tw(Math.max(first.width, first.height)), orientation: first.width > first.height ? D.PageOrientation.LANDSCAPE : D.PageOrientation.PORTRAIT }, margin: { left: tw(margin.left), right: tw(margin.right), top: tw(margin.top), bottom: tw(margin.bottom) } } }, children }],
  });
  const scans = usable.filter((p) => p.scan).length;
  const bytes = new Uint8Array(await D.Packer.toArrayBuffer(doc));
  return [{ name: `${baseName(file.name)}.docx`, bytes, mime: MIME.docx, note: scans ? t`${scans} ${plural(scans, 'страница вставлена', 'страницы вставлены', 'страниц вставлено')} картинкой: на них нет текста` : undefined }];
}

/* ------------------------------ Excel ------------------------------ */

type TableMode = 'tables' | 'all' | 'auto';

/** auto — таблицы, а если их нет, весь текст построчно */
async function readTables(file: PdfFile, o: { mode: TableMode; pages?: string }, ctx: OpCtx): Promise<Sheet[]> {
  const flow = await readFlow(file, { pages: o.pages, pictures: false, dropRunning: true, joinPages: false }, ctx);
  if (!flow.pages.some((p) => p.blocks.length)) throw emptyText(file);
  const whole = () => flow.pages.filter((p) => p.blocks.length).map((p) => ({
    name: t`Стр. ${p.index + 1}`,
    rows: p.blocks.flatMap((b) => (b.kind === 'table' ? [...b.rows.map((r) => r.cells.map((c) => c.text)), []] : b.kind === 'paragraph' ? [[paragraphText(b)]] : [])),
  }));
  if (o.mode === 'all') return whole();
  const found: { page: number; columns: number[]; rows: string[][] }[] = [];
  for (const p of flow.pages) {
    p.blocks.forEach((b, k) => {
      if (b.kind !== 'table') return;
      const rows = b.rows.map((r) => r.cells.map((c) => c.text));
      const last = found.at(-1);
      // Таблица продолжается на следующей странице: столько же колонок и она первая на листе
      if (last && k === 0 && last.page === p.index - 1 && last.columns.length === b.columns.length && last.columns.every((c, i) => Math.abs(c - b.columns[i]) < 14)) {
        const same = rows[0].join('|') === last.rows[0].join('|');
        last.rows.push(...(same ? rows.slice(1) : rows));
        last.page = p.index;
      } else found.push({ page: p.index, columns: b.columns, rows });
    });
  }
  if (!found.length && o.mode === 'auto') return whole();
  if (!found.length) throw new UserError(t`В «${file.name}» не нашлось таблиц. Выберите «Весь текст», чтобы перенести страницы целиком.`);
  return found.map((x, i) => ({ name: t`Таблица ${i + 1}`, rows: x.rows, header: x.rows[0].every((c) => c && !/^[\d\s.,%-]+$/.test(c)) }));
}

export async function toXlsx(file: PdfFile, o: { mode: TableMode; numbers: boolean; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const sheets = await readTables(file, o, ctx);
  return [{ name: `${baseName(file.name)}.xlsx`, bytes: writeXlsx(sheets, { numbers: o.numbers }), mime: MIME.xlsx, note: o.mode === 'tables' ? t`таблиц: ${sheets.length}` : undefined }];
}

export async function toCsvFiles(file: PdfFile, o: { mode: 'tables' | 'all'; separator: string; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const sheets = await readTables(file, o, ctx);
  const sep = o.separator === 'tab' ? '\t' : o.separator;
  return sheets.map((s, i) => ({ name: `${baseName(file.name)}${sheets.length > 1 ? `-${i + 1}` : ''}.csv`, bytes: text8(toCsv(s.rows, sep)), mime: MIME.csv }));
}

/* ------------------------------ PowerPoint ------------------------------ */

export async function toPptx(file: PdfFile, o: { editable: boolean; dpi: number; pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const { default: Pptx } = await import('pptxgenjs');
  const src = await flattened(file);
  const deck = new Pptx();
  deck.title = baseName(file.name);
  await withPdfium(src, async (d) => {
    const list = [...pageSet(o.pages, d.pageCount)];
    const seen = o.editable ? await eachPage(list, (i) => seenGlyphs(d, i)) : [];
    const lines = seen.map((s) => pageLines(s.glyphs));
    const size = d.page(list[0]);
    // PowerPoint не принимает слайды больше 56 дюймов
    const unit = 1 / 72 / Math.max(1, Math.max(size.width, size.height) / 72 / 50);
    const [W, H] = [size.width * unit, size.height * unit];
    deck.defineLayout({ name: 'pdf', width: W, height: H });
    deck.layout = 'pdf';
    const backs = o.editable ? await backgrounds(d, list, o.dpi, ctx, seen.map((s) => s.patches)) : [];
    for (const [k, i] of list.entries()) {
      ctx.progress(0.8 + (0.2 * k) / list.length, t`Слайд ${k + 1}`);
      const p = d.page(i);
      const s = Math.min(W / p.width, H / p.height);
      const [ox, oy] = [(W - p.width * s) / 2, (H - p.height * s) / 2];
      const slide = deck.addSlide();
      const back = o.editable ? backs[k] : { bytes: await env().encodeImage(d.render(i, o.dpi / 72), 'image/jpeg', 0.88), mime: 'image/jpeg' };
      if (back) slide.addImage({ data: `data:${back.mime};base64,${b64(back.bytes)}`, x: ox, y: oy, w: p.width * s, h: p.height * s });
      for (const l of lines[k] ?? []) {
        const turned = l.angle > 1 && l.angle < 359;
        const long = turned ? Math.max(l.w, l.h) : l.w;
        const h = l.size * 1.25;
        const [cx, cy] = [l.x + l.w / 2, turned ? l.y + l.h / 2 : l.by - l.size * 0.33];
        const w = long * 1.04 + l.size * 0.5;
        slide.addText(l.spans.map((q) => ({ text: q.text, options: { bold: q.bold, italic: q.italic, color: q.color.slice(1), fontSize: Math.max(1, Math.round(q.size * s * 72 * 10) / 10), fontFace: officeFont(q.font, q) } })), {
          x: ox + (cx - (turned ? w / 2 : long / 2)) * s, y: oy + (cy - h / 2) * s, w: w * s, h: h * s,
          margin: 0, wrap: false, valign: 'middle', align: 'left', rotate: turned ? Math.round(l.angle) : 0,
        });
      }
    }
  });
  const bytes = (await deck.write({ outputType: 'uint8array' })) as Uint8Array;
  return [{ name: `${baseName(file.name)}.pptx`, bytes: new Uint8Array(bytes), mime: MIME.pptx }];
}
