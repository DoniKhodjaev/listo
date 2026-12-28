import { t } from '@/i18n';
import { env, type OpCtx, type PdfFile } from './env';
import { withPdfium, type Box, type Glyph, type PdfiumDoc } from './pdfium';
import { mainSize, pageBlocks, pageLines, type Block, type Line, type Paragraph } from './layout';
import { pageSet } from './pages';
import { loadPdf } from './doc';
import { readLinks, type PageLink } from './outline';
import { plain } from './ops/organize';
import { seenGlyphs } from './scanned';

/** Содержимое PDF в порядке чтения: абзацы, таблицы, картинки. Основа для Word, HTML, Markdown и EPUB. */

export interface Picture extends Box {
  kind: 'picture';
  bytes: Uint8Array;
  mime: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

export type FlowBlock = Block | Picture;

export interface FlowPage {
  index: number;
  width: number;
  height: number;
  blocks: FlowBlock[];
  /** Страница без текста: скан или рисунок */
  scan: boolean;
}

export interface FlowOptions {
  pages?: string;
  pictures: boolean;
  /** Убрать повторяющиеся колонтитулы и номера страниц */
  dropRunning: boolean;
  /** Склеить абзац, разорванный между страницами */
  joinPages: boolean;
}

export interface Flow {
  pages: FlowPage[];
  body: number;
}

function markLinks(glyphs: Glyph[], links: PageLink[]): Glyph[] {
  if (links.length) for (const g of glyphs) {
    const [x, y] = [g.x + g.w / 2, g.y + g.h / 2];
    g.href = links.find(({ box: b }) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.url;
  }
  return glyphs;
}

export async function readFlow(file: PdfFile, o: FlowOptions, ctx: OpCtx): Promise<Flow> {
  const bytes = await plain(file);
  const links = readLinks(await loadPdf({ name: file.name, bytes })).filter((l) => l.url);
  return withPdfium({ name: file.name, bytes }, async (d) => {
    const list = [...pageSet(o.pages, d.pageCount)].sort((a, b) => a - b);
    const glyphs = new Map<number, Glyph[]>();
    const lines = new Map<number, Line[]>();
    for (const i of list) {
      ctx.progress((0.4 * i) / d.pageCount, t`Читаю страницу ${i + 1}`);
      const g = markLinks((await seenGlyphs(d, i)).glyphs, links.filter((l) => l.page === i));
      glyphs.set(i, g);
      lines.set(i, pageLines(g));
    }
    const body = mainSize([...lines.values()].flat());
    const running = o.dropRunning ? findRunning(d, lines, body) : new Set<string>();
    const pages: FlowPage[] = [];
    for (const i of list) {
      ctx.progress(0.4 + (0.5 * i) / d.pageCount, t`Разбираю страницу ${i + 1}`);
      const { width, height } = d.page(i);
      const drop = lines.get(i)!.filter((l) => running.has(runningKey(l, height, body)));
      const kept = drop.length ? glyphs.get(i)!.filter((g) => !drop.some((l) => g.by >= l.y - 1 && g.by <= l.y + l.h + 1 && g.x >= l.x - 1 && g.x + g.w <= l.x + l.w + 1)) : glyphs.get(i)!;
      const blocks: FlowBlock[] = pageBlocks(kept, width, body);
      const scan = !blocks.length;
      if (o.pictures) {
        for (const p of scan ? await wholePage(d, i) : await pictures(d, i, width, height)) insertByPlace(blocks, p);
      }
      pages.push({ index: i, width, height, blocks, scan });
    }
    if (o.joinPages) joinAcross(pages);
    return { pages, body };
  });
}

/** Крупную строку вверху не трогаем: «Глава 1», «Глава 2» — это заголовки, а не колонтитул */
const runningKey = (l: Line, height: number, body: number) => {
  const zone = l.size > body * 1.05 ? '' : l.y < height * 0.09 ? 't' : l.y + l.h > height * 0.91 ? 'b' : '';
  return zone && zone + Math.round(l.y / 6) + l.text.replace(/\d+/g, '#').trim().toLowerCase();
};

function findRunning(d: PdfiumDoc, lines: Map<number, Line[]>, body: number): Set<string> {
  const count = new Map<string, number>();
  for (const [i, ls] of lines) {
    const { height } = d.page(i);
    for (const k of new Set(ls.map((l) => runningKey(l, height, body)))) if (k) count.set(k, (count.get(k) ?? 0) + 1);
  }
  const need = Math.max(3, lines.size * 0.4);
  return new Set([...count].filter(([, n]) => n >= need).map(([k]) => k));
}

async function wholePage(d: PdfiumDoc, i: number): Promise<Picture[]> {
  const { width, height } = d.page(i);
  const r = d.render(i, 150 / 72);
  let ink = false;
  for (let p = 0; p < r.data.length && !ink; p += 40) if (r.data[p] < 230 || r.data[p + 1] < 230) ink = true;
  if (!ink) return [];
  return [{ kind: 'picture', bytes: await env().encodeImage(r, 'image/jpeg', 0.85), mime: 'image/jpeg', width: r.width, height: r.height, x: 0, y: 0, w: width, h: height }];
}

async function pictures(d: PdfiumDoc, i: number, W: number, H: number): Promise<Picture[]> {
  const out: Picture[] = [];
  for (const m of d.images(i)) {
    const { box } = m;
    // Крошечные значки и подложка во весь лист в потоке текста только мешают
    if (box.w < 14 || box.h < 14 || (box.w > W * 0.92 && box.h > H * 0.92)) continue;
    // Берём отрисованный кусок страницы: так сохраняются маска, поворот и обрезка
    const scale = Math.min(3, Math.max(1, Math.min(m.width / box.w, 1800 / box.w)));
    const region = { x: Math.max(0, box.x), y: Math.max(0, box.y), w: 0, h: 0 };
    region.w = Math.min(W, box.x + box.w) - region.x;
    region.h = Math.min(H, box.y + box.h) - region.y;
    if (region.w < 14 || region.h < 14) continue;
    const r = d.render(i, scale, { annots: false, region });
    const photo = m.filter === 'DCTDecode' || m.filter === 'JPXDecode';
    out.push({ kind: 'picture', bytes: await env().encodeImage(r, photo ? 'image/jpeg' : 'image/png', 0.88), mime: photo ? 'image/jpeg' : 'image/png', width: r.width, height: r.height, ...region });
  }
  return out;
}

function insertByPlace(blocks: FlowBlock[], p: Picture): void {
  const mid = p.y + p.h / 2;
  const near = (b: FlowBlock) => b.x < p.x + p.w && b.x + b.w > p.x;
  const below = (b: FlowBlock) => b.y + b.h / 2 > mid;
  // Сначала смотрим на соседей в той же колонке, и только потом на всю страницу
  let at = blocks.findIndex((b) => near(b) && below(b));
  if (at < 0) at = blocks.findLastIndex((b) => near(b) && !below(b)) + 1 || blocks.findIndex(below);
  if (at < 0) blocks.push(p);
  else blocks.splice(at, 0, p);
}

function joinAcross(pages: FlowPage[]): void {
  for (let i = 0; i + 1 < pages.length; i++) {
    const last = pages[i].blocks.at(-1);
    const first = pages[i + 1].blocks[0];
    if (last?.kind !== 'paragraph' || first?.kind !== 'paragraph' || last.heading || first.heading || first.list) continue;
    if (Math.abs(last.size - first.size) > 0.8) continue;
    if (/[.!?:;»")…]$/.test(last.lines.at(-1)!.text) || !/^[\p{Ll}(«\d]/u.test(first.lines[0].text)) continue;
    (last as Paragraph).lines.push(...first.lines);
    pages[i + 1].blocks.shift();
  }
}

/** Имя шрифта, которое поймёт Word */
export function officeFont(name: string, f: { serif?: boolean; mono?: boolean }): string {
  const n = name.replace(/[-,](?:Bold|Italic|Regular|Oblique|Roman|Medium|Light|Semibold|Black)+.*$/i, '').replace(/(?:PS)?MT$/i, '');
  const known: [RegExp, string][] = [
    [/^times|liberation\s?serif|tinos/i, 'Times New Roman'],
    [/^arial\s?narrow/i, 'Arial Narrow'],
    [/^arial|helvetica|liberation\s?sans|arimo/i, 'Arial'],
    [/^courier|liberation\s?mono|cousine/i, 'Courier New'],
    [/^calibri|carlito/i, 'Calibri'],
    [/^cambria|caladea/i, 'Cambria'],
    [/^(verdana|tahoma|georgia|garamond|consolas|segoe\s?ui|trebuchet)/i, ''],
    [/^pt_?\s?sans/i, 'PT Sans'],
    [/^pt_?\s?serif/i, 'PT Serif'],
    [/^roboto/i, 'Roboto'],
    [/^open\s?sans/i, 'Open Sans'],
  ];
  for (const [re, title] of known) {
    const m = re.exec(n);
    if (m) return title || m[1][0].toUpperCase() + m[1].slice(1).replace(/([a-z])([A-Z])/g, '$1 $2');
  }
  if (f.mono) return 'Courier New';
  return f.serif ? 'Times New Roman' : 'Arial';
}
