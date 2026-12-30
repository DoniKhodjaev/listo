import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as Press } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { Block, Line } from '@/core/layout';
import type { ImageObj, InkObj, MarkObj, Obj, RedactObj, ShapeKind, ShapeObj } from '@/core/ops/bake';
import type { FieldInfo } from '@/core/ops/forms';
import type { Box, ImageRef } from '@/core/pdfium';
import type { View } from '@/worker/views';
import { holdKeys } from '@/ui/keyboard';
import { IconButton } from '@/ui/kit';
import { PageCanvas } from '@/ui/PageCanvas';
import { uid } from '@/app/db';
import { fileById } from '@/app/desk';
import { toast, toastError } from '@/app/toast';
import { locale, t } from '@/i18n';
import { cropTo, cutOut, newField, newText, putDown, takeItem, type CutText } from './actions';
import { FormLayer } from './FormLayer';
import { absolute, angleTo, around, boxOf, fromPoints, fromStrokes, inside, outer, shift, sizeFrom, snap, spin, stretch, thin, type Handle, type Point } from './geometry';
import { clicks, missed, track } from './gesture';
import { useInked } from './ink';
import { fit } from './measure';
import { ObjectView, PdfPic, Pic, roomFor, setRoom } from './ObjectView';
import { css, Hits, type Hit } from './opened';
import { tellScan } from './shell';
import { add, change, clone, docOf, draft, endTyping, finish, patch, select, setTool, snapOf, useEditor } from './state';
import { itemsOf, pickRange, ruleUnder, spotAt, wordAround, type Item, type TextPick } from './words';
import { onPaper, shownOf, type Shown } from './written';

const isLine = (s: ShapeKind) => s === 'line' || s === 'arrow' || s === 'double-arrow' || s === 'poly';
const today = () => new Date().toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });

interface Props {
  doc: string;
  index: number;
  view: View;
  z: number;
  near: boolean;
  fields: FieldInfo[];
  hits: Hit[];
  now: number;
  onMenu: (e: React.MouseEvent, id: string | null, page: number, at: Point) => void;
  onText: (t: CutText) => void;
}

export const Page = memo(function Page(p: Props) {
  const { view, index, z, near } = p;
  const info = view.pages[index];
  return (
    <div className="page-slot" data-page={index} data-doc={p.doc} style={{ width: info.width * z, height: info.height * z }}>
      {near ? <Sheet {...p} /> : <div className="page sheet" />}
      <span className={p.view.pages.length > 99 ? 'page-no num over' : 'page-no num'}>{index + 1}</span>
    </div>
  );
});

const NONE: Line[] = [];
/** Текст и картинки страницы. Грузим, только когда они понадобились инструменту. Пока текст не пришёл, вместо строк null. */
function useContents(view: View, page: number, text: boolean, all: boolean) {
  const [lines, setLines] = useState<Line[] | null>(null);
  const [rest, setRest] = useState<{ blocks: Block[]; images: ImageRef[] } | null>(null);
  useEffect(() => {
    if (!text && !all) return;
    let live = true;
    view.lines(page).then((l) => live && setLines(l), () => {});
    if (all) void Promise.all([view.blocks(page), view.images(page)]).then(([blocks, images]) => live && setRest({ blocks, images }), () => {});
    return () => { live = false; };
  }, [view, page, text, all]);
  return { lines, rest };
}

function Sheet({ doc, index, view, z, fields, hits, now, onMenu, onText }: Props) {
  const info = view.pages[index];
  const ref = useRef<HTMLDivElement>(null);
  const every = useEditor((s) => s.docs[doc]?.objects);
  const taken = useEditor((s) => s.docs[doc]?.erase[index]);
  const { erase, written } = useInked(doc, index, true);
  const selected = useEditor((s) => s.docs[doc]?.selected) ?? [];
  const { tool, placing, editing, crop, style } = useEditor(useShallow((s) => ({ tool: s.tool, placing: s.placing, editing: s.editing, crop: s.crop, style: s.style })));
  const objects = useMemo(() => every?.filter((o) => o.page === index) ?? [], [every, index]);
  const { lines: ready, rest } = useContents(view, index, tool === 'select' || tool === 'mark' || tool === 'link', tool === 'edit');
  const lines = ready ?? NONE;
  const items = useMemo(() => (tool === 'edit' && rest ? itemsOf(rest.blocks, lines, rest.images, taken, style.edit, erase?.scan?.filter((p) => p.to)) : []), [tool, rest, lines, taken, erase, style.edit]);
  // Нажимать ещё не начали, а уже видно, что править на листе нечего
  const here = useEditor((s) => (s.at[doc] ?? 0) === index);
  const bare = tool === 'edit' && here && ready?.length === 0 && !!rest?.images.some(({ box }) => box.w * box.h > (info.width * info.height) / 2);
  useEffect(() => { if (bare) tellScan(doc); }, [bare, doc]);
  // Буквы слова со скана стоят либо на снимке, либо поверх него. Меняем одно на другое, только когда новая картинка листа уже на экране
  const [shown, setShown] = useState<Shown>(() => new Map());

  const [guides, setGuides] = useState<{ gx?: number; gy?: number } | null>(null);
  const [ghost, setGhost] = useState<Point | null>(null);
  const [sketch, setSketch] = useState<Obj | null>(null);
  const [area, setArea] = useState<{ box: Box; path?: Point[] } | null>(null);
  const picked = useEditor((s) => (s.picked?.doc === doc && s.picked.page === index ? s.picked : null));
  const setPicked = (p: TextPick | null) => useEditor.setState({ picked: p && { doc, ...p } });
  const [poly, setPoly] = useState<Point[] | null>(null);
  const [busy, setBusy] = useState(false);

  setRoom(doc, index, info.width);
  useEffect(() => { setPoly(null); setSketch(null); setGhost(null); }, [tool, doc, placing]);

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = ref.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / z, (e.clientY - r.top) / z];
  };
  const hold = (q: Point): Point => [Math.min(info.width, Math.max(0, q[0])), Math.min(info.height, Math.max(0, q[1]))];
  const scroller = () => ref.current?.closest<HTMLElement>('.canvas');
  const run = (work: Promise<unknown>) => {
    setBusy(true);
    work.catch(toastError).finally(() => setBusy(false));
  };

  /* ---------- Двигать ---------- */

  /** tap — если просто нажали и никуда не потянули */
  const move = (e: Press | PointerEvent, start: string[], tap?: () => void) => {
    const d = docOf(doc)!;
    const before = snapOf(d);
    let ids = start;
    let base = d.objects;
    const from = at(e);
    const begin = () => {
      if (!e.altKey) return;
      // С Alt оригинал остаётся, а двигаем копию
      const copies = base.filter((o) => ids.includes(o.id)).map((o) => clone(o));
      base = [...base, ...copies];
      ids = copies.map((o) => o.id);
      select(doc, ids);
    };
    let mine: Obj[] = [];
    let box: Box = { x: 0, y: 0, w: 0, h: 0 };
    let [xs, ys]: number[][] = [[], []];
    let ready = false;
    track(e, {
      move(ev) {
        if (!ready) {
          ready = true;
          begin();
          mine = base.filter((o) => ids.includes(o.id) && !o.locked);
          if (!mine.length) return;
          box = around(mine);
          const others = base.filter((o) => o.page === index && !ids.includes(o.id) && !o.hidden).map(outer);
          xs = [0, info.width / 2, info.width, ...others.flatMap((b) => [b.x, b.x + b.w / 2, b.x + b.w])];
          ys = [0, info.height / 2, info.height, ...others.flatMap((b) => [b.y, b.y + b.h / 2, b.y + b.h])];
          ref.current?.parentElement?.classList.add('lifted');
        }
        if (!mine.length) return;
        const to = at(ev);
        let [dx, dy] = [to[0] - from[0], to[1] - from[1]];
        if (ev.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
        const s = ev.ctrlKey || ev.metaKey ? { dx: 0, dy: 0 } : snap({ ...box, x: box.x + dx, y: box.y + dy }, xs, ys, 5 / z);
        setGuides('gx' in s || 'gy' in s ? s : null);
        const keys = new Set(mine.map((o) => o.id));
        draft(doc, base.map((o) => (keys.has(o.id) ? shift(o, dx + s.dx, dy + s.dy) : o)));
        mark(under(ev));
      },
      up(ev, moved) {
        setGuides(null);
        mark(null);
        ref.current?.parentElement?.classList.remove('lifted');
        if (!moved) return tap?.();
        if (!mine.length) return;
        const to = under(ev);
        if (to && (to.doc !== doc || to.page !== index)) {
          const [px, py] = [(ev.clientX - to.rect.left) / to.z, (ev.clientY - to.rect.top) / to.z];
          const landed = mine.map((o) => ({ ...shift(o, px - from[0], py - from[1]), page: to.page }));
          if (to.doc === doc) draft(doc, base.map((o) => landed.find((l) => l.id === o.id) ?? o));
          else {
            // В соседний документ кладём копию, а здесь всё остаётся как было
            patch(doc, before);
            add(to.doc, landed.map((o) => clone(o, { page: to.page })));
            toast(t`Скопировано в «${fileById(to.doc)?.name ?? t('другой документ')}»`, { kind: 'good' });
            return;
          }
        }
        finish(doc, before);
      },
      cancel() {
        setGuides(null);
        mark(null);
        ref.current?.parentElement?.classList.remove('lifted');
        patch(doc, before);
      },
    }, { scroller: scroller() });
  };

  /* ---------- Тянуть, вращать, гнуть ---------- */

  const resize = (e: Press, o: Obj, handle: Handle) => {
    e.stopPropagation();
    const before = snapOf(docOf(doc)!);
    const from = at(e);
    const corner = handle.length === 2;
    const cropping = crop === o.id && o.kind === 'image';
    // Маленькую надпись на телефоне закрывают ручки её же рамки, и второе касание попадает в них
    const again = clicks(e) > 1 && o.kind === 'text' && !o.locked;
    const others = objects.filter((x) => x.id !== o.id && !x.hidden).map(outer);
    const xs = [0, info.width, ...others.flatMap((b) => [b.x, b.x + b.w])];
    const ys = [0, info.height, ...others.flatMap((b) => [b.y, b.y + b.h])];
    const put = (n: Obj) => draft(doc, before.objects.map((x) => (x.id === o.id ? n : x)));
    track(e, {
      move(ev) {
        const to = at(ev);
        let [dx, dy] = [to[0] - from[0], to[1] - from[1]];
        if (cropping) {
          const [lx, ly] = spin(dx, dy, -(o.angle ?? 0));
          return put(cropTo(o as ImageObj, stretch({ ...o, angle: 0 }, handle, lx, ly)));
        }
        if (o.kind === 'text') {
          if (corner) {
            const b = stretch(o, handle, dx, dy, { keep: true, min: 6 });
            const k = b.w / o.w;
            const size = Math.min(400, Math.max(3, Math.round(o.size * k * 10) / 10));
            const r = fit({ ...o, size, w: o.w * (size / o.size), indent: o.indent && (o.indent * size) / o.size }, 5000);
            return put({ ...r, ...sizeFrom(o, r.w, r.h, handle.includes('w') ? 1 : 0, handle.includes('n') ? 1 : 0) });
          }
          const b = stretch(o, handle, dx, dy, { min: o.size });
          const r = fit({ ...o, w: b.w, auto: false });
          return put({ ...r, ...sizeFrom(o, r.w, r.h, handle === 'w' ? 1 : 0, 0) });
        }
        const picture = o.kind === 'image' || o.kind === 'pdf';
        const keep = corner && picture !== ev.shiftKey;
        if (!o.angle && !keep && !ev.ctrlKey && !ev.metaKey) {
          const ex = handle.includes('e') ? o.x + o.w + dx : handle.includes('w') ? o.x + dx : NaN;
          const ey = handle.includes('s') ? o.y + o.h + dy : handle.includes('n') ? o.y + dy : NaN;
          const s = snap({ x: ex, y: ey, w: 0, h: 0 }, xs, ys, 5 / z);
          [dx, dy] = [dx + s.dx, dy + s.dy];
          setGuides(s);
        }
        put({ ...o, ...stretch(o, handle, dx, dy, { keep, center: ev.altKey }) } as Obj);
      },
      up(_, moved) {
        setGuides(null);
        if (moved) finish(doc, before);
        else if (again) useEditor.setState({ editing: o.id });
      },
      cancel() { setGuides(null); patch(doc, before); },
    }, { slack: 1 });
  };

  const turn = (e: Press, o: Obj) => {
    e.stopPropagation();
    const before = snapOf(docOf(doc)!);
    track(e, {
      move: (ev) => draft(doc, before.objects.map((x) => (x.id === o.id ? { ...x, angle: angleTo(o, at(ev), ev.shiftKey ? 15 : 0) } : x))),
      up: () => finish(doc, before),
      cancel: () => patch(doc, before),
    }, { slack: 1 });
  };

  const bend = (e: Press, o: ShapeObj, i: number) => {
    e.stopPropagation();
    const before = snapOf(docOf(doc)!);
    const pts = absolute(o);
    track(e, {
      move(ev) {
        const next = [...pts];
        next[i] = ev.shiftKey ? straight(pts[i ? i - 1 : 1], at(ev)) : at(ev);
        draft(doc, before.objects.map((x) => (x.id === o.id ? ({ ...o, ...fromPoints(next) }) : x)));
      },
      up: () => finish(doc, before),
      cancel: () => patch(doc, before),
    }, { slack: 1 });
  };

  /* ---------- Рисовать ---------- */

  const rect = (e: Press, done: (box: Box, moved: boolean, path?: Point[]) => void, lasso = false) => {
    const from = hold(at(e));
    const path: Point[] = [from];
    track(e, {
      move(ev) {
        const to = hold(at(ev));
        path.push(to);
        setArea(lasso ? { box: fromPoints(path), path: [...path] } : { box: boxOf(from, to) });
      },
      up(ev, moved) {
        setArea(null);
        const box = lasso ? fromPoints(path) : boxOf(from, hold(at(ev)));
        done({ x: box.x, y: box.y, w: box.w, h: box.h }, moved, lasso ? thin(path, 0.8) : undefined);
      },
      cancel: () => setArea(null),
    }, { scroller: scroller() });
  };

  const drawShape = (e: Press) => {
    const { shape: s } = style;
    const from = at(e);
    const base = { id: uid(), page: index, kind: 'shape' as const, ...s, fill: isLine(s.shape) ? undefined : s.fill || undefined };
    const make = (ev: PointerEvent): ShapeObj => {
      let to = at(ev);
      if (isLine(s.shape)) return { ...base, ...fromPoints([from, ev.shiftKey ? straight(from, to) : to]) };
      if (ev.shiftKey) {
        const side = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
        to = [from[0] + side * Math.sign(to[0] - from[0] || 1), from[1] + side * Math.sign(to[1] - from[1] || 1)];
      }
      return { ...base, ...boxOf(from, to) };
    };
    track(e, {
      move: (ev) => setSketch(make(ev)),
      up(ev, moved) {
        setSketch(null);
        add(doc, [moved ? make(ev) : isLine(s.shape) ? { ...base, ...fromPoints([from, [from[0] + 110, from[1]]]) } : { ...base, x: from[0] - 50, y: from[1] - 30, w: 100, h: 60 }]);
        setTool('select');
      },
      cancel: () => setSketch(null),
    });
  };

  const lastInk = useRef<{ id: string; at: number }>({ id: '', at: 0 });
  const drawInk = (e: Press) => {
    const { pen, marker } = style;
    const look = pen.marker ? marker : pen;
    const raw: number[] = [];
    const force = (ev: { pressure: number; pointerType: string }) => (ev.pointerType === 'pen' ? Math.max(0.05, ev.pressure) : 0.5);
    raw.push(...at(e), force(e));
    const make = (strokes: number[][]): InkObj => ({ id: uid(), page: index, kind: 'ink', color: look.color, width: look.width, marker: pen.marker || undefined, blend: pen.marker ? 'multiply' : undefined, ...fromStrokes(strokes) });
    setSketch(make([[...raw, raw[0] + 0.01, raw[1], raw[2]]]));
    track(e, {
      move(ev) {
        // Браузер копит точки между кадрами: берём все, линия выходит глаже
        for (const c of ev.getCoalescedEvents?.() ?? [ev]) raw.push(...at(c), force(c));
        if (ev.shiftKey) raw.splice(3, raw.length - 3, ...straight([raw[0], raw[1]], at(ev)), force(ev));
        setSketch(make([[...raw]]));
      },
      up() {
        setSketch(null);
        if (raw.length < 6) raw.push(raw[0] + 0.3, raw[1] + 0.3, raw[2]);
        const d = docOf(doc)!;
        const old = d.objects.find((o): o is InkObj => o.id === lastInk.current.id && o.kind === 'ink');
        // Штрихи одного слова складываем в один рисунок, пока рука не остановилась
        if (old && !old.angle && performance.now() - lastInk.current.at < 1400 && old.color === look.color && old.width === look.width && !!old.marker === pen.marker) {
          const strokes = [...old.strokes.map((s) => s.map((v, i) => (i % 3 === 0 ? old.x + v * old.w : i % 3 === 1 ? old.y + v * old.h : v))), raw];
          change(doc, (x) => ({ objects: x.objects.map((o) => (o.id === old.id ? { ...old, ...fromStrokes(strokes) } : o)) }));
          lastInk.current.at = performance.now();
        } else {
          const o = make([raw]);
          add(doc, [o], false);
          lastInk.current = { id: o.id, at: performance.now() };
        }
      },
      cancel: () => setSketch(null),
    }, { slack: 0 });
  };

  const drawPoly = (e: Press, n: number) => {
    const q = at(e);
    const pts = poly ?? [];
    const close = pts.length > 2 && Math.hypot(q[0] - pts[0][0], q[1] - pts[0][1]) < 9 / z;
    if (close || (n > 1 && pts.length > 1)) {
      setPoly(null);
      setSketch(null);
      add(doc, [{ id: uid(), page: index, kind: 'shape', ...style.shape, fill: style.shape.fill || undefined, ...fromPoints(pts) }]);
      return setTool('select');
    }
    setPoly([...pts, e.shiftKey && pts.length ? straight(pts.at(-1)!, q) : q]);
  };

  const markText = (e: Press) => {
    const from = at(e);
    const start = spotAt(lines, from, 26);
    const look = { id: uid(), page: index, kind: 'mark' as const, ...style.mark };
    const put = (boxes: Box[]) => add(doc, [{ ...look, boxes, ...around(boxes) } as MarkObj], false);
    // На скане строк нет: выделяем прямоугольником
    if (!start) return rect(e, (box, moved) => moved && box.w > 3 && box.h > 3 && put([box]));
    const range = (ev: PointerEvent) => pickRange(lines, index, start, spotAt(lines, at(ev)) ?? start);
    track(e, {
      move(ev) {
        const r = range(ev);
        setSketch(r.boxes.length ? ({ ...look, boxes: r.boxes, ...around(r.boxes) } as MarkObj) : null);
      },
      up(ev, moved) {
        setSketch(null);
        const r = moved ? range(ev) : wordAround(lines, index, start);
        if (r.boxes.length) put(r.boxes);
      },
      cancel: () => setSketch(null),
    }, { scroller: scroller() });
  };

  const pickText = (e: Press, n: number) => {
    const start = spotAt(lines, at(e), 4);
    setPicked(null);
    if (!start) {
      // По пустому месту: рамка выбирает объекты
      if (e.pointerType === 'touch') return;
      return rect(e, (box, moved) => {
        if (!moved) return;
        select(doc, objects.filter((o) => !o.locked && !o.hidden && inside(box, [outer(o).x, outer(o).y]) && inside(box, [outer(o).x + outer(o).w, outer(o).y + outer(o).h])).map((o) => o.id));
      });
    }
    if (n > 1) return setPicked(n > 2 ? pickRange(lines, index, { line: start.line, word: 0, at: 0 }, { line: start.line, word: lines[start.line].words.length - 1, at: Infinity }) : wordAround(lines, index, start));
    if (e.pointerType === 'touch') return;
    track(e, { move: (ev) => setPicked(pickRange(lines, index, start, spotAt(lines, at(ev)) ?? start)) }, { scroller: scroller() });
  };

  const write = async (e: Press) => {
    const q = at(e);
    const kind = style.insert;
    if (kind === 'check' || kind === 'cross') {
      const s = Math.max(9, style.text.size * 0.95);
      add(doc, [{ id: uid(), page: index, kind: 'shape', shape: kind, stroke: style.text.color, width: Math.max(1.4, s * 0.15), x: q[0] - s / 2, y: q[1] - s / 2, w: s, h: s }]);
      return;
    }
    const text = kind === 'date' ? today() : undefined;
    rect(e, (box, moved) => run(typeAhead(doc, text || e.pointerType === 'mouse' ? undefined : scroller(), async () => {
      if (moved && box.w > 12 && !text) return newText(doc, index, [box.x, box.y], { width: box.w });
      const rule = await ruleUnder(view, index, q).catch(() => null);
      if (!rule) return newText(doc, index, q, { text });
      // Кегль берём у соседней строки бланка, чтобы запись не выбивалась
      const near = (await view.lines(index)).filter((l) => Math.abs(l.by - rule.y) < 16).sort((a, b) => Math.abs(a.by - rule.y) - Math.abs(b.by - rule.y))[0];
      return newText(doc, index, [Math.max(q[0], rule.x0 + 1), 0], { text, base: rule.y - 1.6, size: near && near.size > 5 && near.size < 30 ? near.size : undefined });
    })));
  };

  const put = (e: Press) => {
    const p = placing!;
    const from = at(e);
    setGhost(from);
    const sized = (ev: PointerEvent): Box => {
      const w = Math.max(6, Math.abs(at(ev)[0] - from[0]));
      const h = (w * p.h) / p.w;
      return { x: Math.min(from[0], at(ev)[0]), y: at(ev)[1] < from[1] ? from[1] - h : from[1], w, h };
    };
    track(e, {
      move: (ev) => setArea({ box: sized(ev) }),
      up(ev, moved) {
        setArea(null);
        putDown(doc, index, info, from, moved ? sized(ev) : undefined);
        // Shift оставляет вырезку у курсора: удобно ставить несколько подряд
        if (!ev.shiftKey) setTool('select');
      },
      cancel: () => setArea(null),
    }, { slack: 8 });
  };

  /* ---------- Нажатие на страницу ---------- */

  /** Надпись открывается для набора, картинка для обрезки */
  const unfold = (o: Obj) => {
    if (o.kind === 'text') useEditor.setState({ editing: o.id });
    else if (o.kind === 'image') useEditor.setState({ crop: o.id });
  };

  const down = (e: Press) => {
    if (e.button !== 0 || busy) return;
    const target = e.target as Element;
    if (target.closest('textarea, input, select, button, .bar-pop')) return;
    // Набираемый текст закрывается щелчком мимо
    endTyping();
    const n = clicks(e);
    if (placing) return put(e);
    const id = target.closest<HTMLElement>('[data-id]')?.dataset.id;
    const own = id && (tool === 'select' || tool === 'edit' || (selected.includes(id) && tool !== 'pen' && tool !== 'mark' && tool !== 'cut')) ? id : undefined;
    if (own) {
      const o = objects.find((x) => x.id === own)!;
      if (crop && crop !== own) useEditor.setState({ crop: null });
      const many = e.shiftKey || e.ctrlKey || e.metaKey;
      const ids = many ? (selected.includes(own) ? selected.filter((x) => x !== own) : [...selected, own]) : selected.includes(own) ? selected : [own];
      if (ids !== selected) select(doc, ids);
      setPicked(null);
      if (!ids.includes(own)) return;
      // Второе нажатие подряд открывает надпись для набора, а картинку для обрезки. С инструментом «Править» надписи хватает и одного.
      const again = n > 1 && !many && !o.locked;
      return move(e, ids, () => {
        if (again || (o.kind === 'text' && tool === 'edit' && !many && !o.locked)) unfold(o);
      });
    }
    if (selected.length) select(doc, []);
    if (crop) useEditor.setState({ crop: null });
    switch (tool) {
      case 'select': return pickText(e, n);
      case 'text': return void write(e);
      case 'shape': return style.shape.shape === 'poly' ? drawPoly(e, n) : drawShape(e);
      case 'pen': return drawInk(e);
      case 'mark': return markText(e);
      case 'cut': return rect(e, (box, moved, path) => {
        if (moved && box.w > 3 && box.h > 3) run(cutOut(doc, index, box, path, view).then((t) => t && onText(t)));
      }, style.cut.lasso);
      case 'hide': return rect(e, (box, moved) => moved && box.w > 2 && box.h > 2 && add(doc, [{ id: uid(), page: index, kind: 'redact', black: style.hide === 'black', ...box } as RedactObj], false));
      case 'link': return rect(e, (box, moved) => {
        const put = (b: Box) => { add(doc, [{ id: uid(), page: index, kind: 'link', url: '', ...b }]); setTool('select'); };
        if (moved) return void (box.w > 4 && box.h > 4 && put(box));
        const from = at(e);
        const over = (all: Line[]) => {
          const l = all[spotAt(all, from, 6)?.line ?? -1];
          if (l) put({ x: l.x - 1, y: l.y - 1, w: l.w + 2, h: l.h + 2 });
        };
        // Нажали раньше, чем лист дочитали: ссылка встанет, когда придёт его текст
        if (ready) over(ready);
        else run(view.lines(index).then(over));
      });
      // Значок встаёт, когда нажатие отпустили: первый из двух пальцев щипка ничего не ставит, а телефон открывает клавиатуру
      case 'note': return track(e, {
        up(ev, moved) {
          if (moved) return;
          const q = at(ev);
          add(doc, [{ id: uid(), page: index, kind: 'note', text: '', color: style.note, x: q[0] - 2, y: q[1] - 18, w: 20, h: 20 }]);
          setTool('select');
        },
      }, { slack: 8 });
      case 'field': return rect(e, (box, moved) => add(doc, [newField(docOf(doc)!, index, at(e), moved ? box : undefined)]));
    }
  };

  /** Щелчок по надписи или картинке самой страницы. Потянули — сразу двигаем. */
  const grab = (e: Press, item: Item) => {
    if (e.button !== 0 || busy) return;
    e.stopPropagation();
    endTyping();
    if (selected.length) select(doc, []);
    let taking = false;
    const { pointerId, pointerType, clientX, clientY } = e;
    const start = { pointerId, clientX, clientY, altKey: false } as PointerEvent;
    track(e, {
      move(ev) {
        if (taking) return;
        taking = true;
        run(takeItem(doc, index, item).then((id) => { if (id && ev.buttons) move(start, [id]); }));
      },
      up(_, moved) {
        if (moved) return;
        const release = item.lines && pointerType !== 'mouse' ? holdKeys(scroller()!) : undefined;
        run(takeItem(doc, index, item).then((id) => { if (id && item.lines) useEditor.setState({ editing: id }); }).finally(release));
      },
    });
  };

  /** Скан рассматриваем, как только мышь зашла на лист: к щелчку вид его слов уже известен */
  const peek = () => {
    if (items.some((m) => m.lines?.some((l) => l.words.some((w) => w.hidden)))) void view.see(index, [], 0).catch(() => {});
  };

  const one = selected.length === 1 ? objects.find((o) => o.id === selected[0]) : undefined;
  const chosen = objects.filter((o) => selected.includes(o.id));
  const below = objects.filter((o) => o.under);
  const cls = ['page', 'sheet', placing ? 'placing' : `t-${tool}`, busy && 'busy', tool === 'text' && style.insert !== 'text' && 'stampy'].filter(Boolean).join(' ');

  return (
    <div
      ref={ref} className={cls} onPointerDown={down}
      onDoubleClick={(e) => {
        const o = chosen[0];
        if (missed() && chosen.length === 1 && !o.locked && !busy && !placing && !(e.target as Element).closest('textarea, input, select, button')) unfold(o);
      }}
      onPointerMove={(e) => { if (placing && e.pointerType === 'mouse' && !e.buttons) setGhost(at(e)); else if (poly) setSketch({ id: 'poly', page: index, kind: 'shape', ...style.shape, shape: 'poly', fill: undefined, ...fromPoints([...poly, e.shiftKey ? straight(poly.at(-1)!, at(e)) : at(e)]) }); }}
      onPointerEnter={peek}
      onPointerLeave={() => setGhost(null)}
      onContextMenu={(e) => {
        if ((e.target as Element).closest('textarea, input')) return;
        e.preventDefault();
        const id = (e.target as Element).closest<HTMLElement>('[data-id]')?.dataset.id ?? null;
        if (id && !selected.includes(id)) select(doc, [id]);
        onMenu(e, id, index, at(e));
      }}
    >
      {below.map((o) => <ObjectView key={o.id} o={o} z={z} doc={doc} />)}
      <PageCanvas view={view} page={index} width={info.width * z} erase={erase} transparent={below.length > 0} rank={2} onReady={() => setShown(shownOf(objects, written))} />
      <Hits hits={hits} now={now} z={z} />
      {picked?.boxes.map((b, i) => <i key={i} className="picked" style={css(b, z)} />)}
      <FormLayer doc={doc} page={index} z={z} fields={fields} live={tool === 'select' && !placing} />
      {items.map((m) => <i key={m.key} className={m.image ? 'item img' : 'item'} style={css(m.box, z, m.image ? 0 : 2)} onPointerDown={(e) => grab(e, m)} />)}
      {objects.map((o) => o.under ? null : <ObjectView key={o.id} o={o} z={z} editing={editing === o.id} doc={doc} drawn={onPaper(o, shown)} />)}
      {sketch && <ObjectView o={sketch} z={z} doc={doc} quiet />}
      {poly?.map(([x, y], i) => <i key={i} className="dot" style={{ left: x * z, top: y * z }} />)}
      {area && (area.path ? (
        <svg className="lasso" style={{ width: '100%', height: '100%' }}><path d={area.path.map(([x, y], i) => `${i ? 'L' : 'M'}${x * z} ${y * z}`).join('') + 'Z'} /></svg>
      ) : <i className="area" style={css(area.box, z)}>{area.box.w > 0 && <b className="num">{t`${Math.round(area.box.w / 2.835)} × ${Math.round(area.box.h / 2.835)} мм`}</b>}</i>)}
      {placing && ghost && !area && <Ghost at={ghost} z={z} page={info} />}
      {guides?.gx !== undefined && <i className="guide v" style={{ left: guides.gx * z }} />}
      {guides?.gy !== undefined && <i className="guide h" style={{ top: guides.gy * z }} />}
      {!editing && chosen.map((o) => <Frame key={o.id} o={o} z={z} alone={o === one} crop={crop === o.id} onSize={resize} onTurn={turn} onBend={bend} />)}
      {picked?.text && !busy && <TextBar doc={doc} pick={picked} z={z} width={info.width * z} onClose={() => setPicked(null)} />}
    </div>
  );
}

/** Пока ищем под щелчком черту бланка, человек уже печатает: ни одной буквы не теряем. На телефоне в home открываем клавиатуру. */
async function typeAhead(doc: string, home: HTMLElement | null | undefined, make: () => Promise<string>): Promise<void> {
  const release = home && holdKeys(home);
  let got = '';
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) got += e.key;
    else if (e.key === 'Backspace') got = got.slice(0, -1);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  addEventListener('keydown', key, true);
  try {
    const id = await make();
    got += release?.() ?? '';
    if (got) change(doc, (d) => ({ objects: d.objects.map((o) => (o.id === id && o.kind === 'text' ? fit({ ...o, text: o.text + got }, roomFor(doc, o)) : o)) }), `type:${id}`);
  } catch (e) {
    release?.();
    throw e;
  } finally {
    removeEventListener('keydown', key, true);
  }
}

/** С Shift линия идёт ровно: через каждые 45° */
function straight([x0, y0]: Point, [x, y]: Point): Point {
  const len = Math.hypot(x - x0, y - y0);
  const a = (Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 4)) * Math.PI) / 4;
  return [x0 + len * Math.cos(a), y0 + len * Math.sin(a)];
}

/** Какая страница под курсором: нужна, когда объект несут на другой лист или в соседний документ */
function under(e: { clientX: number; clientY: number }): { doc: string; page: number; rect: DOMRect; z: number; el: HTMLElement } | null {
  const el = document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest<HTMLElement>('.page-slot')).find(Boolean);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return { doc: el.dataset.doc!, page: +el.dataset.page!, rect, z: +(el.closest<HTMLElement>('.canvas')?.dataset.z ?? 1), el };
}

let marked: HTMLElement | null = null;
function mark(to: ReturnType<typeof under>): void {
  if (marked === (to?.el ?? null)) return;
  marked?.classList.remove('target');
  marked = to?.el ?? null;
  marked?.classList.add('target');
}

function Ghost({ at: [x, y], z, page }: { at: Point; z: number; page: { width: number; height: number } }) {
  const p = useEditor((s) => s.placing)!;
  const k = Math.min(1, (page.width * 0.96) / p.w, (page.height * 0.96) / p.h);
  const [w, h] = [p.w * k * z, p.h * k * z];
  return <div className="o ghosty" style={{ left: x * z - w / 2, top: y * z - h / 2, width: w, height: h, mixBlendMode: p.blend, opacity: p.opacity ?? 0.85 }}>{p.kind === 'pdf' ? <PdfPic id={p.asset} width={w} /> : <Pic id={p.asset} style={{ width: '100%', height: '100%' }} />}</div>;
}

const CORNERS: Handle[] = ['nw', 'ne', 'se', 'sw'];
const SIDES: Handle[] = ['n', 'e', 's', 'w'];

function Frame({ o, z, alone, crop, onSize, onTurn, onBend }: { o: Obj; z: number; alone: boolean; crop: boolean; onSize: (e: Press, o: Obj, h: Handle) => void; onTurn: (e: Press, o: Obj) => void; onBend: (e: Press, o: ShapeObj, i: number) => void }) {
  if (o.kind === 'mark') return <>{o.boxes.map((b, i) => <i key={i} className="frame thin" style={css(b, z, 1)} />)}</>;
  const line = o.kind === 'shape' && isLine(o.shape);
  const [w, h] = [o.w * z, o.h * z];
  const fixed = !alone || o.locked || o.kind === 'note';
  const sides = o.kind === 'text' ? (['e', 'w'] as Handle[]) : SIDES;
  if (line && !fixed) return <>{absolute(o).map(([x, y], i) => <i key={i} className="grip free" style={{ left: x * z, top: y * z }} onPointerDown={(e) => onBend(e, o, i)} />)}</>;
  return (
    <div className={['frame', o.locked && 'locked', crop && 'crop'].filter(Boolean).join(' ')} style={{ ...css(o, z), transform: o.angle ? `rotate(${o.angle}deg)` : undefined }}>
      {!fixed && [...CORNERS, ...sides.filter((s) => (s === 'n' || s === 's' ? w : h) > 30)].map((s) => <i key={s} className={`grip ${s}`} style={{ cursor: cursorOf(s, o.angle) }} onPointerDown={(e) => onSize(e, o, s)} />)}
      {!fixed && !crop && o.kind !== 'redact' && o.kind !== 'link' && o.kind !== 'field' && <i className="grip turn" data-tip={t('Повернуть')} onPointerDown={(e) => onTurn(e, o)} />}
    </div>
  );
}

const WAY: Record<Handle, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
const cursorOf = (h: Handle, angle = 0) => ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'][Math.round(((WAY[h] + angle) % 180) / 45) % 4];

/** Что сделать с выделенным текстом */
function TextBar({ doc, pick, z, width, onClose }: { doc: string; pick: TextPick; z: number; width: number; onClose: () => void }) {
  const last = pick.boxes.at(-1)!;
  const put = (o: Partial<Obj> & { kind: Obj['kind'] }) => {
    add(doc, [{ id: uid(), page: pick.page, ...around(pick.boxes), ...o } as Obj], false);
    onClose();
  };
  const { mark: look } = useEditor((s) => s.style);
  const line = (style: MarkObj['style'], color: string) => put({ kind: 'mark', style, color, boxes: pick.boxes } as MarkObj);
  const ink = look.style === 'highlight' ? '#bf3420' : look.color;
  return (
    <div className="bar-pop" style={{ left: Math.max(0, Math.min(last.x * z, width - 262)), top: (last.y + last.h) * z + 8 }}>
      <IconButton icon="copy" label={t('Скопировать текст')} onClick={() => { void navigator.clipboard.writeText(pick.text).then(() => toast(t('Текст скопирован'), { kind: 'good' }), toastError); onClose(); }} />
      <IconButton icon="highlighter" label={t('Выделить маркером')} onClick={() => line('highlight', look.style === 'highlight' ? look.color : '#ffe066')} />
      <IconButton icon="textU" label={t('Подчеркнуть')} onClick={() => line('underline', ink)} />
      <IconButton icon="textS" label={t('Зачеркнуть')} onClick={() => line('strike', ink)} />
      <IconButton icon="eyeSlash" label={t('Закрасить чёрным')} onClick={() => { add(doc, pick.boxes.map((b) => ({ id: uid(), page: pick.page, kind: 'redact', black: true, ...b }) as RedactObj), false); onClose(); }} />
      <IconButton icon="link" label={t('Сделать ссылкой')} onClick={() => { add(doc, [{ id: uid(), page: pick.page, kind: 'link', url: /^(https?:\/\/|www\.)\S+$/.test(pick.text) ? pick.text : '', ...around(pick.boxes) }]); onClose(); }} />
    </div>
  );
}
