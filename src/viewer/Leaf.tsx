import { memo, useEffect, useRef, useState, type CSSProperties, type PointerEvent as Press } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { InkObj, MarkObj, NoteObj, Obj } from '@/core/ops/bake';
import type { FieldInfo } from '@/core/ops/forms';
import type { PageLink } from '@/core/outline';
import type { Box } from '@/core/pdfium';
import type { View } from '@/worker/views';
import { uid } from '@/app/db';
import { toast } from '@/app/toast';
import { t } from '@/i18n';
import { PageCanvas } from '@/ui/PageCanvas';
import { FormLayer } from '@/editor/FormLayer';
import { around as frameOf, boxOf, fromStrokes, type Point } from '@/editor/geometry';
import { clicks, track } from '@/editor/gesture';
import { ObjectView } from '@/editor/ObjectView';
import { css, Hits, type Hit } from '@/editor/opened';
import { places } from '@/editor/Stage';
import { add, change, docOf, finish, patch, showPage, snapOf, useEditor } from '@/editor/state';
import { spotAt } from '@/editor/words';
import { Card, PickBar } from './Card';
import { extrasNow } from './extras';
import { closeCard, dropMarks, markAt, marksOf, without, type Mark } from './marks';
import { around, between, caretAt, caretOf, linesNow, loadLines, pick, under, type Caret } from './pick';
import { useMeasuring } from './Ruler';
import { shownBox, toSheet, turned, type Turn } from './spread';
import { setReadTool, useReader } from './state';

interface Props {
  doc: string;
  index: number;
  view: View;
  z: number;
  near: boolean;
  turn: Turn;
  fields: FieldInfo[];
  hits: Hit[];
  now: number;
  links: PageLink[];
  marks: Mark[];
}

/** Лист, который читают. Повёрнутый показ — это тот же лист, повёрнутый целиком вместе с пометками. */
export const Leaf = memo(function Leaf(p: Props) {
  const { view, index, z, near, turn } = p;
  const { w, h } = turned(view.pages[index], turn);
  return (
    <div className="page-slot" data-page={index} data-doc={p.doc} style={{ width: w * z, height: h * z }}>
      {near ? <Open {...p} /> : <div className="page sheet" />}
      <span className={view.pages.length > 99 ? 'page-no num over' : 'page-no num'}>{index + 1}</span>
    </div>
  );
});

const NONE: Obj[] = [];
/** Писали пером: значит, палец на том же экране нужен, чтобы листать */
let withPen = false;
/** Документы, про которые уже сказали, что это скан */
const told = new Set<string>();

function spun(turn: Turn, w: number, h: number): CSSProperties | undefined {
  if (!turn) return undefined;
  const [x, y] = turn === 90 ? [h, 0] : turn === 180 ? [w, h] : [0, w];
  return { inset: 'auto', left: 0, top: 0, width: w, height: h, transformOrigin: '0 0', transform: `translate(${x}px, ${y}px) rotate(${turn}deg)` };
}

const NUMBER = /^(https?:|mailto:|tel:)/i;
const outside = (url: string) => (NUMBER.test(url) ? url : /^www\./i.test(url) ? `https://${url}` : undefined);

function Open({ doc, index, view, z, turn, fields, hits, now, links, marks }: Props) {
  const info = view.pages[index];
  const ref = useRef<HTMLDivElement>(null);
  const tool = useReader((s) => s.tool);
  const full = useReader((s) => !!s.full);
  const objects = useEditor(useShallow((s) => s.docs[doc]?.objects.filter((o) => o.page === index) ?? NONE));
  const erase = useEditor((s) => s.docs[doc]?.erase[index]);
  const picked = useReader((s) => (s.picked?.doc === doc ? s.picked : null));
  const trace = useReader((s) => (s.trace?.doc === doc ? s.trace : null));
  const card = useReader((s) => (s.card?.doc === doc ? s.card : null));
  const [hot, setHot] = useState<Mark | null>(null);
  const [onText, setOnText] = useState(false);
  const [sketch, setSketch] = useState<InkObj | null>(null);
  const [area, setArea] = useState<Box | null>(null);
  /** Нажали и повели: щелчок по ссылке, который придёт следом, уже не считается */
  const pulled = useRef(false);

  useEffect(() => { void loadLines(view, [index]); }, [view, index]);
  useEffect(() => { setHot(null); setSketch(null); setArea(null); }, [tool]);

  const photos = usePhotos(view, index);

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = ref.current!.getBoundingClientRect();
    return toSheet([(e.clientX - r.left) / z, (e.clientY - r.top) / z], info, turn);
  };
  const scroller = () => ref.current?.closest<HTMLElement>('.canvas');
  const open = card && marks.find((m) => m.key === card.key);
  const ruler = useMeasuring({ doc, index, view, z, turn, marks, open: open || undefined, at, scroller });
  const caret = (e: PointerEvent) => caretAt(e, doc, view);
  const parts = (a: Caret, b: Caret) => between((p) => linesNow(view, p), a, b);
  /** Место в тексте этого листа. Пока текст не прочитан, его нет */
  const wordAt = (p: Point, far: number) => spotAt(linesNow(view, index) ?? [], p, far);

  const openAt = (e: Press | PointerEvent, slack = 0) => {
    if ((e.target as Element).closest('a')) return;
    const m = markAt(marks, at(e), slack);
    if (m) useReader.setState({ card: { doc, key: m.key }, picked: null });
  };

  /* ---------- Текст ---------- */

  const selectText = (e: Press) => {
    const from = at(e);
    const old = useReader.getState().picked;
    const n = clicks(e);
    const start = caretAt(e, doc, view);
    if (!start) return;
    if (e.shiftKey && old?.doc === doc) return pick(doc, view, old.from, start);
    const whole = () => {
      const spot = wordAt(from, 5);
      if (spot) pick(doc, view, ...around(linesNow(view, index)!, index, spot, n > 2 ? 'line' : 'word'));
      return !!spot;
    };
    if (n > 1 && whole()) return;
    if (old) useReader.setState({ picked: null });
    // Лист открыли только что: слово выделится, как только придёт его текст
    if (n > 1 && !linesNow(view, index)) return void loadLines(view, [index]).then(() => useReader.getState().picked || whole());
    track(e, {
      move(ev) {
        pulled.current = true;
        const to = caret(ev);
        if (to) pick(doc, view, start, to);
      },
      up(ev, moved) {
        if (!moved) return openAt(ev);
        if (!useReader.getState().picked?.parts.length) {
          useReader.setState({ picked: null });
          scanned();
        }
      },
    }, { scroller: scroller() });
  };

  /** Выделяли, а выделять нечего: на скане текста нет, пока его не распознали */
  const scanned = () => {
    if (told.has(doc) || linesNow(view, index)?.length !== 0) return;
    told.add(doc);
    toast(t('На этом листе нет текста: похоже, это скан.'), { action: { label: t('Распознать'), run: () => { location.hash = '#/t/ocr'; } } });
  };

  /** Пальцем листают. Задержался на месте — выделяем слово, дальше границы двигают за ручки. */
  const touchText = (e: Press) => {
    const from = at(e);
    let held = false;
    const timer = setTimeout(() => {
      const spot = wordAt(from, 8);
      if (!spot) return;
      held = true;
      navigator.vibrate?.(8);
      pick(doc, view, ...around(linesNow(view, index)!, index, spot, 'word'), true);
    }, 420);
    const hold = (ev: TouchEvent) => { if (held && ev.cancelable) ev.preventDefault(); };
    const el = ref.current!;
    el.addEventListener('touchmove', hold, { passive: false });
    const done = () => { clearTimeout(timer); el.removeEventListener('touchmove', hold); };
    track(e, {
      move(ev) {
        if (!held) return clearTimeout(timer);
        const to = caret(ev);
        if (to) pick(doc, view, useReader.getState().picked?.from ?? to, to, true);
      },
      up(ev, moved) {
        done();
        if (held || moved) return;
        if (useReader.getState().picked) useReader.setState({ picked: null });
        openAt(ev, 5);
      },
      cancel: done,
    }, { slack: 8, scroller: scroller() });
  };

  /* ---------- Маркер, перо, заметка, ластик ---------- */

  const markText = (e: Press, style: MarkObj['style']) => {
    const { look } = useReader.getState();
    const color = style === 'highlight' ? look.marker : look.line;
    const from = at(e);
    const n = clicks(e);
    const put = (list: { page: number; boxes: Box[] }[]) => {
      if (list.length) add(doc, list.map((p): MarkObj => ({ id: uid(), page: p.page, kind: 'mark', style, color, boxes: p.boxes, date: Date.now(), ...frameOf(p.boxes) })), false);
    };
    const show = (list: { page: number; boxes: Box[] }[] | null) => useReader.setState({ trace: list && { doc, style, color, parts: list } });
    /** Место в тексте, где нажали. Лист могли открыть только что, тогда его текст приходит уже на ходу */
    const begin = () => wordAt(from, 26);
    const clear = () => { setArea(null); show(null); };
    track(e, {
      move(ev) {
        const spot = begin();
        // На скане строк нет: маркер кладётся прямоугольником
        if (!spot) return setArea(boxOf(from, at(ev)));
        setArea(null);
        const to = caret(ev);
        if (!to) return;
        void loadLines(view, [to.page]);
        show(parts({ page: index, spot }, to));
      },
      up(ev, moved) {
        clear();
        const slack = begin() ? 0 : 3;
        // Щелчок по готовой пометке открывает её, двойной щелчок по тексту выделяет слово
        if (!moved && (n < 2 || markAt(marks, at(ev), slack))) return openAt(ev, slack);
        const area = boxOf(from, at(ev));
        const to = under(ev, doc, view);
        void loadLines(view, to ? [index, to.page] : [index]).then(() => {
          const spot = begin();
          if (!spot) return void (area.w > 3 && area.h > 3 && put([{ page: index, boxes: [area] }]));
          if (!moved) put(parts(...around(linesNow(view, index)!, index, spot, n > 2 ? 'line' : 'word')));
          else if (to) put(parts({ page: index, spot }, caretOf(view, to)));
        });
      },
      cancel: clear,
    }, { scroller: scroller() });
  };

  const lastInk = useRef({ id: '', at: 0 });
  const draw = (e: Press) => {
    const { pen } = useReader.getState().look;
    if (e.pointerType === 'pen') withPen = true;
    else if (e.pointerType === 'touch' && withPen) return pan(e);
    const raw: number[] = [];
    const point = (ev: Press | PointerEvent) => raw.push(...at(ev), ev.pointerType === 'pen' ? Math.max(0.05, ev.pressure) : 0.5);
    const make = (strokes: number[][]): InkObj => ({ id: uid(), page: index, kind: 'ink', note: true, color: pen.color, width: pen.width, date: Date.now(), ...fromStrokes(strokes) });
    point(e);
    setSketch(make([[...raw, raw[0] + 0.01, raw[1], raw[2]]]));
    track(e, {
      move(ev) {
        // Браузер копит точки между кадрами: берём все, линия выходит глаже
        for (const c of ev.getCoalescedEvents?.() ?? [ev]) point(c);
        setSketch(make([[...raw]]));
      },
      up() {
        setSketch(null);
        if (raw.length < 6) raw.push(raw[0] + 0.3, raw[1] + 0.3, raw[2]);
        const old = docOf(doc)?.objects.find((o): o is InkObj => o.id === lastInk.current.id && o.kind === 'ink');
        // Штрихи одного слова — один рисунок, пока рука не остановилась
        if (old && performance.now() - lastInk.current.at < 1400 && old.color === pen.color && old.width === pen.width) {
          const strokes = [...old.strokes.map((s) => s.map((v, i) => (i % 3 === 0 ? old.x + v * old.w : i % 3 === 1 ? old.y + v * old.h : v))), raw];
          change(doc, (d) => ({ objects: d.objects.map((o) => (o.id === old.id ? { ...old, ...fromStrokes(strokes) } : o)) }));
        } else {
          const o = make([raw]);
          add(doc, [o], false);
          lastInk.current.id = o.id;
        }
        lastInk.current.at = performance.now();
      },
      cancel: () => setSketch(null),
    }, { slack: 0 });
  };

  const pan = (e: Press) => {
    const el = scroller();
    if (!el) return;
    const from = [el.scrollLeft, el.scrollTop];
    track(e, { move: (ev) => el.scrollTo(from[0] - ev.clientX + e.clientX, from[1] - ev.clientY + e.clientY) }, { slack: 0 });
  };

  const putNote = (e: Press) => {
    track(e, {
      up(ev, moved) {
        if (moved) return;
        const m = markAt(marks, at(ev), 3);
        if (m) return openAt(ev, 3);
        const [x, y] = at(ev);
        const o: NoteObj = { id: uid(), page: index, kind: 'note', text: '', color: useReader.getState().look.note, date: Date.now(), x: Math.min(info.width - 20, Math.max(0, x - 2)), y: Math.max(0, y - 18), w: 20, h: 20 };
        add(doc, [o], false);
        setReadTool('text');
        useReader.setState({ card: { doc, key: o.id, write: true, fresh: true } });
      },
    }, { slack: 8 });
  };

  const wipe = (e: Press) => {
    const before = snapOf(docOf(doc)!);
    const slack = e.pointerType === 'touch' ? 6 : 2;
    const rub = (ev: Press | PointerEvent) => {
      const d = docOf(doc);
      const u = under(ev, doc, view);
      const m = d && u && markAt(marksOf(d, extrasNow(d.source).notes).filter((x) => x.page === u.page), u.at, slack);
      if (m) patch(doc, without(d, [m]));
    };
    rub(e);
    track(e, {
      move: (ev) => (ev.getCoalescedEvents?.() ?? [ev]).forEach(rub),
      up: () => finish(doc, before),
      cancel: () => patch(doc, before),
    }, { slack: 0 });
  };

  /* ---------- Нажатие на лист ---------- */

  const down = (e: Press) => {
    pulled.current = false;
    if (e.button !== 0 || full) return;
    if ((e.target as Element).closest('textarea, input, select, button')) return;
    closeCard();
    if (tool === 'text') return e.pointerType === 'touch' ? touchText(e) : selectText(e);
    if (tool === 'hand') return track(e, { move: () => { pulled.current = true; }, up: (ev, moved) => { if (!moved) openAt(ev, e.pointerType === 'touch' ? 5 : 0); } });
    if (tool === 'note') return putNote(e);
    if (tool === 'pen') return draw(e);
    if (tool === 'wipe') return wipe(e);
    if (tool === 'measure') return ruler.down(e);
    markText(e, tool);
  };

  const hover = (e: Press) => {
    if (e.pointerType !== 'mouse' || e.buttons || full) return;
    if (tool === 'measure') return ruler.hover(e);
    const q = at(e);
    const m = tool === 'pen' ? undefined : markAt(marks, q, tool === 'wipe' ? 2 : 0);
    if (m?.key !== hot?.key) setHot(m ?? null);
    const lines = tool === 'text' && !m ? linesNow(view, index) : undefined;
    const over = !!lines?.length && !!spotAt(lines, q, 4);
    if (over !== onText) setOnText(over);
  };

  const follow = (e: React.MouseEvent, l: PageLink) => {
    if (pulled.current) return e.preventDefault();
    if (l.target === undefined) return;
    e.preventDefault();
    const place = places.get(doc);
    useReader.setState({ back: place ? { doc, place } : null, card: null });
    showPage(doc, l.target, l.y, { top: true });
  };

  const part = picked?.parts.find((p) => p.page === index);
  const drawn = trace?.parts.find((p) => p.page === index);
  const live = tool === 'text' || tool === 'hand';
  const below = objects.filter((o) => o.under);
  const size = { width: turned(info, turn).w * z, height: turned(info, turn).h * z };
  const ends = picked?.touch && picked.parts.length ? [picked.parts[0], picked.parts.at(-1)!] : null;

  return (
    <>
      <div
        ref={ref} className={['page sheet', `r-${tool}`, onText && 'on-text', (hot || ruler.onLabel) && 'on-mark'].filter(Boolean).join(' ')} style={spun(turn, info.width * z, info.height * z)}
        onPointerDown={down} onPointerMove={hover} onPointerLeave={() => { setHot(null); setOnText(false); ruler.leave(); }}
      >
        {below.map((o) => <ObjectView key={o.id} o={o} z={z} doc={doc} quiet />)}
        <PageCanvas view={view} page={index} width={info.width * z} erase={erase} transparent={below.length > 0} rank={2} />
        {photos.map((b, i) => <i key={i} className="keep" style={css(b, z)} />)}
        <Hits hits={hits} now={now} z={z} />
        {part?.boxes.map((b, i) => <i key={i} className="picked" style={css(b, z)} />)}
        <FormLayer doc={doc} page={index} z={z} fields={fields} live={live && !full} />
        {objects.map((o) => (o.under || o.kind === 'link' ? null : <ObjectView key={o.id} o={o} z={z} doc={doc} quiet />))}
        {(live || full) && links.map((l, i) => {
          const url = l.target === undefined ? outside(l.url ?? '') : undefined;
          if (l.target === undefined && !url) return null;
          return <a key={i} className="lk" draggable={false} style={css(l.box, z)} href={url ?? `#/view/${doc}/${l.target! + 1}`} target={url && '_blank'} rel="noopener noreferrer" data-tip={url ?? t`Лист ${l.target! + 1}`} aria-label={url ?? t`Лист ${l.target! + 1}`} onClick={(e) => follow(e, l)} />;
        })}
        {drawn && <ObjectView o={{ id: 'trace', page: index, kind: 'mark', style: trace!.style, color: trace!.color, boxes: drawn.boxes, ...frameOf(drawn.boxes) }} z={z} doc={doc} quiet />}
        {sketch && <ObjectView o={sketch} z={z} doc={doc} quiet />}
        {area && <i className="area" style={css(area, z)} />}
        {hot && !open && hot.text && <i className="hot" data-tip={hot.text.length > 300 ? `${hot.text.slice(0, 300)}…` : hot.text} style={css(hot.box, z)} />}
        {open && !open.ruler && open.boxes.map((b, i) => <i key={i} className="frame thin" style={css(b, z, 2)} />)}
        {ruler.node}
        {ends?.map((p, i) => p.page === index && <Knob key={i} end={!!i} box={i ? p.boxes.at(-1)! : p.boxes[0]} z={z} onMove={(e) => {
          const to = caretAt(e, doc, view);
          const now = useReader.getState().picked;
          if (!to || !now) return;
          i ? pick(doc, view, now.from, to, true) : pick(doc, view, to, now.to, true);
        }} />)}
      </div>
      {picked && picked.parts.at(-1)?.page === index && !trace && <PickBar doc={doc} view={view} box={shownBox(picked.parts.at(-1)!.boxes.at(-1)!, info, turn)} z={z} size={size} />}
      {open && <Card doc={doc} mark={open} write={card.write} box={shownBox(open.box, info, turn)} z={z} size={size} onDrop={() => dropMarks(doc, [open])} />}
    </>
  );
}

/** Ручка на краю выделенного: пальцем за неё двигают границу */
function Knob({ box, z, end, onMove }: { box: Box; z: number; end: boolean; onMove: (e: { clientX: number; clientY: number }) => void }) {
  return (
    <i
      className={end ? 'knob end' : 'knob'} style={{ left: (end ? box.x + box.w : box.x) * z, top: box.y * z, height: box.h * z }}
      onPointerDown={(e) => {
        e.stopPropagation();
        // Палец лежит рядом со строкой, а не на ней: ведём край выделенного, а не место под пальцем
        const r = e.currentTarget.getBoundingClientRect();
        const [dx, dy] = [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
        track(e, { move: (ev) => onMove({ clientX: ev.clientX - dx, clientY: ev.clientY - dy }) }, { slack: 1, scroller: e.currentTarget.closest<HTMLElement>('.canvas') });
      }}
    />
  );
}

const NO_PHOTOS: Box[] = [];
/** Где на листе фотографии: на тёмной бумаге они не должны стать негативом. Снимок во весь лист — это скан, его затемняем вместе с листом. */
function usePhotos(view: View, page: number): Box[] {
  const dark = useReader((s) => s.look.paper === 'dark');
  const [list, setList] = useState(NO_PHOTOS);
  useEffect(() => {
    if (!dark) return;
    let live = true;
    const { width, height } = view.pages[page];
    void view.images(page).then((all) => live && setList(all.map((i) => i.box).filter((b) => b.w * b.h < width * height * 0.6)), () => {});
    return () => { live = false; };
  }, [view, page, dark]);
  return dark ? list : NO_PHOTOS;
}
