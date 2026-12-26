import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { keysNow } from '@/ui/keyboard';
import { apple, calm, touch } from '@/ui/system';
import type { View } from '@/worker/views';
import { dropGesture, track } from './gesture';
import { setZoom, useEditor } from './state';

/** Ряд листов на коврике: один лист или разворот. Размеры в точках листа. */
export interface Row {
  pages: number[];
  w: number;
  h: number;
  /** Пустые половины разворота: у обложки слева, у последнего листа справа */
  before?: number;
  after?: number;
}

export const column = (view: View): Row[] => view.pages.map((p, i) => ({ pages: [i], w: p.width, h: p.height }));

/** Щель между листами разворота */
const SEAM = 6;

interface Cell {
  /** Где начинается место, отведённое ряду, и сами листы в нём */
  start: number;
  top: number;
  size: number;
}

/** Где остановились в каждом документе: вернулись на вкладку — стоим там же */
export interface Place {
  page: number;
  /** Сколько прокрутили от верха листа, в его точках */
  dy: number;
}
export const places = new Map<string, Place>();

/** Последняя выполненная просьба показать место */
let served = 0;

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  doc: string;
  /** Половина окна: масштаб у каждой свой */
  pane: number;
  rows: Row[];
  pad?: number;
  gap?: number;
  /** Показ: на экране ровно один ряд */
  slides?: boolean;
  /** Инструмент «рука»: лист таскают мышью */
  hand?: boolean;
  /** Лист прокрутили: пора запомнить, где остановились */
  onMoved?: () => void;
  /** Пробел нажали и отпустили, ничего не потянув */
  onSpace?: (back: boolean) => void;
  /** Можно ли сейчас приближать документ двойным касанием */
  closer?: () => boolean;
  /** Сколько от верха ряда до места на листе: повёрнутый лист считает иначе */
  depth?: (page: number, x: number, y: number) => number;
  children: (page: number, z: number, near: boolean) => ReactNode;
}

/**
 * На каком коврике сводят или разводят пальцы. На iPhone один или оба часто ложатся на панели вокруг листа,
 * и если такой щипок не забрать себе, Safari вместо документа отдалит вкладку и покажет их все.
 */
function sheetUnder(a: Touch, b: Touch): Element | null {
  const on = [a.target as Element, b.target as Element];
  if (on.some((x) => x.closest('dialog'))) return null;
  const own = on.map((x) => x.closest('.canvas')).find(Boolean);
  if (own) return own;
  const between = apple && touch ? document.elementsFromPoint((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2) : [];
  return between.find((x) => x.matches('.canvas')) ?? null;
}

/** Приблизили саму страницу, например пока документ открывался. Тогда и щипок достаётся ей: иначе её было бы не вернуть */
const closeUp = () => !!visualViewport && visualViewport.width < document.documentElement.clientWidth * 0.97;

/** Коврик с листами: прокрутка, масштаб вокруг курсора, щипок и рука. Что на листе, решает хозяин. */
export function Stage({ doc, pane, rows, pad = 24, gap = 26, slides = false, hand = false, onSpace, closer, onMoved, depth, className, children, ...rest }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [range, setRange] = useState<[number, number]>([0, 1]);
  const zoom = useEditor((s) => s.zoom[pane]);
  const goal = useEditor((s) => s.goal);
  const [most, rowOf] = useMemo(() => {
    const where: number[] = [];
    rows.forEach((r, i) => r.pages.forEach((p) => (where[p] = i)));
    return [{ w: Math.max(...rows.map((r) => r.w)), h: Math.max(...rows.map((r) => r.h)), seam: rows.some((r) => r.pages.length > 1) ? SEAM : 0 }, where];
  }, [rows]);
  const across = Math.max(0.2, (room.w - pad * 2 - most.seam) / most.w);
  const whole = Math.max(0.1, Math.min(across, (room.h - pad * 2) / most.h));
  const fits = { page: slides ? whole : Math.min(1.7, whole), width: slides ? whole : Math.min(1.7, across) };
  const z = typeof zoom === 'number' ? zoom : fits[zoom ?? 'width'];

  const cells = useMemo(() => {
    let y = slides ? 0 : pad;
    return rows.map((r): Cell => {
      const size = slides ? Math.max(room.h, r.h * z + pad * 2) : r.h * z;
      const c = { start: y, top: y + (size - r.h * z) / 2, size };
      y += size + (slides ? 0 : gap);
      return c;
    });
  }, [rows, z, slides, slides && room.h, pad, gap]); // eslint-disable-line

  const was = useRef<{ z: number; rows: Row[]; cells: Cell[]; slides: boolean } | null>(null);
  const cursor = useRef<[number, number] | null>(null);
  /** Где стоит прокрутка. Браузер округляет её до целых точек, а здесь она точная: иначе, пока лист плавно растёт, место уезжает из-под пальца. */
  const pos = useRef([0, 0]);
  /** Показали лист по просьбе. Последний короткий лист до верха не доезжает, но смотрят именно на него. */
  const pin = useRef({ top: -1, page: 0 });

  const look = () => {
    const el = box.current;
    if (!el || !room.w) return;
    const at = [el.scrollLeft, el.scrollTop];
    if (at.some((v, i) => Math.abs(v - pos.current[i]) >= 1)) pos.current = at;
    const [a, b] = [el.scrollTop - el.clientHeight * 0.8, el.scrollTop + el.clientHeight * 1.8];
    const first = Math.max(0, cells.findIndex((c, i) => c.top + rows[i].h * z > a));
    let last = first;
    while (last + 1 < cells.length && cells[last + 1].top < b) last++;
    setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    const rowAt = (y: number) => {
      let r = 0;
      while (r + 1 < cells.length && cells[r + 1].start <= y) r++;
      return r;
    };
    const top = rowAt(el.scrollTop);
    places.set(doc, { page: rows[top].pages[0], dy: (el.scrollTop - cells[top].top) / z });
    const now = Math.abs(pin.current.top - el.scrollTop) < 2 ? pin.current.page : rows[rowAt(el.scrollTop + el.clientHeight * 0.4)].pages[0];
    if (useEditor.getState().at[doc] !== now) useEditor.setState((s) => ({ at: { ...s.at, [doc]: now } }));
  };

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setRoom((r) => {
      // Клавиатура на экране занимает место, но лист от этого мельче не становится
      const h = keysNow() && r.h ? r.h : el.clientHeight;
      return r.w === el.clientWidth && r.h === h ? r : { w: el.clientWidth, h };
    });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    if (document.activeElement === document.body) el.focus({ preventScroll: true });
    return () => ro.disconnect();
  }, []);

  // Масштаб меняется вокруг курсора, а с кнопок — вокруг середины окна
  useLayoutEffect(() => {
    const el = box.current!;
    if (!room.w) return;
    const wide = (k: number) => Math.max(room.w, most.w * k + most.seam + pad * 2);
    const old = was.current;
    // В показе лист всегда стоит ровно, как бы ни менялось окно. Исключение — когда его разглядывают, приблизив под курсором.
    if (!old || old.rows !== rows || old.slides !== slides || (slides && !cursor.current)) {
      const here = useEditor.getState().at[doc];
      const p = old && (slides || old.slides) && here !== undefined ? { page: here, dy: 0 } : places.get(doc);
      const r = rowOf[Math.min(p?.page ?? 0, rowOf.length - 1)];
      const left = old && el.scrollWidth > el.clientWidth && old.rows === rows ? el.scrollLeft : (wide(z) - room.w) / 2;
      el.scrollTo(left, slides ? cells[r].start : p ? cells[r].top + Math.min(p.dy, rows[r].h) * z : 0);
    } else if (old.z !== z) {
      const [ax, ay] = cursor.current ?? [room.w / 2, el.clientHeight / 2];
      const [left, top] = pos.current;
      // Промежутки между листами не растут, поэтому считаем от листа, на который смотрим
      let i = 0;
      while (i + 1 < old.cells.length && old.cells[i + 1].top <= top + ay) i++;
      pos.current = [((left + ax - wide(old.z) / 2) / old.z) * z + wide(z) / 2 - ax, cells[i].top + ((top + ay - old.cells[i].top) / old.z) * z - ay];
      el.scrollTo(pos.current[0], pos.current[1]);
    }
    was.current = { z, rows, cells, slides };
    cursor.current = null;
    useEditor.setState((s) => ({ real: s.real.map((r, i) => (i === pane ? z : r)) }));
    look();
  }, [z, rows, slides, !room.w, slides && room.h]); // eslint-disable-line

  useLayoutEffect(() => {
    if (goal?.doc !== doc || goal.n <= served || !room.w) return;
    served = goal.n;
    const el = box.current!;
    const page = Math.min(goal.page, rowOf.length - 1);
    const c = cells[rowOf[page]];
    const y = c.top + (goal.y === undefined ? 0 : depth ? depth(page, goal.x ?? 0, goal.y) : goal.y) * z;
    if (slides) el.scrollTop = c.start;
    else if (goal.dy !== undefined) el.scrollTop = c.top + goal.dy * z;
    else if (goal.y === undefined || goal.top) el.scrollTop = y - 14;
    // Место уже перед глазами — страницу не дёргаем
    else if (y <= el.scrollTop + 60 || y >= el.scrollTop + el.clientHeight - 80) el.scrollTop = y - Math.max(64, el.clientHeight * 0.3); // 64: ниже строки поиска
    pin.current = { top: el.scrollTop, page };
    look();
  }, [goal, !room.w, cells]); // eslint-disable-line

  const live = useRef({ hand, onSpace, closer, fits });
  live.current = { hand, onSpace, closer, fits };
  useEffect(() => {
    const el = box.current!;
    let pinch: { d: number; z: number; x: number; y: number } | null = null;
    let held = false;
    let pulled = false;
    const point = (x: number, y: number): [number, number] => {
      const r = el.getBoundingClientRect();
      return [x - r.left, y - r.top];
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      cursor.current = point(e.clientX, e.clientY);
      setZoom(pane, was.current!.z * Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022));
    };
    // Одно касание: где и когда палец лёг, и конец предыдущего. Второе подряд в том же месте — двойное
    let one: { x: number; y: number; t: number } | null = null;
    let last = { x: 0, y: 0, t: -1e9 };
    let home: 'page' | null = null;
    let glide = 0;
    /** Приближает место под пальцем, а приближённое возвращает к прежнему виду. Едем плавно: так видно, куда. */
    const magnify = (x: number, y: number) => {
      const now = useEditor.getState().zoom[pane];
      if (typeof now !== 'number') home = now;
      const from = was.current!.z;
      const fit = live.current.fits[home ?? 'width'];
      const back = from > fit * 1.1;
      const to = back ? fit : Math.min(8, fit * 2.2);
      const start = performance.now();
      const step = () => {
        const k = calm() ? 1 : Math.min(1, (performance.now() - start) / 220);
        cursor.current = [x, y];
        setZoom(pane, k < 1 ? from * (to / from) ** (1 - (1 - k) ** 3) : back ? home : to);
        if (k < 1) glide = requestAnimationFrame(step);
      };
      cancelAnimationFrame(glide);
      step();
    };
    /** Приближаем, если два касания подряд не заняты другим */
    const twice = (e: TouchEvent | MouseEvent, x: number, y: number) => {
      if (closeUp() || !live.current.closer?.() || (e.target as Element).closest('a, button, input, textarea, select, label')) return;
      e.preventDefault();
      magnify(...point(x, y));
    };
    /** Второе касание, которое легло, едва поднялось первое, Safari на iPhone странице не отдаёт, но двойной щелчок из него делает */
    const double = (e: MouseEvent) => {
      if (e.timeStamp - last.t > 700) return;
      last.t = -1e9;
      twice(e, e.clientX, e.clientY);
    };
    const tapped = (e: TouchEvent) => {
      const p = e.changedTouches[0];
      const close = (a: { x: number; y: number }, far: number) => Math.hypot(p.clientX - a.x, p.clientY - a.y) < far;
      if (e.type === 'touchstart') {
        cancelAnimationFrame(glide);
        one = e.touches.length === 1 && el.contains(p.target as Node) ? { x: p.clientX, y: p.clientY, t: e.timeStamp } : null;
      }
      if (e.type !== 'touchend' || !one) return;
      const quick = close(one, 10) && e.timeStamp - one.t < 300;
      const second = quick && close(last, 30) && one.t - last.t < 350;
      last = { x: p.clientX, y: p.clientY, t: quick && !second ? e.timeStamp : -1e9 };
      one = null;
      if (second) twice(e, p.clientX, p.clientY);
    };
    const fingers = (e: TouchEvent) => {
      tapped(e);
      if (e.touches.length !== 2) return void (pinch = null);
      const [a, b] = e.touches;
      if (!pinch && (e.type === 'touchmove' || closeUp() || sheetUnder(a, b) !== el)) return;
      e.preventDefault();
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const [x, y] = point((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      if (!pinch) {
        dropGesture();
        pinch = { d, z: was.current!.z, x, y };
      } else {
        // Два пальца и двигают лист, и меняют масштаб
        el.scrollBy(pinch.x - x, pinch.y - y);
        pos.current = [el.scrollLeft, el.scrollTop];
        [pinch.x, pinch.y] = [x, y];
        cursor.current = [x, y];
        setZoom(pane, (pinch.z * d) / pinch.d);
      }
    };
    // Щипок на трекпаде: Safari сообщает о нём своими событиями, остальные браузеры — колёсиком с Ctrl
    let base = 0;
    const gesture = (e: Event) => {
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      if (e.type === 'gesturestart') base = el.contains(e.target as Node) && !closeUp() ? was.current!.z : 0;
      if (!pinch && !base) return;
      e.preventDefault();
      if (pinch) return;
      cursor.current = point(g.clientX, g.clientY);
      setZoom(pane, base * g.scale);
    };
    // Пробел или колёсико превращают курсор в руку: лист можно таскать, не меняя инструмент
    let pressed: Element | null = null;
    const press = (e: PointerEvent) => { pressed = (e.target as Element).closest?.('button, a') ?? null; };
    const space = (e: KeyboardEvent) => {
      if (e.key === 'Tab') pressed = null;
      const at = e.target as Element;
      if (e.code !== 'Space' || at.closest?.('input, textarea, select, dialog')) return;
      // После щелчка мышью фокус остаётся на кнопке. Пробел нажмёт её, только если человек дошёл до неё с клавиатуры.
      const button = at.closest?.('button, a');
      if (button && (button !== pressed || !(held || live.current.onSpace || el.matches(':hover')))) return;
      e.preventDefault();
      if (e.type === 'keyup' && held && !pulled) live.current.onSpace?.(e.shiftKey);
      if (!held) pulled = false;
      held = e.type === 'keydown';
      el.classList.toggle('grab', held);
    };
    const down = (e: PointerEvent) => {
      const own = live.current.hand && e.button === 0 && e.pointerType !== 'touch' && !(e.target as Element).closest('button, input, textarea, select');
      if (e.button !== 1 && !(held && e.button === 0) && !own) return;
      e.preventDefault();
      // Рукой ещё и щёлкают по ссылкам и пометкам: лист об этом нажатии тоже узнает
      if (!own || held) e.stopPropagation();
      pulled = true;
      const from = [el.scrollLeft, el.scrollTop];
      track(e, { move: (ev) => el.scrollTo(from[0] - ev.clientX + e.clientX, from[1] - ev.clientY + e.clientY) }, { slack: 0 });
    };
    const near = () => document.documentElement.classList.toggle('close-up', closeUp());
    near();
    visualViewport?.addEventListener('resize', near);
    el.addEventListener('wheel', wheel, { passive: false });
    for (const x of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) document.addEventListener(x, fingers, { passive: false });
    for (const x of ['gesturestart', 'gesturechange']) document.addEventListener(x, gesture, { passive: false });
    el.addEventListener('dblclick', double);
    el.addEventListener('pointerdown', down, true);
    addEventListener('pointerdown', press, true);
    addEventListener('keydown', space);
    addEventListener('keyup', space);
    return () => {
      cancelAnimationFrame(glide);
      visualViewport?.removeEventListener('resize', near);
      el.removeEventListener('wheel', wheel);
      for (const x of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) document.removeEventListener(x, fingers);
      for (const x of ['gesturestart', 'gesturechange']) document.removeEventListener(x, gesture);
      el.removeEventListener('dblclick', double);
      el.removeEventListener('pointerdown', down, true);
      removeEventListener('pointerdown', press, true);
      removeEventListener('keydown', space);
      removeEventListener('keyup', space);
    };
  }, [pane]);

  return (
    <div ref={box} className={['canvas mat', slides && 'slides', hand && 'hand', className].filter(Boolean).join(' ')} data-z={z} tabIndex={0} style={{ '--cm': `${28.35 * z}px` } as CSSProperties} onScroll={() => { look(); onMoved?.(); }} {...rest}>
      <div className="stack" style={slides ? undefined : { padding: pad, gap }}>
        {room.w > 0 && rows.map((r, i) => (
          <div key={r.pages[0]} className="spread" style={{ height: cells[i].size, gap: SEAM }}>
            {r.before && <i style={{ width: r.before * z }} />}
            {r.pages.map((p) => children(p, z, i >= range[0] && i <= range[1]))}
            {r.after && <i style={{ width: r.after * z }} />}
          </div>
        ))}
      </div>
    </div>
  );
}
