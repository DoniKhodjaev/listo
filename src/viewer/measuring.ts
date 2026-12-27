import { create } from 'zustand';
import type { MeasureObj } from '@/core/ops/bake';
import { areaOf, byKnown, lengthOf, scaleName, scalesIn, tidy, unitFor, type Measure, type Point, type Unit } from '@/core/measure';
import type { PageScale } from '@/core/measure-pdf';
import { uid } from '@/app/db';
import { toast } from '@/app/toast';
import { fromPoints, inside } from '@/editor/geometry';
import { add, change, docOf, type Snap } from '@/editor/state';
import { viewNow } from '@/editor/files';
import { t } from '@/i18n';
import type { View } from '@/worker/views';
import { extrasNow } from './extras';
import { marksOf, ours, without, type Mark } from './marks';
import { linesNow } from './pick';
import { Net } from './snap';
import { useReader } from './state';

/** Измерения на листе: в каком масштабе, какие точки уже поставлены и что с ними сделать */

export type Scale = Pick<Measure, 'by' | 'unit'>;
export interface KnownScale extends Scale {
  /** Откуда известен: выбрал человек, записан в файле, есть у готовых измерений, написан на листе, выбран на соседнем листе или никем не назван */
  from: 'set' | 'file' | 'mark' | 'sheet' | 'last' | 'none';
}

/** Точки, которые уже поставлены, и вид будущего измерения */
export interface Laying {
  doc: string;
  page: number;
  pts: Point[];
  width: number;
  size: number;
}

interface RulerState {
  set: Record<string, Record<number, Scale>>;
  last: Record<string, Scale>;
  laying: Laying | null;
  /** Ведут линию по размеру, который человек знает */
  known: boolean;
  /** Линию провели, осталось спросить, сколько это */
  ask: { doc: string; page: number; dots: number } | null;
  /** Окно со своим масштабом: для листа или для одного измерения */
  other: { doc: string; page: number; mark?: string } | null;
}
export const useRuler = create<RulerState>()(() => ({ set: {}, last: {}, laying: null, known: false, ask: null, other: null }));

/* ---------- Масштаб ---------- */

const size = (s: PageScale) => s.box.w * s.box.h;

export function scaleFor({ page, at, liked, set, last, scales, marks, words }: { page: number; at?: Point; liked: Unit; set?: Scale; last?: Scale; scales: PageScale[]; marks: Mark[]; words: string[] }): KnownScale {
  const plain = ({ by, unit }: Scale): Scale => ({ by, unit });
  if (set) return { ...plain(set), from: 'set' };
  const here = scales.filter((s) => s.page === page && (!at || inside(s.box, at))).sort((a, b) => size(a) - size(b));
  const file = at ? here[0] : here.at(-1);
  if (file) return { ...plain(file), from: 'file' };
  // Измерения без масштаба о масштабе ничего не говорят
  const mark = marks.filter((m) => m.page === page && m.ruler && m.ruler.measure.by !== 1).at(-1);
  if (mark) return { ...plain(mark.ruler!.measure), from: 'mark' };
  const said = scalesIn(words);
  if (said.length === 1) return { by: said[0].by, unit: said[0].unit ?? unitFor(said[0].by, liked), from: 'sheet' };
  if (last) return { ...plain(last), from: 'last' };
  return { by: 1, unit: unitFor(1, liked), from: 'none' };
}

export const rulersOn = (doc: string, page: number): Mark[] => {
  const d = docOf(doc);
  return d ? marksOf(d, extrasNow(d.source).notes).filter((m) => m.page === page && m.ruler) : [];
};
export const wordsOn = (doc: string, page: number): string[] => {
  const view = viewNow(docOf(doc)?.source);
  return ((view && linesNow(view, page)) ?? []).map((l) => l.words.map((w) => w.text).join(' '));
};

export function scaleAt(doc: string, page: number, at?: Point): KnownScale {
  const { set, last } = useRuler.getState();
  const { scales } = extrasNow(docOf(doc)?.source);
  return scaleFor({ page, at, liked: useReader.getState().look.measure.unit, set: set[doc]?.[page], last: last[doc], scales, marks: rulersOn(doc, page), words: wordsOn(doc, page) });
}

/** Те же линии в другом масштабе. Измерение из файла при этом становится своим. */
export function recount(d: Snap, list: Mark[], s: Scale): Pick<Snap, 'objects' | 'erase'> {
  const again = <T extends MeasureObj>(o: T): T => ({ ...o, measure: { ...o.measure, by: s.by, unit: s.unit } });
  const own = new Set(list.filter((m) => m.own).map((m) => m.key));
  const file = list.filter((m) => m.file);
  const rest = without(d, file);
  return { erase: rest.erase, objects: [...rest.objects.map((o) => (own.has(o.id) ? again(o as MeasureObj) : o)), ...file.map((m) => again(ours(m.file!) as MeasureObj))] };
}

/** Новый масштаб листа. Измерения, сделанные до него наугад, пересчитываем сразу, а про остальные спрашиваем: на листе бывают узлы в другом масштабе. */
export function setScale(doc: string, page: number, s: Scale): void {
  const before = scaleAt(doc, page);
  useRuler.setState((r) => ({ set: { ...r.set, [doc]: { ...r.set[doc], [page]: s } }, last: { ...r.last, [doc]: s } }));
  const all = rulersOn(doc, page);
  const { by, unit } = s;
  const mine = all.filter(({ ruler }) => (before.from === 'none' || before.by === by) && ruler!.measure.by === before.by && (ruler!.measure.by !== by || ruler!.measure.unit !== unit));
  if (mine.length) change(doc, (d) => recount(d, mine, s));
  const left = all.filter((m) => !mine.includes(m) && m.ruler!.measure.by !== by);
  if (left.length) toast(t`Новые измерения на этом листе будут в масштабе ${scaleName(by)}. Прежние остались в своём.`, { action: { label: t('Пересчитать и прежние'), run: () => change(doc, (d) => recount(d, rulersOn(doc, page), s)) } });
}

/** Масштаб одного измерения */
export function rescale(doc: string, m: Mark, s: Scale): void {
  const d = docOf(doc);
  if (!d) return;
  change(doc, (x) => recount(x, [m], s));
  // Из файла измерение стало своим: карточка остаётся открытой у него
  const key = m.own ? m.key : docOf(doc)!.objects.at(-1)!.id;
  useReader.setState((r) => (r.card?.doc === doc && r.card.key === m.key ? { card: { doc, key } } : r));
}

/* ---------- Точки одна за другой ---------- */

/** Сколько точек нужно, чтобы измерение получилось */
export const enough = (what: Measure['what']) => (what === 'area' ? 3 : 2);
const kind = (): Measure['what'] => (useRuler.getState().known ? 'length' : useReader.getState().look.measure.what);

export function dropLaying(): void {
  if (useRuler.getState().laying) useRuler.setState({ laying: null });
}

export function stepBack(): void {
  useRuler.setState(({ laying }) => ({ laying: laying && laying.pts.length > 1 ? { ...laying, pts: laying.pts.slice(0, -1) } : null }));
}

/** Измерение, каким оно станет, если закончить сейчас */
export function draftOf(l: Laying, tip?: Point): MeasureObj | null {
  const { look } = useReader.getState();
  const pts = tip ? [...l.pts, tip] : l.pts;
  if (pts.length < 2) return null;
  const what = kind();
  // Пока контур не раскрылся, площади ещё нет: это просто линия
  const now = what === 'area' && areaOf(pts) < 1 ? 'path' : what;
  const dot = extrasNow(docOf(l.doc)?.source).dots[l.page];
  const { by, unit } = useRuler.getState().known ? { by: 1, unit: 'mm' as const } : scaleAt(l.doc, l.page, l.pts[0]);
  return { id: 'laying', page: l.page, kind: 'shape', shape: now === 'area' ? 'poly' : 'line', stroke: look.measure.color, width: l.width, size: l.size, measure: { what: now, by, unit, ...(dot && { dot }) }, ...fromPoints(pts) };
}

/** Закончить: точек хватает — измерение готово, не хватает — линии как не было */
export function finishLaying(tip?: Point): void {
  const { laying, known } = useRuler.getState();
  if (!laying) return;
  const o = draftOf(laying, tip);
  useRuler.setState({ laying: null });
  const pts = tip ? [...laying.pts, tip] : laying.pts;
  if (!o || pts.length < enough(kind()) || lengthOf(pts) < 1) return;
  if (known) return useRuler.setState({ known: false, ask: { doc: laying.doc, page: laying.page, dots: lengthOf(pts) * (o.measure.dot ?? 1) } });
  add(laying.doc, [{ ...o, id: uid(), date: Date.now() }], false);
}

export const knownScale = (dots: number, value: number, unit: Unit): Scale => ({ by: tidy(byKnown(dots, value, unit)), unit });

/* ---------- Линии чертежа ---------- */

const nets = new WeakMap<View, Map<number, Promise<Net>>>();
/** Сетка линий листа. Не прочиталась — мерить можно и без прилипания. */
export function netOf(view: View, page: number): Promise<Net> {
  const got = nets.get(view) ?? new Map<number, Promise<Net>>();
  nets.set(view, got);
  let p = got.get(page);
  if (!p) got.set(page, (p = view.strokes(page).then((s) => new Net(s), () => new Net(new Float32Array()))));
  return p;
}
