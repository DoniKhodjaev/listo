// Перебирает все настройки всех инструментов: каждый вариант должен что-то менять в результате.
import { PDFName, PDFString, rgb, TextRenderingMode } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';
import { runTool } from '@/app/run';
import { loadPdf, savePdf } from '@/core/doc';
import { setEnv, type PdfFile } from '@/core/env';
import { runQpdf } from '@/core/qpdf';
import { toolById } from '@/tools/registry';
import type { FieldDef, Opts, Tool } from '@/tools/types';
import { browserEnv } from '@/worker/browser-env';
import { call } from '@/worker/client';
import { picture, sample, setup } from './harness';

setEnv(browserEnv(new URL('.', location.href).href, () => Promise.reject(new Error('svg'))));

/** Документ, в котором есть всё: картинка, поля, ссылки, комментарии, вложение, скрипт, невидимый текст, альбомный и пустой лист */
const extra = new Map<string, Promise<PdfFile>>();
export function special(kind: string): Promise<PdfFile> {
  let p = extra.get(kind);
  if (!p) extra.set(kind, (p = kind === 'rich' ? rich() : kind === 'spread' ? spread() : kind === 'tables' ? tables() : kind === 'photo' ? photo() : kind === 'letter' ? letter() : kind === 'txt' ? Promise.resolve({ name: 'Журнал.txt', bytes: new TextEncoder().encode('Первая строка\nВторая строка\n') }) : kind === 'one-scan' ? oneScan() : kind === 'dim-scan' ? dimScan() : kind === 'half-scan' ? halfScan() : kind === 'one-page' ? onePage() : kind === 'two-forms' ? twoForms() : sample(kind)));
  return p;
}

async function rich(): Promise<PdfFile> {
  const base = { page: 0 };
  const src = await sample('long');
  const bytes = await call('bake', [src, {
    erase: {}, assets: { pic: (await sample('image')).bytes, small: await picture(120, 90) },
    objects: [
      { ...base, id: '1', kind: 'image', asset: 'pic', x: 330, y: 610, w: 180, h: 124 },
      { id: '1b', page: 1, kind: 'image', asset: 'small', x: 60, y: 640, w: 90, h: 68 },
      { ...base, id: '2', kind: 'note', text: 'Проверить срок', color: '#ffe066', x: 40, y: 300, w: 20, h: 20 },
      { ...base, id: '3', kind: 'link', url: 'https://example.com/', x: 60, y: 60, w: 200, h: 20 },
      { ...base, id: '4', kind: 'field', type: 'text', name: 'Фамилия', value: 'Иванов', x: 60, y: 700, w: 200, h: 24 },
      { ...base, id: '5', kind: 'mark', style: 'highlight', color: '#ffe066', boxes: [{ x: 60, y: 140, w: 220, h: 14 }], x: 60, y: 140, w: 220, h: 14 },
    ],
  }]);
  const [withFile] = await call('attach', [{ name: src.name, bytes }, { files: [await sample('csv')] }]);
  const doc = await loadPdf({ name: src.name, bytes: withFile.bytes });
  doc.setTitle('Договор');
  doc.setAuthor('Анна Петрова');
  doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj({ Type: 'Action', S: 'JavaScript', JS: PDFString.of('app.alert(1)') }));
  const page = doc.getPage(1);
  page.drawText('hidden words', { x: 60, y: 40, size: 10, renderMode: TextRenderingMode.Invisible } as never);
  page.node.set(PDFName.of('Thumb'), doc.context.register(doc.context.flateStream(new Uint8Array(300), { Width: 10, Height: 10, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 })));
  doc.addPage([595, 842]);
  const wide = doc.addPage([842, 595]);
  wide.drawRectangle({ x: 60, y: 60, width: 500, height: 300, color: rgb(0.8, 0.2, 0.1) });
  return { name: 'Полный.pdf', bytes: await savePdf(doc) };
}

/** Книжная обложка и развороты разного вида слева и справа */
async function spread(): Promise<PdfFile> {
  const doc = await loadPdf(await sample('pdf'));
  for (let i = 0; i < 2; i++) {
    const p = doc.addPage([842, 595]);
    p.drawRectangle({ x: 60, y: 60, width: 300, height: 400, color: rgb(0.2, 0.3, 0.7) });
    p.drawCircle({ x: 620, y: 300, size: 120 + i * 30, color: rgb(0.8, 0.2, 0.1) });
  }
  return { name: 'Развороты.pdf', bytes: await savePdf(doc) };
}

/** Письмо с вложением */
async function letter(): Promise<PdfFile> {
  const part = (type: string, body: string) => `--x\r\nContent-Type: ${type}\r\n\r\n${body}\r\n`;
  return { name: 'Письмо.eml', bytes: new TextEncoder().encode(`From: Anna <anna@example.com>\r\nTo: ivan@example.com\r\nSubject: Letter\r\nDate: Thu, 24 Dec 2026 10:00:00 +0300\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n${part('text/plain; charset=utf-8', 'Файл во вложении')}${part('text/csv; name="a.csv"\r\nContent-Disposition: attachment; filename="a.csv"', '1;2')}--x--\r\n`) };
}

/** Скан с сильным наклоном и цветными картинками: есть что жать и ровнять */
async function photo(): Promise<PdfFile> {
  const [r] = await call('rasterize', [await special('rich'), { dpi: 220, look: 'scan', quality: 0.95, keepText: false, tilt: 1.6, noise: 0.5, grayScan: false }]);
  return { name: 'Фотоскан.pdf', bytes: r.bytes };
}

async function onePage(): Promise<PdfFile> {
  const [r] = await call('extractPages', [await sample('pdf'), { pages: '1' }]);
  const [top] = await call('crop', [{ name: 'Страница.pdf', bytes: r.bytes }, { mode: 'area', area: { x: 0, y: 0, w: 1, h: 0.24 }, erase: true, same: true, pad: 0, top: 0, right: 0, bottom: 0, left: 0, pages: '' }]);
  return { name: 'Страница.pdf', bytes: top.bytes };
}

/** Одна страница скана, лежащая боком: распознавание медленное, а проверить надо каждую настройку */
async function oneScan(): Promise<PdfFile> {
  const [turned] = await call('rotatePages', [await special('one-page'), { angle: 90, only: 'all', pages: '' }]);
  const [r] = await call('rasterize', [turned, { dpi: 200, look: 'scan', quality: 0.85, keepText: false, tilt: 1.8, noise: 0.2, grayScan: true }]);
  return { name: 'Скан боком.pdf', bytes: r.bytes };
}

/** Фотография страницы, на которую слева упала тень: без очистки буквы в ней тонут */
async function dimScan(): Promise<PdfFile> {
  const made = async (id: string, files: PdfFile[], opts: Opts = {}) => (await runTool(toolById(id)!, files, { ...toolById(id)!.defaults, ...opts }, { progress() {} })).files[0];
  const shot = await createImageBitmap(new Blob([(await made('to-images', [await special('one-page')], { dpi: 200 })).bytes as BlobPart]));
  const c = new OffscreenCanvas(shot.width, shot.height);
  const g = c.getContext('2d')!;
  g.drawImage(shot, 0, 0);
  const shade = g.createLinearGradient(0, 0, c.width, c.height * 0.4);
  ([[0, 0.6], [0.45, 0.48], [0.7, 0.08], [1, 0]] as const).forEach(([at, dark]) => shade.addColorStop(at, `rgb(0 0 0 / ${dark})`));
  g.fillStyle = shade;
  g.fillRect(0, 0, c.width, c.height);
  return made('images-to-pdf', [{ name: 'Снимок с тенью.jpg', bytes: new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer()) }]);
}

/** Страница с текстом и та же страница снимком */
async function halfScan(): Promise<PdfFile> {
  const page = await special('one-page');
  const [r] = await call('rasterize', [page, { dpi: 200, look: 'color', quality: 0.85, keepText: false }]);
  const [both] = await call('merge', [[page, { name: 'Снимок.pdf', bytes: r.bytes }], { bookmarks: false, padOdd: false }]);
  return { name: 'Договор.pdf', bytes: both.bytes };
}

/** Бланк из двух листов: иначе «какие страницы» ничего не меняет */
async function twoForms(): Promise<PdfFile> {
  const one = await sample('paper-form');
  const [both] = await call('merge', [[one, one], { bookmarks: false, padOdd: false }]);
  return { name: one.name, bytes: both.bytes };
}

async function tables(): Promise<PdfFile> {
  const rows = new TextEncoder().encode('Фамилия;Место;Дата\nАнна;первое;01.02.2026\nПётр;второе;03.04.2026\n');
  return { name: 'Список.csv', bytes: rows };
}

/** Что дать инструменту, чтобы у каждой настройки было на чём сработать */
const AREA = { x: 0.1, y: 0.1, w: 0.5, h: 0.4 };
async function prepare(tool: Tool): Promise<{ files: PdfFile[]; opts: Opts }> {
  const s = await setup(tool.id);
  const files = (async (...kinds: string[]) => Promise.all(kinds.map(special)));
  const base = { files: await Promise.all(s.files.map(special)), opts: { ...tool.defaults, ...s.opts } };
  const use = async (kinds: string[] | null, opts: Opts = {}) => ({ files: kinds ? await files(...kinds) : base.files, opts: { ...base.opts, ...opts } });
  switch (tool.id) {
    case 'merge': return use(['pdf', 'image', 'pdf']);
    case 'split': return use(['rich'], { every: 3, text: 'Договор поставки', ranges: '1-2, 3-6', sizeMb: 0.2 });
    case 'order': return use(['long'], { order: '2, 1' });
    case 'rotate': case 'attachments': return use(['rich']);
    case 'resize': return use(['rich'], { paper: 'A5', width: 300, height: 200 });
    case 'email-to-pdf': return use(['letter']);
    case 'form-import': case 'form-export': return use(['form']);
    case 'insert-blank': return use(['long'], { pages: '2', where: 'end' });
    case 'nup': case 'booklet': return use(['long']);
    case 'poster': return use(['pdf']);
    case 'split-spreads': return use(['spread']);
    case 'crop': return use(['rich'], { area: AREA });
    case 'watermark': return use(['long'], { text: 'ОБРАЗЕЦ', layout: 'one', size: 0.7 });
    case 'background': return use(['rich']);
    case 'overlay': return use(['rich'], { layer: { name: 'Слой.pdf', bytes: (await special('spread')).bytes } });
    case 'stamp': return use(['long'], { spot: { x: 0.4, y: 0.4 } });
    case 'page-numbers': case 'header-footer': return use(['long']);
    case 'remove-annotations': case 'sanitize': case 'strip-content': case 'colors': case 'scan-effect': return use(['rich']);
    case 'find-replace': return use(['pdf'], { find: 'постав', replace: 'Продавец', matchCase: false });
    case 'bookmarks': return use(['long'], { text: 'Начало ... 1\n  Внутри ... 2' });
    case 'links': return use(['rich']);
    case 'metadata': return use(['rich']);
    case 'redact': return use(['long'], { words: 'Тверь' });
    case 'images-to-pdf': return use(['image', 'image', 'image']);
    case 'to-word': case 'to-html': case 'to-markdown': case 'to-epub': case 'to-pptx': case 'to-images': case 'to-text': case 'to-excel': return use(['rich']);
    case 'extract-images': return use(['rich'], { minSize: 32 });
    case 'to-pdfa': return use(['rich']);
    case 'compress': return use(['photo'], { targetMb: 0.3 });
    case 'rasterize': return use(['rich']);
    case 'mail-merge': return use(['form'], { table: { name: 'Список.csv', bytes: (await special('tables')).bytes } });
    case 'web-to-pdf': return use(['html', 'csv', 'txt']);
    case 'deskew': return use(['photo']);
    case 'make-form': return use(['two-forms']);
    case 'to-pdf': return use(['image', 'txt']);
    case 'office-to-pdf': return use(['xlsx']);
    case 'ocr': return use(['one-scan']);
    case 'translate': return use(['half-scan'], { to: 'en' });
    default: return use(null);
  }
}

const NOISE = [/\/(CreationDate|ModDate|M)\s*\([^)]*\)/g, /\/(CreationDate|ModDate|M)\s*<[^>]*>/g, /\/ID\s*\[[^\]]*\]/g, /<(xmp|xap):[A-Za-z]*Date>[^<]*</g, /uuid:[0-9a-f-]+/gi, /D:20\d{12}[^)\s]*/g];

async function hash(b: Uint8Array | string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', (typeof b === 'string' ? new TextEncoder().encode(b) : b) as BufferSource);
  return [...new Uint8Array(d)].slice(0, 6).map((x) => x.toString(16).padStart(2, '0')).join('');
}

function latin(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
}

async function fingerprint(name: string, bytes: Uint8Array, mime: string, tool: string): Promise<string> {
  if (mime === 'application/pdf') {
    if (tool === 'protect') return hash((await runQpdf([bytes], ['--show-encryption', '--password=секрет', '{0}'])).log);
    const q = await runQpdf([bytes], ['--qdf', '--object-streams=disable', '--static-id', '{0}', '{out}']);
    let s = latin(q.out ?? bytes);
    for (const n of NOISE) s = s.replace(n, '');
    return hash(s);
  }
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zip = unzipSync(bytes);
    const parts = [];
    for (const k of Object.keys(zip).sort()) {
      const text = /\.(xml|rels|xhtml|opf|ncx)$/.test(k) ? new TextDecoder().decode(zip[k]).replace(/20\d\d-\d\d-\d\dT[\d:.]+Z?/g, '').replace(/urn:uuid:[0-9a-f-]+/g, '') : zip[k];
      parts.push(`${k}:${await hash(text)}`);
    }
    return hash(parts.join('|'));
  }
  return hash(`${name}:${await hash(bytes)}`);
}

async function run(tool: Tool, files: PdfFile[], opts: Opts): Promise<string> {
  const r = await runTool(tool, files, opts, { progress() {} });
  if (r.errors.length) throw new Error(r.errors[0].text);
  if (!r.files.length) throw new Error('пусто: ни одного файла');
  const parts = [];
  for (const f of r.files) parts.push(`${f.name}=${await fingerprint(f.name, f.bytes, f.mime, tool.id)}`);
  return parts.join(' ');
}

const valuesOf = (f: FieldDef, now: unknown): unknown[] => (f.t === 'check' ? [!now] : f.t === 'select' || f.t === 'seg' ? f.options.map(([k]) => k).filter((k) => k !== now) : []);

/** Настройка видна не всегда: подбираем, что включить, чтобы она появилась */
function reach(t: Tool, o: Opts, f: FieldDef): Opts | null {
  if (!f.when || f.when(o)) return o;
  for (const s of t.fields) for (const v of s.t === 'paper' ? ['custom'] : s.t === 'anchor' ? ['tl'] : valuesOf(s, o[s.k])) if (f.when({ ...o, [s.k]: v })) return { ...o, [s.k]: v };
  return null;
}

function another(f: FieldDef, now: any): unknown[] {
  switch (f.t) {
    case 'select': case 'seg': case 'check': return valuesOf(f, now);
    case 'slider': case 'number': {
      const min = f.min ?? 0;
      const max = f.max ?? 100;
      const up = Math.min(max, now ? now * 2 : Math.max(min, 0) + (max - Math.max(min, 0)) / 4);
      return [up > now ? (f.step && f.step < 1 ? +up.toFixed(2) : Math.round(up)) : Math.max(min, now / 2)];
    }
    case 'color': return [now === '#117733' ? '#2b3fa8' : '#117733'];
    case 'anchor': return ['tl', 'mc', 'br'].filter((x) => x !== now);
    case 'paper': return ['A5', 'Letter'].filter((x) => x !== now);
    case 'font': return ['times', 'ptserif', 'courier'].filter((x) => x !== now);
    case 'blend': return ['normal', 'screen', 'difference', 'darken'].filter((x) => x !== now);
    case 'pages': return now === '1' ? ['2'] : ['1'];
    case 'text': case 'area': case 'template': return [now ? `${now} 2` : 'Проба'];
    default: return [];
  }
}

/** Значения, которые нельзя придумать наугад */
const TRY: Record<string, unknown[]> = {
  'split.text': ['М.П.'], 'image-compress.limit': [60], 'image-resize.h': [50], 'stamp.pages': ['2'], 'strip-content.pages': ['2'], 'extract-images.pages': ['2-'], 'sign.page': [1], 'paper.month': ['2027-03'], 'ocr.pages': [], 'extract-images.minSize': [300], 'layers.show': [{}, { Стены: false }],
};
/** Настройке нужен особый документ: заменять старый текст можно только там, где он есть, а убирать тени — там, где они видны */
const ON: Record<string, string> = { 'ocr.force': 'one-page', 'ocr.clean': 'dim-scan' };
/** От чего отталкиваться: при обрезке по содержимому за рамкой пусто, и стирать там нечего */
const FROM: Record<string, Opts> = { 'crop.erase': { mode: 'area' }, 'image-resize.grow': { by: 'side', side: 6000 } };
/** С чем вариант вообще может работать: в EAN-8 адрес сайта не поместится */
const WITH: Record<string, Opts> = {
  'image-rotate.turn=0': { flip: 'h' },
  'qr.type=code39': { text: 'ABC-12' }, 'qr.type=ean13': { text: '123456789012' }, 'qr.type=ean8': { text: '1234567' }, 'qr.type=upca': { text: '12345678901' }, 'qr.type=itf14': { text: '1234567890123' },
};

export interface Verdict { tool: string; field: string; value: string; what: 'same' | 'error' | 'hidden'; text?: string }

export async function auditTool(id: string, only?: string[]): Promise<{ ms: number; tried: number; bad: Verdict[]; shaky?: boolean }> {
  const t = toolById(id)!;
  const started = performance.now();
  const bad: Verdict[] = [];
  let tried = 0;
  const { files, opts } = await prepare(t);
  const bases = new Map<string, Promise<string>>();
  const key = (o: Opts) => JSON.stringify(o, (_, v) => (v instanceof Uint8Array ? v.length : v));
  const baseOf = (o: Opts, on = files) => {
    const k = `${on[0]?.name} ${key(o)}`;
    if (!bases.has(k)) bases.set(k, run(t, on, o));
    return bases.get(k)!;
  };
  let shaky = false;
  try {
    // Дважды подряд одно и то же: иначе «изменилось» ничего не доказывает
    const [a, b] = await Promise.all([baseOf(opts), only ? baseOf(opts) : run(t, files, opts)]);
    shaky = a !== b;
  } catch (e) {
    bad.push({ tool: id, field: '—', value: 'по умолчанию', what: 'error', text: (e as Error).message });
  }
  for (const f of t.fields) {
    if (['note', 'password', 'file', 'files', 'asset', 'langs', 'patterns'].includes(f.t) || (only && !only.includes(f.k))) continue;
    const o = reach(t, { ...opts, ...FROM[`${id}.${f.k}`] }, f);
    if (!o) { bad.push({ tool: id, field: f.k, value: '', what: 'hidden' }); continue; }
    for (const v of TRY[`${id}.${f.k}`] ?? another(f, o[f.k])) {
      tried++;
      try {
        const on = ON[`${id}.${f.k}`] ? [await special(ON[`${id}.${f.k}`])] : files;
        const [a, b] = await Promise.all([on === files ? baseOf(o) : baseOf(o, on).catch(() => 'отказ'), run(t, on, { ...o, ...WITH[`${id}.${f.k}=${v}`], [f.k]: v })]);
        if (a === b) bad.push({ tool: id, field: f.k, value: String(v), what: 'same' });
      } catch (e) {
        bad.push({ tool: id, field: f.k, value: String(v), what: 'error', text: (e as Error).message });
      }
    }
  }
  return { ms: Math.round(performance.now() - started), tried, bad, shaky };
}
