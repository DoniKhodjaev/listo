import type { Word } from '@/core/layout';
import type { Obj, Taken, TextObj } from '@/core/ops/bake';
import type { Box, Erase, Patch } from '@/core/pdfium';
import type { Ask } from '@/core/scan/retype';
import { inside, outer, spin, type Point } from './geometry';

/**
 * Какие надписи листа вписать в сам снимок, а какие оставить поверх него.
 * Здесь только правила; считает и рисует движок.
 */

/** Надпись со скана, в которой с тех пор меняли только буквы */
export type Kept = TextObj & { scan: Taken };

/** Правки листа, уже вписанные в снимок: чем закрыты его слова и какие надписи в нём стоят */
export interface Written {
  patches: Patch[];
  /** Первое слово надписи → что в ней теперь написано */
  texts: Record<string, string>;
}

const LOOK = ['font', 'bold', 'italic', 'underline', 'strike', 'size', 'color', 'align', 'leading', 'fill', 'pad', 'indent', 'auto', 'blend', 'under', 'flipX', 'flipY', 'angle', 'hidden'] as const;

type Placed = Taken['was'];
/** Угол или середина рамки, которые стоят на месте, пока она растёт за текстом */
function pinOf(o: Placed): Point {
  const [dx, dy] = spin(((o.align === 'center' ? 0.5 : o.align === 'right' ? 1 : 0) - 0.5) * o.w, -0.5 * o.h, o.angle);
  return [o.x + o.w / 2 + dx, o.y + o.h / 2 + dy];
}
const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');
const breaksOf = (text: string) => text.split('\n').length;

export function kept(o: Obj): o is Kept {
  if (o.kind !== 'text' || o.scan?.page !== o.page) return false;
  const { was } = o.scan;
  if (LOOK.some((k) => (o[k] || '') !== (was[k] || '')) || (o.opacity ?? 1) !== (was.opacity ?? 1) || (!o.auto && Math.abs(o.w - was.w) > 0.05)) return false;
  const [[x, y], [x0, y0]] = [pinOf(o), pinOf(was)];
  if (Math.abs(x - x0) > 0.05 || Math.abs(y - y0) > 0.05) return false;
  // Своих строк на снимке не прибавить. Меньше их стать может, но только вместе со словами.
  const more = breaksOf(o.text) - breaksOf(was.text);
  return !more || (more < 0 && wordsOf(o.text) !== wordsOf(was.text));
}

const holds = ({ word }: Patch, w: Word) => inside(word, [w.x + w.w / 2, w.y + w.h / 2]);
/** Про одно ли слово снимка речь. У слов, которые встали рядом с заменённым, рамка пустая, но угол тот же. */
const same = (a: Patch, b: Patch) => Math.abs(a.word.x - b.word.x) < 0.01 && Math.abs(a.word.y - b.word.y) < 0.01;
export const keyOf = ([w]: Word[]) => `${w.x}:${w.by}`;

/** Буквы ниже строчного просвета: рамка надписи выше их и сверху, и снизу */
function frameOf(o: TextObj): Box {
  const { x, y, w, h } = outer(o);
  const air = Math.min(h / 4, o.size * 0.15);
  return { x, y: y + air, w, h: h - air * 2 };
}

/** Что вписать в снимок листа. null — вписывать нечего. editing — надпись, которую ещё набирают: в списке она всегда есть, и всегда последняя. */
export function askOf(objects: Obj[], erase: Erase | undefined, editing: string | null = null): Ask | null {
  const own = objects.filter(kept);
  const list = [...own.filter((o) => o.id !== editing && o.text !== o.scan.was.text), ...own.filter((o) => o.id === editing)];
  if (!list.length) return null;
  const words = own.flatMap((o) => o.scan.words);
  return {
    list: list.map((o) => ({ words: o.scan.words, was: o.scan.was.text, now: o.text, box: frameOf(o) })),
    gone: (erase?.scan ?? []).filter((p) => !words.some((w) => holds(p, w))),
    busy: objects.flatMap((o) => (o.kind === 'text' && o.scan && !o.hidden && !kept(o) ? [frameOf(o)] : [])),
  };
}

/**
 * Что стереть с листа и какие надписи уже видны на самом снимке: рисовать их поверх не надо. Надпись, которую
 * сейчас набирают или ещё не вписали, лежит на чистой бумаге, а взятая и не изменённая оставляет снимок как был.
 */
export function inked(objects: Obj[], erase: Erase | undefined, sheet: Written | undefined, editing: string | null): { erase: Erase | undefined; written: Set<string> } {
  const own = objects.filter(kept).filter((o) => o.id !== editing && (sheet?.texts[keyOf(o.scan.words)] ?? o.scan.was.text) === o.text);
  const written = new Set(own.map((o) => o.id));
  const taken = erase?.scan ?? [];
  if (!taken.length) return { erase, written };
  const words = own.flatMap((o) => o.scan.words);
  const bare = taken.filter((p) => !words.some((w) => holds(p, w)));
  const drawn = (sheet?.patches ?? []).filter((p) => (p.to || taken.some((b) => same(b, p))) && !bare.some((b) => same(b, p)));
  const scan = [...bare, ...drawn];
  const { text = [], images = [], notes = [] } = erase!;
  return { erase: scan.length || text.length || images.length || notes.length ? { ...erase, scan } : undefined, written };
}

/** Что из надписей со скана стоит на самой картинке листа. null — там чистая бумага, и буквы рисуем поверх неё. */
export type Shown = ReadonlyMap<string, string | null>;
export const shownOf = (objects: Obj[], written: ReadonlySet<string>): Shown => new Map(objects.filter(kept).map((o) => [o.id, written.has(o.id) ? o.text : null]));

/** Буквы надписи видны на картинке листа, и второй раз их рисовать не надо. Только что взятое слово стоит на ней, пока не пришла новая, без него. */
export const onPaper = (o: Obj, shown: Shown): boolean => kept(o) && (shown.has(o.id) ? shown.get(o.id) : o.scan.was.text) === o.text;
