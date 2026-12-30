import { create } from 'zustand';
import type { FieldObj, MarkObj, Obj, ShapeObj, TextObj } from '@/core/ops/bake';
import type { FieldValue } from '@/core/ops/forms';
import type { Box, Erase } from '@/core/pdfium';
import { uid } from '@/app/db';
import type { DeskFile } from '@/app/desk';
import { setSettings, useSettings } from '@/app/settings';
import type { Placing } from './pictures';
import type { TextPick } from './words';

export type Tool = 'select' | 'edit' | 'text' | 'sign' | 'stamp' | 'image' | 'cut' | 'mark' | 'pen' | 'shape' | 'hide' | 'note' | 'link' | 'field';

/** Всё, что можно отменить одним шагом */
export interface Snap {
  /** Исходные страницы. Повернули или убрали лист — здесь новый исходник. */
  source: DeskFile;
  objects: Obj[];
  /** Надписи и картинки, которые сняли со страниц */
  erase: Record<number, Erase>;
  /** Заполненные поля формы */
  values: Record<string, FieldValue>;
}

export interface Doc extends Snap {
  /** Файл на столе */
  id: string;
  past: Snap[];
  future: Snap[];
  selected: string[];
  /** Что от нас лежит на столе. Байты там другие — файл поменял кто-то ещё, и правки уже не к нему. */
  shown: Uint8Array;
  baked: Snap;
}

/** Последние выбранные настройки инструментов: новый текст выглядит как предыдущий */
export interface Style {
  text: Pick<TextObj, 'font' | 'bold' | 'italic' | 'underline' | 'strike' | 'size' | 'color' | 'align' | 'leading' | 'fill'>;
  insert: 'text' | 'date' | 'check' | 'cross';
  shape: Pick<ShapeObj, 'shape' | 'stroke' | 'fill' | 'width' | 'dash' | 'radius'>;
  pen: { color: string; width: number; marker: boolean };
  marker: { color: string; width: number };
  mark: Pick<MarkObj, 'style' | 'color'>;
  cut: { as: 'vector' | 'image' | 'text'; clear: boolean; lasso: boolean; remove: boolean };
  edit: 'block' | 'line' | 'word';
  hide: 'black' | 'white';
  note: string;
  field: FieldObj['type'];
}

const STYLE: Style = {
  text: { font: 'arial', bold: false, italic: false, underline: false, strike: false, size: 12, color: '#1b2320', align: 'left', leading: 1.2, fill: '' },
  insert: 'text',
  shape: { shape: 'rect', stroke: '#bf3420', fill: '', width: 1.5, dash: 'solid', radius: 0 },
  pen: { color: '#2b3fa8', width: 1.6, marker: false },
  marker: { color: '#ffe066', width: 14 },
  mark: { style: 'highlight', color: '#ffe066' },
  cut: { as: 'vector', clear: false, lasso: false, remove: false },
  edit: 'block',
  hide: 'black',
  note: '#ffe066',
  field: 'text',
};

export type Zoom = number | null | 'page';

interface Editor {
  docs: Record<string, Doc>;
  tabs: string[];
  /** Один или два документа рядом */
  panes: (string | null)[];
  pane: number;
  /** Страница перед глазами в каждом документе */
  at: Record<string, number>;
  /** Просьба показать место в документе */
  goal: { doc: string; page: number; x?: number; y?: number; /** Поставить к верхнему краю окна, даже если место и так видно */ top?: boolean; /** Вернуться ровно туда, где стояли: Place.dy */ dy?: number; n: number } | null;
  tool: Tool;
  placing: Placing | null;
  editing: string | null;
  crop: string | null;
  /** Место для подписи, на которое нажали: выбранная подпись встанет ровно туда */
  spot: { doc: string; page: number; box: Box } | null;
  clipboard: Obj[];
  /** Выделенный мышью текст самой страницы */
  picked: (TextPick & { doc: string }) | null;
  style: Style;
  find: boolean;
  /** Найденное: at — номер места, которое сейчас показываем */
  found: { doc: string; query: string; list: { page: number; boxes: Box[] }[]; at: number } | null;
  /** Полоса с листами слева */
  thumbs: boolean;
  /** Масштаб в каждой половине: null — по ширине окна, page — лист целиком */
  zoom: Zoom[];
  /** Масштаб, который получился на самом деле */
  real: number[];
}

export const useEditor = create<Editor>()(() => {
  const saved = (useSettings.getState().options.editor ?? {}) as Partial<Style>;
  return {
    docs: {}, tabs: [], panes: [null], pane: 0, at: {}, goal: null, tool: 'select', placing: null, editing: null, crop: null, spot: null, clipboard: [], picked: null, find: false, found: null, thumbs: innerWidth > 1180, zoom: [null, null], real: [1, 1],
    style: Object.fromEntries(Object.entries(STYLE).map(([k, v]) => [k, typeof v === 'object' ? { ...v, ...(saved[k as keyof Style] as object) } : (saved[k as keyof Style] ?? v)])) as unknown as Style,
  };
});

const get = useEditor.getState;
export const docOf = (id: string | null | undefined): Doc | undefined => (id ? get().docs[id] : undefined);
export const snapOf = (d: Snap): Snap => ({ source: d.source, objects: d.objects, erase: d.erase, values: d.values });
export const sameSnap = (a: Snap, b: Snap) => a.source === b.source && a.objects === b.objects && a.erase === b.erase && a.values === b.values;
export const isDirty = (d: Doc) => !sameSnap(d, d.baked);
/** Есть ли у документа живые правки поверх исходника */
export const isEdited = (s: Snap) => s.objects.length > 0 || Object.keys(s.erase).length > 0 || Object.keys(s.values).length > 0;

export function patch(id: string, p: Partial<Doc>): void {
  useEditor.setState((s) => (s.docs[id] ? { docs: { ...s.docs, [id]: { ...s.docs[id], ...p } } } : s));
}

export function setStyle<K extends keyof Style>(key: K, value: Style[K] extends object ? Partial<Style[K]> : Style[K]): void {
  const { style } = get();
  const next = { ...style, [key]: typeof value === 'object' ? { ...(style[key] as object), ...value } : value };
  useEditor.setState({ style: next });
  setSettings({ options: { ...useSettings.getState().options, editor: next as unknown as Record<string, unknown> } });
}

export function setTool(tool: Tool): void {
  endTyping();
  useEditor.setState({ tool, placing: null, crop: null, spot: null, picked: null });
}

/** Тексты, в которых ещё ничего не напечатали */
export const fresh = new Set<string>();

/** Закончить набор. Пустую надпись убираем: на странице её не видно, а в файле она осталась бы. */
export function endTyping(): void {
  const { editing, docs } = get();
  if (!editing) return;
  useEditor.setState({ editing: null });
  for (const d of Object.values(docs)) {
    const o = d.objects.find((x) => x.id === editing);
    if (o?.kind !== 'text') continue;
    if (!o.text.trim()) fresh.has(editing) ? discard(d.id, editing) : remove(d.id, [editing]);
    // Новая надпись — один шаг отмены, сколько бы её ни набирали
    else if (fresh.has(editing)) patch(d.id, { past: d.past.filter((s) => !s.objects.some((x) => x.id === editing)) });
  }
  fresh.delete(editing);
}

/* ---------- Правки с отменой ---------- */

let last = { id: '', key: '', at: 0 };

/** Один шаг отмены. Одинаковый merge подряд (ползунок, набор текста) сливается в один шаг. */
export function change(id: string, fn: (d: Doc) => Partial<Snap> & { selected?: string[] }, merge = ''): void {
  const d = docOf(id);
  if (!d) return;
  const now = performance.now();
  const same = merge !== '' && last.id === id && last.key === merge && now - last.at < 1500;
  last = { id, key: merge, at: now };
  patch(id, { ...fn(d), past: same ? d.past : [...d.past, snapOf(d)].slice(-200), future: [] });
}

export function edit(id: string, ids: readonly string[], fn: (o: Obj) => Obj, merge = ''): void {
  change(id, (d) => ({ objects: d.objects.map((o) => (ids.includes(o.id) ? fn(o) : o)) }), merge && `${merge}:${ids.join()}`);
}

export function add(id: string, list: Obj[], select = true): void {
  change(id, (d) => ({ objects: [...d.objects, ...list], ...(select ? { selected: list.map((o) => o.id) } : {}) }));
}

export function remove(id: string, ids: readonly string[]): void {
  if (ids.length) change(id, (d) => ({ objects: d.objects.filter((o) => !ids.includes(o.id)), selected: [] }));
}

/** Пока тянут мышью, показываем без записи в историю; в конце весь жест — один шаг */
export const draft = (id: string, objects: Obj[]) => patch(id, { objects });
export function finish(id: string, before: Snap): void {
  const d = docOf(id);
  if (d && !sameSnap(d, before)) patch(id, { past: [...d.past, before].slice(-200), future: [] });
}

function step(id: string, from: 'past' | 'future'): void {
  const d = docOf(id);
  const s = from === 'past' ? d?.past.at(-1) : d?.future[0];
  if (!d || !s) return;
  last = { id: '', key: '', at: 0 };
  patch(id, {
    ...s,
    past: from === 'past' ? d.past.slice(0, -1) : [...d.past, snapOf(d)],
    future: from === 'past' ? [snapOf(d), ...d.future] : d.future.slice(1),
    selected: d.selected.filter((x) => s.objects.some((o) => o.id === x)),
  });
  useEditor.setState({ editing: null, crop: null });
}

/** Только что созданный пустой текст убираем вместе с шагом отмены, будто его и не было */
export function discard(id: string, object: string): void {
  const d = docOf(id);
  if (!d) return;
  const past = [...d.past];
  while (past.at(-1)?.objects.some((o) => o.id === object)) past.pop();
  const back = past.pop();
  if (back) patch(id, { ...back, past, selected: [] });
}

export const undo = (id: string) => step(id, 'past');
export const redo = (id: string) => step(id, 'future');

export const setZoom = (pane: number, z: Zoom) => useEditor.setState((s) => ({ zoom: s.zoom.map((v, i) => (i === pane ? (typeof z === 'number' ? Math.min(8, Math.max(0.15, z)) : z) : v)) }));

export const select = (id: string, ids: string[]) => patch(id, { selected: ids });
export const showPage = (doc: string, page: number, y?: number, more?: { x?: number; top?: boolean; dy?: number }) => useEditor.setState((s) => ({ goal: { doc, page, y, ...more, n: (s.goal?.n ?? 0) + 1 } }));

/* ---------- Порядок, копии, буфер ---------- */

export type Order = 'front' | 'back' | 'up' | 'down';

export function reorder(id: string, ids: readonly string[], to: Order): void {
  change(id, (d) => {
    const mine = d.objects.filter((o) => ids.includes(o.id));
    const rest = d.objects.filter((o) => !ids.includes(o.id));
    if (to === 'front') return { objects: [...rest, ...mine] };
    if (to === 'back') return { objects: [...mine, ...rest] };
    const list = [...d.objects];
    const move = to === 'up' ? 1 : -1;
    const order = list.map((o, i) => (ids.includes(o.id) ? i : -1)).filter((i) => i >= 0);
    for (const i of to === 'up' ? order.reverse() : order) {
      // Меняемся с ближайшим соседом на той же странице: чужие страницы на глаз ничего не решают
      let j = i + move;
      while (list[j] && list[j].page !== list[i].page) j += move;
      if (list[j] && !ids.includes(list[j].id)) [list[i], list[j]] = [list[j], list[i]];
    }
    return { objects: list };
  });
}

/** Надпись сама по себе: с местом на скане, откуда её взяли, больше не связана */
export function freed(o: Obj): Obj {
  if (o.kind !== 'text' || !o.scan) return o;
  const { scan: _, ...rest } = o;
  return rest;
}

export const clone = <T extends Obj>(o: T, p: Partial<Obj> = {}): T => ({ ...structuredClone(freed(o)), ...p, id: uid(), locked: false }) as T;

export function copy(id: string): number {
  const d = docOf(id);
  const list = d?.objects.filter((o) => d.selected.includes(o.id)) ?? [];
  if (list.length) useEditor.setState({ clipboard: list });
  return list.length;
}
