// Сцены для снимков: загружаются прямо в страницу приложения и расставляют всё так же, как это сделал бы человек.
import { addBytes, fileById, viewOf } from '@/app/desk';
import { uid, type Asset } from '@/app/db';
import { saveAsset } from '@/app/library';
import { mm } from '@/core/pages';
import type { PdfFile } from '@/core/env';
import { add, select, showPage, useEditor } from '@/editor/state';
import { around } from '@/editor/geometry';
import { placingOf } from '@/editor/pictures';
import { lang } from '@/i18n';
import { READING } from '@/landing/reading';
import { ocr } from '@/services/ocr';
import { toolById } from '@/tools/registry';
import { presets, runChain } from '@/app/scenarios';
import { marksOf, reveal } from '@/viewer/marks';
import { finishLaying, setScale, useRuler } from '@/viewer/measuring';
import { setLook, setReadTool } from '@/viewer/state';
import { call } from '@/worker/client';
import { View } from '@/worker/views';
import * as docs from './docs';
import { SIGNATURES } from './signature';

/** На каком языке уже говорит страница. Словарь приезжает чуть позже её самой, и снимать раньше нельзя: печать выйдет русской. */
export const speaks = lang;

export const put = async (...list: Promise<PdfFile>[]) => addBytes(await Promise.all(list)).map((f) => f.id);
let ids: string[] = [];
export const everything = async () => {
  const scan = docs.proxy().then((f) => docs.scanOf(f));
  return (ids = await put(docs.contract(), docs.invoice(), docs.act(), docs.catalog(), scan));
};
/** Договор и акт из тех же файлов, что уже лежат на столе */
export const pairOpen = () => pair(ids[0], ids[2]);

/** Библиотека: печать и две подписи */
export async function library(): Promise<{ stamp: Asset; anna: Asset; mikhail: Asset }> {
  const sign = async (k: keyof typeof SIGNATURES, name: string) => {
    const bytes = await call('drawnSignature', [{ strokes: SIGNATURES[k].map((s) => s.flatMap(([x, y, z]) => [x * 3, y * 3, z])), width: 9, color: '#2b3fa8' }]);
    const v = await View.open({ name: 'signature.pdf', bytes });
    const { width, height } = v.pages[0];
    v.close();
    const w = mm(46);
    return saveAsset({ type: 'signature', name, bytes, mime: 'application/pdf', width: w, height: (w * height) / width });
  };
  const [first, second] = docs.words().names;
  const mikhail = await sign('mikhail', second);
  const anna = await sign('anna', first);
  const s = await docs.stamp();
  const stamp = saveAsset({ type: 'stamp', name: docs.words().stampName, bytes: s.png, mime: 'image/png', width: mm(40), height: mm(40) });
  return { stamp, anna, mikhail };
}

// Слово целиком: немецкое «Stempel» есть и внутри «Stempelfarbe»
const box = async (id: string, page: number, text: string) => {
  const v = await viewOf(fileById(id)!);
  return (await v.find(text, { matchCase: true, wholeWord: true })).filter((h) => h.page === page)[0].boxes[0];
};

/** Положить подпись или печать так, чтобы её центр попал в точку */
function lay(doc: string, page: number, a: Asset, cx: number, cy: number, o: { angle?: number; scale?: number } = {}): string {
  const { asset, blend, kind } = placingOf(a);
  const [w, h] = [a.width * (o.scale ?? 1), a.height * (o.scale ?? 1)];
  const base = { id: uid(), page, x: cx - w / 2, y: cy - h / 2, w, h, asset, blend, angle: o.angle ?? 0 };
  add(doc, [kind === 'pdf' ? { ...base, kind, source: 0 } : { ...base, kind }], false);
  return base.id;
}

/** Договор и акт рядом: слева всё подписано, справа печать ещё выбрана */
export async function pair(a: string, b: string): Promise<void> {
  const lib = await library();
  const wait = async (id: string) => { while (!useEditor.getState().docs[id]) await new Promise((r) => setTimeout(r, 50)); };
  location.hash = `/editor/${b}`;
  await wait(b);
  location.hash = `/editor/${a}`;
  await wait(a);
  useEditor.setState({ thumbs: false, panes: [a, b], pane: 1, tool: 'select' });
  const { seal, names: [first, second] } = docs.words();
  const mpA = await box(a, 1, seal);
  const [lineA, lineA2] = [await box(a, 1, `/ ${first}`), await box(a, 1, `/ ${second}`)];
  lay(a, 1, lib.anna, lineA.x - 32, lineA.y - 6);
  lay(a, 1, lib.stamp, mpA.x + 48, mpA.y + 14, { angle: -8 });
  lay(a, 1, lib.mikhail, lineA2.x - 28, lineA2.y - 2, { scale: 0.92 });
  const [mpB, lineB] = [await box(b, 0, seal), await box(b, 0, `/ ${first}`)];
  lay(b, 0, lib.anna, lineB.x - 32, lineB.y - 6);
  const id = lay(b, 0, lib.stamp, mpB.x + 50, mpB.y + 12, { angle: 6 });
  select(a, []);
  select(b, [id]);
  // Пока окна встают по местам, масштаб ещё меняется и лист уезжает: показываем его последним
  const sizes = () => [...document.querySelectorAll<HTMLElement>('.canvas')].map((c) => `${c.clientWidth} ${c.dataset.z}`).join();
  for (let was = '', calm = 0; calm < 4;) {
    await new Promise((r) => setTimeout(r, 100));
    calm = was === sizes() ? calm + 1 : 0;
    was = sizes();
  }
  showPage(a, 1);
}

/** Просмотр: договор с пометками и перепиской. Их поставили двое, в день подписания. */
export async function read(): Promise<void> {
  const [id] = await put(docs.contract());
  const { marks, about, talk } = READING[lang()];
  const [seller, buyer] = docs.words().names;
  const at = (minute: number) => +new Date(2026, 11, 24, 14, minute);
  location.hash = `/view/${id}`;
  while (!useEditor.getState().docs[id]) await new Promise((r) => setTimeout(r, 50));
  const v = await viewOf(fileById(id)!);
  let key = '';
  for (const [words, look] of Object.entries(marks)) {
    const { page, boxes: found } = (await v.find(words, { matchCase: true }))[0];
    // Поиск отдаёт каждое слово отдельно, а маркер ведут сплошной полосой по строке
    const rows: (typeof found)[] = [];
    for (const b of found) {
      const row = rows.find(([x]) => Math.abs(x.y + x.h / 2 - b.y - b.h / 2) < x.h / 2);
      if (row) row.push(b);
      else rows.push([b]);
    }
    const boxes = rows.map(around);
    const line = !look.startsWith('#');
    const mark = { id: uid(), page, kind: 'mark' as const, style: line ? ('underline' as const) : ('highlight' as const), color: line ? '#bf3420' : look, boxes, ...around(boxes) };
    if (words === about) key = mark.id;
    add(id, [{ ...mark, author: buyer, date: at(5), ...(words === about && { text: talk[0], replies: [{ author: seller, date: at(20), text: talk[1] }] }) }], false);
  }
  setLook({ open: innerWidth > 900, tab: 'notes' });
  const mark = marksOf(useEditor.getState().docs[id], []).find((m) => m.key === key)!;
  await new Promise((r) => setTimeout(r, 600));
  reveal(id, mark);
  await new Promise((r) => setTimeout(r, 400));
  // Пункт 2 целиком над карточкой: видны все пометки
  const top = await box(id, mark.page, docs.words().second);
  const [canvas, z] = [document.querySelector<HTMLElement>('.canvas')!, Number(document.querySelector<HTMLElement>('.canvas')!.dataset.z)];
  const sheet = document.querySelectorAll<HTMLElement>('.page-slot')[mark.page].getBoundingClientRect();
  canvas.scrollTop += sheet.top + top.y * z - canvas.getBoundingClientRect().top - 26;
}

/**
 * План в просмотре, а на нём измерения. Кладём их теми же действиями, что и рука: точки идут одна за другой.
 * @param lay что измерить, каким цветом и по каким точкам. Точки в миллиметрах листа.
 */
export async function measured(b64: string, name: string, lay: ['length' | 'path' | 'area', string, [number, number][]][]): Promise<void> {
  const [id] = await put(Promise.resolve({ name, bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) }));
  setLook({ open: false, fit: 'page' });
  location.hash = `/view/${id}`;
  while (!useEditor.getState().docs[id]) await new Promise((r) => setTimeout(r, 50));
  setReadTool('measure');
  setScale(id, 0, { by: 50, unit: 'm' });
  for (const [what, color, pts] of lay) {
    setLook({ measure: { what, color, unit: 'm' } });
    useRuler.setState({ laying: { doc: id, page: 0, pts: pts.map(([x, y]) => [mm(x), mm(y)]), width: 1.6, size: 13 } });
    finishLaying();
  }
}

/** Телефон: оба документа видны, выбранного нет, иначе панель займёт полэкрана */
export function rest(): void {
  const s = useEditor.getState();
  s.panes.forEach((id) => id && select(id, []));
}

/** Прокрутить оба окна к печатям */
export function toStamps(): void {
  for (const c of document.querySelectorAll<HTMLElement>('.canvas')) {
    const boxes = [...c.querySelectorAll('.o')].map((o) => o.getBoundingClientRect());
    if (!boxes.length) continue;
    const [top, bottom] = [Math.min(...boxes.map((r) => r.top)), Math.max(...boxes.map((r) => r.bottom))];
    const r = c.getBoundingClientRect();
    c.scrollTop += (top + bottom) / 2 - (r.top + r.height / 2);
  }
}

/** Распознать скан и отдать картинку страницы со словами и их местами */
export async function recognized(scale = 2.4): Promise<{ webp: string; width: number; height: number; words: [string, number, number, number, number][]; note: string }> {
  const scan = await docs.scanOf(await docs.proxy());
  const [r] = await ocr(scan, { ...toolById('ocr')!.defaults, output: 'pdf', deskew: true } as never, { progress() {} });
  const v = await View.open({ name: 'скан', bytes: r.bytes });
  const { width, height } = v.pages[0];
  const webp = await toWebp(await v.render(0, scale), 0.72);
  const words = (await v.lines(0)).flatMap((l) => l.words.map((w): [string, number, number, number, number] => [w.text, +((w.x / width) * 100).toFixed(2), +((w.y / height) * 100).toFixed(2), +((w.w / width) * 100).toFixed(2), +((w.h / height) * 100).toFixed(2)]));
  v.close();
  return { webp, width, height, words, note: r.note ?? '' };
}

/** Тот же скан до обработки */
export async function rawScan(scale = 2.4): Promise<string> {
  const v = await View.open(await docs.scanOf(await docs.proxy()));
  return toWebp(await v.render(0, scale), 0.72);
}

/** Прогнать «Привести скан в порядок» по трём сканам и записать, что получилось */
export async function chain(): Promise<{ name: string; before: number; after: number; pages: number; words: number; ms: number }[]> {
  const files = await Promise.all([docs.contract(), docs.proxy(), docs.act()].map(async (f) => docs.scanOf(await f)));
  const out = [];
  for (const f of files) {
    const t = performance.now();
    const r = await runChain(presets().find((p) => p.id === 'ready-scan')!.steps, [f], { progress() {} } as never);
    const s = await call('stats', [{ name: f.name, bytes: r.files[0].bytes }]);
    out.push({ name: f.name, before: f.bytes.length, after: r.files[0].bytes.length, pages: s.pages, words: s.words, ms: Math.round(performance.now() - t) });
  }
  return out;
}

/** Перевести листок и отдать картинки первой страницы до и после */
export async function translated(b64: string, from: string, to: string, scale = 2): Promise<{ from: string; to: string; text: string; note: string }> {
  const file = { name: 'leaflet.pdf', bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) };
  const tool = toolById('translate')!;
  const [r] = await tool.run!([file], { ...tool.defaults, from, to, scans: false }, { progress() {} } as never);
  const shot = async (bytes: Uint8Array) => {
    const v = await View.open({ name: file.name, bytes });
    const webp = await toWebp(await v.render(0, scale), 0.86);
    const text = (await v.lines(0)).map((l) => l.words.map((w) => w.text).join(' ')).join('\n');
    v.close();
    return { webp, text };
  };
  const [a, b] = [await shot(file.bytes), await shot(r.bytes)];
  return { from: a.webp, to: b.webp, text: b.text, note: [r.note, r.warn].filter(Boolean).join('; ') };
}

async function toWebp(bmp: ImageBitmap, quality: number): Promise<string> {
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  return base64(new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality })).arrayBuffer()));
}

export function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Печать прозрачной картинкой */
export async function stampWebp(size = 720): Promise<string> {
  const s = await docs.stamp(0.32, 11, 600);
  const bmp = await createImageBitmap(new Blob([s.png as BlobPart], { type: 'image/png' }), { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
  return toWebp(bmp, 0.86);
}
