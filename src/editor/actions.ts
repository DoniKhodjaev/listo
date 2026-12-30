import { matchFamily } from '@/core/fonts';
import { paragraphText, toLine, type Line, type Word } from '@/core/layout';
import type { FieldObj, ImageObj, Obj, PdfObj, TextObj } from '@/core/ops/bake';
import type { PlanPage } from '@/core/ops/compose';
import { baseline } from '@/core/fonts';
import type { Box, Erase } from '@/core/pdfium';
import { baseName } from '@/core/pages';
import { UserError } from '@/core/env';
import { call } from '@/worker/client';
import type { View } from '@/worker/views';
import { uid } from '@/app/db';
import { toPdfFile, viewOf } from '@/app/desk';
import { importAsset } from '@/app/AssetField';
import { useLibrary, saveAsset } from '@/app/library';
import { runJob } from '@/app/jobs';
import { readFiles } from '@/app/read';
import { go } from '@/app/router';
import { toast } from '@/app/toast';
import { t, texts } from '@/i18n';
import { asSource, build, load, viewNow } from './files';
import { settled } from './ink';
import { around, inside, outer, shift, spin, turnWith, type Point } from './geometry';
import { fit, measurer, readyFont } from './measure';
import { keep, pictureOf, placingOf } from './pictures';
import { add, change, clone, docOf, edit, freed, fresh, isEdited, useEditor, type Doc } from './state';
import { frameOf, type Item } from './words';

/** Сказать сразу, если вместо букв в файле будут пустые квадраты */
export async function tellLost(doc: string, id: string): Promise<void> {
  const o = docOf(doc)?.objects.find((x) => x.id === id);
  const lost = o?.kind === 'text' ? await call('lostLetters', [o, pictureOf(o.font)?.bytes]) : '';
  if (lost) toast(t`В файле этих букв не будет, в шрифте их нет: ${lost}`, { kind: 'bad', action: { label: t('Добавить шрифт'), run: () => go('/library') } });
}

/** Самое частое значение, взвешенное длиной текста */
function most<T>(lines: Line[], get: (l: Line) => T): T {
  const sum = new Map<T, number>();
  for (const l of lines) sum.set(get(l), (sum.get(get(l)) ?? 0) + l.text.length);
  return [...sum].sort((a, b) => b[1] - a[1])[0][0];
}

const middle = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

/** Строки со страницы превращаются в живой текст на том же месте */
export async function textFrom(page: number, item: Item): Promise<TextObj> {
  const lines = item.lines!;
  const alone = lines.length === 1;
  let align: TextObj['align'] = (!alone || item.align !== 'justify' ? item.align : undefined) ?? 'left';
  const size = Math.round(middle(lines.map((l) => l.size)) * 10) / 10 || 12;
  const steps = lines.slice(1).map((l, i) => l.by - lines[i].by).filter((d) => d > 0);
  const leading = steps.length ? Math.min(3, Math.max(0.85, Math.round((middle(steps) / size) * 100) / 100)) : 1.2;
  const look = { font: most(lines, (l) => matchFamily(l.font, l)), bold: most(lines, (l) => l.bold), italic: most(lines, (l) => l.italic), size };
  await readyFont(look);
  const measure = measurer(look);
  const own = lines.map((l) => l.text);
  // Правый край ровный, а буквам столько места не нужно: строки растянуты по ширине
  const full = lines.slice(0, -1);
  const edge = Math.max(...lines.map((l) => l.x + l.w));
  if (align === 'left' && full.length && full.every((l, i) => edge - l.x - l.w < 2 && measure(own[i]) < l.w * 0.995)) align = 'justify';
  const left = align === 'left' || align === 'justify';
  const indent = left && lines.length > 1 ? Math.max(0, lines[0].x - Math.min(...lines.slice(1).map((l) => l.x))) : 0;
  const w = Math.max(item.box.w, ...own.map((l, i) => measure(l) + (i ? 0 : indent))) + 0.5;
  const h = lines.length * size * leading;
  const o: TextObj = {
    id: uid(), page, kind: 'text', text: lines.length > 1 ? paragraphText({ lines } as never) : own[0], lines: own.map((l, i) => (i === own.length - 1 ? l + '\n' : l)),
    // Рамка одной строки растёт вместе с текстом: слово длиннее прежнего не разорвётся
    ...look, color: most(lines, (l) => l.color), align, leading, indent: indent > 1 ? indent : undefined, ...(alone && { auto: true }),
    x: align === 'center' ? item.box.x + (item.box.w - w) / 2 : align === 'right' ? item.box.x + item.box.w - w : item.box.x, y: lines[0].by - baseline(0, size, leading), w, h,
  };
  const angle = Math.round(lines[0].angle);
  if (!angle) return o;
  // Повёрнутая надпись: середина рамки и середина текста совпадают
  const [cx, cy] = [item.box.x + item.box.w / 2, item.box.y + item.box.h / 2];
  const wide = Math.max(...own.map(measure)) + 0.5;
  return { ...o, w: wide, x: cx - wide / 2, y: cy - h / 2, angle: (angle + 360) % 360 };
}

const erased = (d: Doc, page: number, e: Erase): Doc['erase'] => {
  const old = d.erase[page] ?? {};
  return { ...d.erase, [page]: { ...old, text: [...(old.text ?? []), ...(e.text ?? [])], scan: [...(old.scan ?? []), ...(e.scan ?? [])], images: [...(old.images ?? []), ...(e.images ?? [])] } };
};

/** Слова распознанного скана нарисованы. Их шрифт, размер и место берём со снимка, а старые буквы закрываем бумагой. words — если вся надпись со снимка, underline — если вся она подчёркнута. */
async function fromScan(d: Doc, page: number, item: Item): Promise<{ item: Item; scan?: Erase['scan']; words?: Word[]; underline?: boolean }> {
  const all = item.lines!.flatMap((l) => l.words);
  const drawn = all.filter((w) => w.hidden);
  if (!drawn.length) return { item };
  const seen = await (await viewOf(d.source)).see(page, drawn);
  const lines = item.lines!.map((l) => toLine(l.words.map((w) => seen.words[drawn.indexOf(w)] ?? w)));
  const whole = drawn.length === all.length;
  return { item: { ...item, lines, box: frameOf(lines) }, scan: seen.patches, words: whole ? drawn : undefined, underline: whole && seen.patches.every((p) => p.under) };
}

/** Снять надпись или картинку со страницы: дальше это обычный объект */
export async function takeItem(doc: string, page: number, item: Item): Promise<string | null> {
  const d = docOf(doc);
  if (!d) return null;
  let o: Obj;
  let gone: Erase;
  if (item.lines) {
    const { item: real, scan, words, underline } = await fromScan(d, page, item);
    const text = shift({ ...(await textFrom(page, real)), ...(underline && { underline }) }, item.shift?.dx ?? 0, item.shift?.dy ?? 0);
    const { id: _, page: at, kind, lines, ...was } = text;
    o = words ? { ...text, scan: { page: at, words, was } } : text;
    gone = { text: item.lines.flatMap((l) => l.words.filter((w) => !w.hidden).map((w): Box => ({ x: w.x, y: w.y, w: w.w, h: w.h }))), scan };
  } else {
    const { index, place } = item.image!;
    const r = await call('pickImage', [toPdfFile(d.source), page, index]);
    if (!r) throw new UserError(t('Эту картинку нельзя снять со страницы: она нарисована линиями. Вырежьте её ножницами.'));
    const asset = keep({ id: uid(), bytes: r.bytes, mime: r.bytes[0] === 0xff ? 'image/jpeg' : 'image/png' }).id;
    o = { id: uid(), page, kind: 'image', asset, x: place.x, y: place.y, w: place.w, h: place.h, angle: (place.angle + 360) % 360 || undefined, flipY: place.flipY || undefined };
    gone = { images: [index] };
  }
  change(doc, (x) => ({ objects: [...x.objects, o], erase: erased(x, page, gone), selected: [o.id] }));
  return o.id;
}

/** Новый текст в точке. rule — черта бланка: базовая линия ляжет чуть выше неё. */
export async function newText(doc: string, page: number, [x, y]: Point, o: { width?: number; text?: string; size?: number; base?: number } = {}): Promise<string> {
  const { text } = useEditor.getState().style;
  const size = o.size ?? text.size;
  await readyFont(text);
  const top = o.base !== undefined ? o.base - baseline(0, size, text.leading) : o.width ? y : y - baseline(0, size, text.leading) + size * 0.36;
  const t = fit({ id: uid(), page, kind: 'text', text: o.text ?? '', ...text, size, fill: text.fill || undefined, x, y: top, w: o.width ?? size, h: size, auto: !o.width });
  add(doc, [t]);
  if (!o.text) {
    fresh.add(t.id);
    useEditor.setState({ editing: t.id });
  }
  return t.id;
}

export async function restyle(doc: string, ids: string[], p: Partial<TextObj>, merge = 'style'): Promise<void> {
  const d = docOf(doc);
  const first = d?.objects.find((o): o is TextObj => ids.includes(o.id) && o.kind === 'text');
  if (!first) return;
  if (p.font || p.bold !== undefined || p.italic !== undefined) await readyFont({ ...first, ...p });
  edit(doc, ids, (o) => {
    if (o.kind !== 'text') return o;
    const next = { ...o, ...p };
    // Цвет и линии строк не меняют
    const shape = ['font', 'bold', 'italic', 'size', 'align', 'leading', 'pad', 'w', 'indent', 'text'].some((k) => k in p);
    return shape ? fit(next, o.auto ? 5000 : undefined) : next;
  }, merge);
}

/* ---------- Ножницы ---------- */

export interface CutText {
  text: string;
  doc: string;
  page: number;
  box: Box;
}

/** Вырезать кусок. Вернёт текст, если просили его, иначе вырезка прилипнет к курсору. */
export async function cutOut(doc: string, page: number, box: Box, path: Point[] | undefined, view: View): Promise<CutText | null> {
  const d = docOf(doc);
  if (!d) return null;
  const { as, clear, remove } = useEditor.getState().style.cut;
  if (as === 'text') {
    const words = (await view.lines(page)).map((l) => l.words.filter((w) => inside(box, [w.x + w.w / 2, w.y + w.h / 2])).map((w) => w.text).join(' ')).filter(Boolean);
    if (words.length) return { text: words.join('\n'), doc, page, box };
    const { readPart } = await import('@/services/ocr');
    const text = await runJob(t('Распознаю выделенное'), `/editor/${doc}`, (c) => readPart(view, page, box, c.signal));
    if (!text) throw new UserError(t('Здесь не нашлось текста. Выделите область крупнее или проверьте языки распознавания в настройках.'));
    return { text, doc, page, box };
  }
  const file = isEdited(d) ? { name: d.source.name, bytes: await build(d) } : toPdfFile(d.source);
  const name = t`${baseName(d.source.name)}, стр. ${page + 1}`;
  let a;
  if (as === 'vector') a = saveAsset({ type: 'clip', name, bytes: await call('cutVector', [file, { page, box, path }]), mime: 'application/pdf', width: box.w, height: box.h });
  else {
    const dpi = Math.min(300, (4000 / Math.max(box.w, box.h)) * 72);
    const r = await call('cutImage', [file, { page, box, path, dpi, clear, trim: clear }]);
    a = saveAsset({ type: 'clip', name, bytes: r.png, mime: 'image/png', width: (r.width * 72) / dpi, height: (r.height * 72) / dpi });
  }
  if (remove && !path) add(doc, [{ id: uid(), page, kind: 'redact', black: false, ...box }], false);
  useEditor.setState({ placing: placingOf(a) });
  toast(t('Нажмите там, куда поставить вырезку. Копия осталась в библиотеке.'));
  return null;
}

/** Поставить картинку или вырезку в точку. Больше страницы не делаем. */
export function putDown(doc: string, page: number, size: { width: number; height: number }, at: Point, box?: Box): string | null {
  const { placing: p } = useEditor.getState();
  if (!p) return null;
  const k = Math.min(1, (size.width * 0.96) / p.w, (size.height * 0.96) / p.h);
  const [w, h] = [p.w * k, p.h * k];
  const place = box ?? { x: at[0] - w / 2, y: at[1] - h / 2, w, h };
  const base = { id: uid(), page, asset: p.asset, blend: p.blend, opacity: p.opacity, ...place };
  const o: ImageObj | PdfObj = p.kind === 'pdf' ? { ...base, kind: 'pdf', source: 0 } : { ...base, kind: 'image' };
  add(doc, [o]);
  return o.id;
}

/** Файлы, брошенные на страницу или вставленные из буфера */
export async function dropPictures(doc: string, page: number, files: File[], at: Point): Promise<void> {
  const view = await viewOf(docOf(doc)!.source);
  for (const [i, f] of (await readFiles(files)).entries()) {
    const a = await importAsset(f, 'image');
    useEditor.setState({ placing: { ...placingOf(a), ...scaleTo(a.width, a.height, 260) } });
    putDown(doc, page, view.pages[page], [at[0] + i * 14, at[1] + i * 14]);
  }
  useEditor.setState({ placing: null, tool: 'select' });
}
const scaleTo = (w: number, h: number, max: number) => ({ w: (w * max) / Math.max(w, h), h: (h * max) / Math.max(w, h) });

/* ---------- Картинки ---------- */

const origins = new Map<string, string>();

/** Убрать белый фон. Каждый раз из исходной картинки: сила фильтра не накапливается. */
export async function clearBack(doc: string, o: ImageObj, threshold: number): Promise<void> {
  const from = origins.get(o.asset) ?? o.asset;
  const src = pictureOf(from);
  if (!src) return;
  const r = await call('clearImage', [src.bytes, { threshold, trim: false }]);
  const { id } = keep({ id: uid(), bytes: r.png, mime: 'image/png', title: src.title });
  origins.set(id, from);
  edit(doc, [o.id], (x) => (x.kind === 'image' ? { ...x, asset: id } : x), 'clear');
}

export function restoreBack(doc: string, o: ImageObj): void {
  const from = origins.get(o.asset);
  if (from) edit(doc, [o.id], (x) => (x.kind === 'image' ? { ...x, asset: from } : x));
}
export const isCleared = (o: ImageObj) => origins.has(o.asset);

/** Ручка в режиме кадрирования: рамка меняется, картинка под ней стоит. next — рамка в осях самой картинки. */
export function cropTo(o: ImageObj, next: Box): ImageObj {
  const c = o.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const [fw, fh] = [o.w / c.w, o.h / c.h];
  const x0 = Math.max(0, c.x + (next.x - o.x) / fw);
  const y0 = Math.max(0, c.y + (next.y - o.y) / fh);
  const x1 = Math.min(1, c.x + (next.x + next.w - o.x) / fw);
  const y1 = Math.min(1, c.y + (next.y + next.h - o.y) / fh);
  const crop = { x: x0, y: y0, w: Math.max(0.02, x1 - x0), h: Math.max(0.02, y1 - y0) };
  const [w, h] = [crop.w * fw, crop.h * fh];
  // Середина рамки сдвинулась в осях картинки, а поворачивается всё вокруг середины
  const [dx, dy] = spin((crop.x - c.x) * fw + (w - o.w) / 2, (crop.y - c.y) * fh + (h - o.h) / 2, o.angle);
  return { ...o, crop, x: o.x + o.w / 2 + dx - w / 2, y: o.y + o.h / 2 + dy - h / 2, w, h };
}

export function toLibrary(o: ImageObj | PdfObj, name: string): void {
  const p = pictureOf(o.asset);
  if (!p) return;
  if (useLibrary.getState().list.some((a) => a.bytes === p.bytes)) return toast(t('Уже в библиотеке'));
  saveAsset({ type: o.kind === 'pdf' ? 'clip' : 'image', name, bytes: p.bytes, mime: p.mime, width: o.w, height: o.h });
  toast(t('Добавлено в библиотеку'), { kind: 'good' });
}

/* ---------- На другие страницы ---------- */

/** Копии на указанных страницах. alive — каждая чуть сдвинута и наклонена, как если бы ставили рукой. */
export function repeat(doc: string, ids: string[], pages: number[], alive: boolean): void {
  change(doc, (d) => {
    const mine = d.objects.filter((o) => ids.includes(o.id));
    const next = pages.flatMap((page) => mine.filter((o) => o.page !== page).map((o) => {
      const c = clone(o, { page });
      const r = (k: number) => (Math.random() - 0.5) * 2 * k;
      return alive && 'asset' in c ? { ...c, x: c.x + r(4), y: c.y + r(4), angle: ((c.angle ?? 0) + r(4) + 360) % 360 } : c;
    }));
    return { objects: [...d.objects, ...next] };
  });
}

/* ---------- Листы ---------- */

export type PageOp = 'left' | 'right' | 'remove' | 'copy' | 'blank' | 'up' | 'down';

const turnErase = (e: Erase | undefined, tall: number): Erase | undefined => {
  const spun = (b: Box): Box => ({ x: tall - b.y - b.h, y: b.x, w: b.h, h: b.w });
  return e && { ...e, text: e.text?.map(spun), scan: e.scan?.map((p) => ({ ...p, ...spun(p), word: spun(p.word) })) };
};

/** Какой лист прежнего файла куда встаёт. null — новый пустой лист. */
type Plan = { from: number | null; turn: number }[];
const planOf = async (d: Doc): Promise<Plan> => (await viewOf(d.source)).pages.map((_, from) => ({ from, turn: 0 }));

/** Последнее действие с листами каждого документа: следующее ждёт его */
const turns = new Map<string, Promise<void>>();
/** Куда сборка увезла листы прежнего файла */
const moves = new Map<string, { to: string; where: Map<number, number> }>();

/**
 * Сборка занимает время, и следующее действие часто выбирают, не дождавшись её. Поэтому действия идут по очереди,
 * а номер листа, который был тогда на экране, now переводит в нынешний. undefined — этого листа уже нет.
 */
function inTurn(doc: string, work: (d: Doc, now: (page: number) => number | undefined) => Promise<void>): Promise<void> {
  const seen = docOf(doc)?.source.id;
  const start = async () => {
    const d = docOf(doc);
    if (d) await work(d, (page) => {
      let [at, id]: [number | undefined, string | undefined] = [page, seen];
      while (at !== undefined && id !== d.source.id) {
        const step = moves.get(id!);
        [at, id] = [step?.where.get(at), step?.to];
      }
      return at;
    });
  };
  const turn = (turns.get(doc) ?? Promise.resolve()).then(start, start);
  turns.set(doc, turn);
  return turn;
}

/** Лист перетащили: теперь он стоит перед листом to, а если такого нет — в самом конце */
export const movePage = (doc: string, page: number, to: number): Promise<void> => inTurn(doc, async (d, now) => {
  const [at, next] = [now(page), now(to)];
  if (at === undefined) return;
  const plan = await planOf(d);
  const [mine] = plan.splice(at, 1);
  const place = plan.findIndex((p) => p.from === next);
  plan.splice(place < 0 ? plan.length : place, 0, mine);
  await replan(doc, plan);
});

/** Действие с листом. Всё, что на нём лежит, переезжает вместе с ним. */
export const pageOp = (doc: string, op: PageOp, chosen: number): Promise<void> => inTurn(doc, async (d, now) => {
  const page = now(chosen);
  if (page === undefined) return;
  const plan = await planOf(d);
  if (op === 'remove' && plan.length === 1) throw new UserError(t('Это единственный лист. Добавьте другой, а потом уберите этот.'));
  if (op === 'left' || op === 'right') plan[page].turn = op === 'left' ? 270 : 90;
  else if (op === 'remove') plan.splice(page, 1);
  else if (op === 'copy') plan.splice(page + 1, 0, { from: page, turn: 0 });
  else if (op === 'blank') plan.splice(page + 1, 0, { from: null, turn: 0 });
  else plan.splice(op === 'up' ? Math.max(0, page - 1) : page + 1, 0, ...plan.splice(page, 1));
  await replan(doc, plan);
});

export async function replan(doc: string, plan: Plan): Promise<void> {
  const d = docOf(doc);
  if (!d) return;
  const view = await viewOf(d.source);
  const pages = plan.map((p): PlanPage => (p.from === null ? {} : { file: 0, page: p.from, turn: p.turn }));
  const now = await settled(d);
  // Убранные чужие пометки записаны по местам в списке листа, а слова, вписанные в снимок, — по местам на прежнем листе.
  // Новая сборка всё это перетасует, поэтому сначала переносим их в сам файл.
  const drawn = (e: Erase) => e.scan?.some((p) => p.to || p.as || p.layer);
  const fixed = Object.fromEntries(Object.entries(now.erase).filter(([, e]) => drawn(e) || e.notes?.length).map(([p, e]) => [p, drawn(e) ? e : { notes: e.notes }]));
  let from = toPdfFile(d.source);
  if (Object.keys(fixed).length) from = { name: from.name, bytes: await call('bake', [from, { objects: [], erase: fixed, assets: {}, flatten: false }]) };
  const [out] = await call('compose', [[from], { name: d.source.name, pages }]);
  const source = asSource({ name: d.source.name, bytes: out.bytes });
  await load(source);
  const { objects: was, erase: gone } = docOf(doc) ?? d;
  // Пока собирали, на листах успели что-то поправить: в файл ушло уже не последнее. А если сменился сам файл, то и план не для него.
  if (was !== d.objects || gone !== d.erase) return docOf(doc)?.source === d.source ? replan(doc, plan) : undefined;
  change(doc, () => {
    const where = new Map<number, number>();
    plan.forEach((p, i) => { if (p.from !== null && !where.has(p.from)) where.set(p.from, i); });
    const objects: Obj[] = [];
    const erase: Doc['erase'] = {};
    plan.forEach((p, i) => {
      if (p.from === null) return;
      let { width, height } = view.pages[p.from];
      let list = now.objects.filter((o) => o.page === p.from).map((o) => (where.get(p.from!) === i ? { ...freed(o), page: i } : clone(o, { page: i })));
      let e: Erase | undefined = now.erase[p.from] && !drawn(now.erase[p.from]) ? { ...now.erase[p.from], notes: undefined } : undefined;
      for (let t = 0; t < p.turn; t += 90) {
        list = list.map((o) => turnWith(o, height));
        e = turnErase(e, height)!;
        [width, height] = [height, width];
      }
      objects.push(...list.map((o) => (o.kind === 'link' && o.target !== undefined ? { ...o, target: where.get(o.target) ?? 0 } : o)));
      if (e) erase[i] = e;
    });
    moves.set(d.source.id, { to: source.id, where });
    return { source, objects, erase, selected: [] };
  });
}

/* ---------- Поля формы ---------- */

export const FIELD_NAMES: Record<FieldObj['type'], string> = texts({
  text: 'Строка', multiline: 'Несколько строк', check: 'Галочка', radio: 'Кружок', select: 'Выпадающий список', list: 'Список', date: 'Дата', number: 'Число', signature: 'Место для подписи', button: 'Кнопка',
});

const FIELD_SIZE: Record<FieldObj['type'], [number, number]> = {
  text: [180, 22], multiline: [220, 70], check: [14, 14], radio: [14, 14], select: [150, 22], list: [150, 60], date: [90, 22], number: [90, 22], signature: [170, 46], button: [110, 26],
};

export function newField(d: Doc, page: number, at: Point, box?: Box): FieldObj {
  const { field: type } = useEditor.getState().style;
  const [w, h] = FIELD_SIZE[type];
  const same = d.objects.filter((o): o is FieldObj => o.kind === 'field' && o.type === type);
  // Кружки одной группы носят одно имя: выбрать можно только один
  const last = same.at(-1);
  const name = type === 'radio' && last ? last.name : `${FIELD_NAMES[type]} ${same.length + 1}`;
  const mine = type === 'radio' ? same.filter((o) => o.name === name).length + 1 : 0;
  return {
    id: uid(), page, kind: 'field', type, name, ...(box && box.w > 6 && box.h > 6 ? box : { x: at[0], y: at[1] - h / 2, w, h }),
    options: type === 'radio' ? [t`Вариант ${mine}`] : type === 'select' || type === 'list' ? [t('Первый вариант'), t('Второй вариант')] : undefined,
    label: type === 'button' ? t('Напечатать') : undefined, action: type === 'button' ? 'print' : undefined,
  };
}

/** Найти в бланке места для заполнения и поставить на них поля. Их можно подвинуть, переименовать или удалить. */
export async function placeFields(doc: string, pages = '', o = { lines: true, cells: true, checks: true }): Promise<number> {
  const d = docOf(doc);
  if (!d) return 0;
  const file = isEdited(d) ? { name: d.source.name, bytes: await build(d) } : toPdfFile(d.source);
  const { fields, scans } = await runJob(t('Ищу поля'), `/editor/${doc}`, (c) => call('findFields', [file, { ...o, pages }], { signal: c.signal, onProgress: c.progress }));
  if (fields.length) add(doc, fields.map((f) => ({ ...f, id: uid(), kind: 'field' as const })), false);
  else if (scans.length) throw new UserError(t('Это скан без текста. Сначала распознайте его: по тексту понятно, как называются поля.'));
  toast(fields.length ? t`Поставлено полей: ${fields.length}. Лишние можно удалить, нужные — подвинуть.` : t('Пустых строк, клеток и квадратиков не нашлось. Поставьте поля руками.'), fields.length ? { kind: 'good' } : undefined);
  return fields.length;
}

/* ---------- Выравнивание ---------- */

export type Side = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Один объект равняем по листу, несколько — друг по другу */
export function align(doc: string, ids: string[], side: Side): void {
  change(doc, (d) => {
    const mine = d.objects.filter((o) => ids.includes(o.id));
    const page = viewNow(d.source)?.pages[mine[0]?.page];
    if (!page) return {};
    const box = mine.length > 1 ? around(mine) : { x: 0, y: 0, w: page.width, h: page.height };
    return { objects: d.objects.map((o) => {
      if (!ids.includes(o.id) || o.locked) return o;
      const b = outer(o);
      const dx = side === 'left' ? box.x - b.x : side === 'center' ? box.x + (box.w - b.w) / 2 - b.x : side === 'right' ? box.x + box.w - b.w - b.x : 0;
      const dy = side === 'top' ? box.y - b.y : side === 'middle' ? box.y + (box.h - b.h) / 2 - b.y : side === 'bottom' ? box.y + box.h - b.h - b.y : 0;
      return shift(o, dx, dy);
    }) };
  });
}

/** Одинаковые промежутки между объектами */
export function spread(doc: string, ids: string[], way: 'x' | 'y'): void {
  change(doc, (d) => {
    const [at, size] = way === 'x' ? (['x', 'w'] as const) : (['y', 'h'] as const);
    const mine = d.objects.filter((o) => ids.includes(o.id)).map((o) => ({ o, b: outer(o) })).sort((a, b) => a.b[at] - b.b[at]);
    if (mine.length < 3) return {};
    const last = mine.at(-1)!;
    const gap = (last.b[at] + last.b[size] - mine[0].b[at] - mine.reduce((s, m) => s + m.b[size], 0)) / (mine.length - 1);
    let next = mine[0].b[at];
    const move = new Map(mine.map(({ o, b }) => {
      const by = next - b[at];
      next += b[size] + gap;
      return [o.id, by];
    }));
    return { objects: d.objects.map((o) => (move.has(o.id) ? shift(o, way === 'x' ? move.get(o.id)! : 0, way === 'y' ? move.get(o.id)! : 0) : o)) };
  });
}

/** Показать обрезанную картинку целиком */
export function uncrop(o: ImageObj): ImageObj {
  const c = o.crop;
  if (!c) return o;
  const [w, h] = [o.w / c.w, o.h / c.h];
  return { ...cropTo(o, { x: o.x - c.x * w, y: o.y - c.y * h, w, h }), crop: undefined };
}
