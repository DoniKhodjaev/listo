import type { InkObj, MarkObj, MeasureObj, NoteObj, Obj } from '@/core/ops/bake';
import { over, type Measure } from '@/core/measure';
import type { FileNote, NoteKind, Reply } from '@/core/notes';
import type { Box } from '@/core/pdfium';
import { isMeasure } from '@/core/shapes';
import { uid } from '@/app/db';
import { absolute, around, fromPoints, fromStrokes, inside, type Point } from '@/editor/geometry';
import { change, discard, docOf, showPage, type Snap } from '@/editor/state';
import { texts } from '@/i18n';
import type { IconName } from '@/ui/icons';
import { useReader } from './state';

/** Пометка на листе: своя, которую ещё можно подвинуть и отменить, или та, что уже была в файле */
export interface Mark {
  key: string;
  page: number;
  kind: NoteKind;
  box: Box;
  boxes: Box[];
  color?: string;
  text: string;
  author?: string;
  date?: number;
  replies: Reply[];
  /** Измерение: его точки на листе, масштаб, толщина линии и кегль подписи */
  ruler?: Ruler;
  own?: OwnMark;
  file?: FileNote;
}
export type OwnMark = MarkObj | NoteObj | InkObj | MeasureObj;
export interface Ruler {
  measure: Measure;
  pts: Point[];
  width: number;
  size: number;
}

export const MARK_NAMES: Record<NoteKind, string> = texts({
  highlight: 'Маркер', underline: 'Подчёркнуто', strike: 'Зачёркнуто', squiggly: 'Волнистая линия', note: 'Заметка', ink: 'Рисунок', text: 'Надпись', stamp: 'Штамп', shape: 'Фигура', length: 'Длина', path: 'Ломаная', area: 'Площадь', file: 'Вложение',
});
export const MARK_ICONS: Record<NoteKind, IconName> = {
  highlight: 'highlighter', underline: 'textU', strike: 'textS', squiggly: 'textU', note: 'note', ink: 'pen', text: 'textT', stamp: 'stamp', shape: 'shapes', length: 'ruler', path: 'lineSegments', area: 'polygon', file: 'file',
};

const isMark = (o: Obj): o is OwnMark => o.kind === 'mark' || o.kind === 'note' || o.kind === 'ink' || isMeasure(o);

const fromObj = (o: OwnMark): Mark => ({
  key: o.id, page: o.page, kind: o.kind === 'mark' ? o.style : o.kind === 'shape' ? o.measure.what : o.kind, box: { x: o.x, y: o.y, w: o.w, h: o.h }, boxes: o.kind === 'mark' ? o.boxes : [o],
  color: o.kind === 'shape' ? o.stroke : o.color, text: o.text ?? '', author: o.author, date: o.date, replies: o.replies ?? [], own: o,
  ...(o.kind === 'shape' && { ruler: { measure: o.measure, pts: absolute(o), width: o.width, size: o.size ?? 10 } }),
});
const pairs = (flat: number[]) => Array.from({ length: flat.length >> 1 }, (_, i): Point => [flat[i * 2], flat[i * 2 + 1]]);
const rulerOf = (n: FileNote): Ruler | undefined => (n.measure && n.points ? { measure: n.measure, pts: pairs(n.points), width: n.width ?? 1, size: n.size ?? 10 } : undefined);
const fromFile = (n: FileNote): Mark => {
  const ruler = rulerOf(n);
  const at = ruler && fromPoints(ruler.pts);
  const box = at ? { x: at.x, y: at.y, w: at.w, h: at.h } : n.kind === 'ink' || n.kind === 'note' ? n.box : around(n.boxes);
  return { key: `f${n.page}:${n.at}`, page: n.page, kind: n.kind, box, boxes: at ? [box] : n.boxes, color: n.color, text: n.text, author: n.author, date: n.date, replies: n.replies, file: n , ruler };
};

/** Все пометки документа по порядку чтения */
export function marksOf(d: Snap, notes: FileNote[]): Mark[] {
  const list = [...notes.filter((n) => !d.erase[n.page]?.notes?.includes(n.at)).map(fromFile), ...d.objects.filter(isMark).filter((o) => !o.hidden).map(fromObj)];
  return list.sort((a, b) => a.page - b.page || (Math.abs(a.box.y - b.box.y) < 6 ? a.box.x - b.box.x : a.box.y - b.box.y));
}

/* ---------- Что под курсором ---------- */

/** Рисунок ловится по самой линии, а не по всей рамке */
function nearInk([x, y]: Point, strokes: Point[][], reach: number): boolean {
  return strokes.some((s) => s.some(([bx, by], i) => {
    const [ax, ay] = s[Math.max(0, i - 1)];
    const len = (bx - ax) ** 2 + (by - ay) ** 2;
    const k = len ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len)) : 0;
    return Math.hypot(x - ax - k * (bx - ax), y - ay - k * (by - ay)) <= reach;
  }));
}

function strokesOf(m: Mark): { strokes: Point[][]; width: number } | null {
  const o = m.own;
  if (o?.kind === 'ink') return { width: o.width, strokes: o.strokes.map((s) => Array.from({ length: Math.floor(s.length / 3) }, (_, i): Point => [o.x + s[i * 3] * o.w, o.y + s[i * 3 + 1] * o.h])) };
  if (!m.file?.strokes) return null;
  return { width: m.file.width ?? 1, strokes: m.file.strokes.map((s) => Array.from({ length: Math.floor(s.length / 2) }, (_, i): Point => [s[i * 2], s[i * 2 + 1]])) };
}

export function markAt(list: Mark[], at: Point, slack = 0): Mark | undefined {
  const deep = new Set<Mark>();
  const hits = list.filter((m) => {
    if (m.ruler) {
      const how = over({ ...m.ruler, ...fromPoints(m.ruler.pts) }, at, slack);
      if (how === 'inside') deep.add(m);
      return !!how;
    }
    const ink = m.kind === 'ink' && strokesOf(m);
    return ink ? inside(m.box, at, 6 + slack) && nearInk(at, ink.strokes, ink.width / 2 + 4 + slack) : m.boxes.some((b) => inside(b, at, 0.5 + slack));
  });
  // Заметка на абзаце, который весь выделен маркером, ловится первой, а комната — последней: внутри неё свои размеры
  return hits.sort((a, b) => +deep.has(a) - +deep.has(b) || a.box.w * a.box.h - b.box.w * b.box.h)[0];
}

/* ---------- Поменять и убрать ---------- */

/** Пометку из файла можно перекрасить и дописать: на её месте появляется такая же своя */
export const canChange = (m: Mark) => !!m.own || ['highlight', 'underline', 'strike', 'squiggly', 'note'].includes(m.kind) || (m.kind === 'ink' && !!m.file?.strokes?.length) || !!m.ruler;

/** Такая же пометка, но своя: из файла её взяли, чтобы поменять */
export function ours(n: FileNote): OwnMark {
  const base = { id: uid(), page: n.page, author: n.author, date: n.date, replies: n.replies.length ? n.replies : undefined };
  if (n.kind === 'note') return { ...base, kind: 'note', text: n.text, color: n.color ?? '#ffe066', x: n.box.x, y: n.box.y, w: 20, h: 20 };
  const ruler = rulerOf(n);
  if (ruler) return { ...base, kind: 'shape', shape: ruler.measure.what === 'area' ? 'poly' : 'line', stroke: n.color ?? '#bf3420', opacity: n.opacity, text: n.text || undefined, width: ruler.width, size: ruler.size, measure: ruler.measure, ...fromPoints(ruler.pts) };
  const more = { ...base, opacity: n.opacity, text: n.text || undefined, color: n.color ?? '#ffe066' };
  if (n.kind === 'ink') return { ...more, kind: 'ink', note: true, width: n.width ?? 1, ...fromStrokes(n.strokes!.map((s) => Array.from({ length: Math.floor(s.length / 2) }, (_, i) => [s[i * 2], s[i * 2 + 1], 0.5]).flat())) };
  return { ...more, kind: 'mark', style: n.kind as MarkObj['style'], boxes: n.boxes, ...around(n.boxes) };
}

export function without(d: Snap, list: Mark[]): Pick<Snap, 'objects' | 'erase'> {
  const erase = { ...d.erase };
  for (const { file } of list) if (file) erase[file.page] = { ...erase[file.page], notes: [...(erase[file.page]?.notes ?? []), file.at] };
  const gone = new Set(list.map((m) => m.key));
  return { objects: gone.size && list.some((m) => m.own) ? d.objects.filter((o) => !gone.has(o.id)) : d.objects, erase };
}

export function dropMarks(doc: string, list: Mark[]): void {
  if (list.length) change(doc, (d) => without(d, list));
  useReader.setState({ card: null });
}

/** Возвращает новый ключ: пометка из файла после первой правки становится своей */
export function editMark(doc: string, m: Mark, p: { color?: string; text?: string; replies?: Reply[] }): string {
  const o = m.own ?? ours(m.file!);
  const { color, ...rest } = p;
  const next = { ...o, ...rest, ...(color && (o.kind === 'shape' ? { stroke: color } : { color })) } as Obj;
  change(doc, (d) => (m.own ? { objects: d.objects.map((x) => (x.id === o.id ? next : x)) } : { ...without(d, [m]), objects: [...d.objects, next] }), p.text !== undefined ? `note:${o.id}` : '');
  return o.id;
}

/** Показать пометку на листе и открыть её карточку */
export function reveal(doc: string, m: Mark): void {
  showPage(doc, m.page, m.box.y, { x: m.box.x });
  useReader.setState({ card: { doc, key: m.key }, picked: null });
}

/** Закрыть карточку. Заметку, в которой так ничего и не написали, убираем вместе с шагом отмены. */
export function closeCard(): void {
  const { card } = useReader.getState();
  if (!card) return;
  useReader.setState({ card: null });
  const d = docOf(card.doc);
  if (card.fresh && d) {
    const o = d.objects.find((x) => x.id === card.key);
    if (o?.kind === 'note' && !o.text.trim()) discard(d.id, o.id);
  }
}
