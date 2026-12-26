import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { t } from '@/i18n';
import { IconButton } from '@/ui/kit';

/** Рамка в долях картинки или страницы */
export type Area = { x: number; y: number; w: number; h: number };

const LEAST = 0.02;
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CORNERS = ['nw', 'ne', 'se', 'sw'];
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const place = (a: Area): CSSProperties => ({ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` });

/**
 * Какой станет рамка, если потянуть её за край, угол или целиком.
 * ratio — ширина к высоте в тех же долях; ноль означает любую форму.
 */
export function reshape(from: Area, kind: string, dx: number, dy: number, ratio = 0): Area {
  if (kind === 'move') return { ...from, x: clamp(from.x + dx, 0, 1 - from.w), y: clamp(from.y + dy, 0, 1 - from.h) };
  let { x, y } = from;
  let r = x + from.w;
  let b = y + from.h;
  if (kind.includes('w')) x = clamp(x + dx, 0, r - LEAST);
  if (kind.includes('e')) r = clamp(r + dx, x + LEAST);
  if (kind.includes('n')) y = clamp(y + dy, 0, b - LEAST);
  if (kind.includes('s')) b = clamp(b + dy, y + LEAST);
  if (!ratio) return { x, y, w: r - x, h: b - y };
  // Тянут за верх или низ — ведёт высота, иначе ширина. Противоположная сторона стоит на месте.
  let w = kind === 'n' || kind === 's' ? (b - y) * ratio : r - x;
  let h = w / ratio;
  const left = kind.includes('w');
  const top = kind.includes('n');
  const k = Math.min(1, (left ? from.x + from.w : 1 - from.x) / w, (top ? from.y + from.h : 1 - from.y) / h);
  w *= k;
  h *= k;
  return { x: left ? from.x + from.w - w : from.x, y: top ? from.y + from.h - h : from.y, w, h };
}

/** Самая большая рамка нужной формы внутри прежней, с той же серединой */
export function shaped(a: Area, ratio: number): Area {
  if (!ratio) return a;
  const k = Math.min(1, a.h / (a.w / ratio));
  const [w, h] = [a.w * k, (a.w * k) / ratio];
  return { x: a.x + (a.w - w) / 2, y: a.y + (a.h - h) / 2, w, h };
}

/** Между двумя точками, с учётом формы */
function between(a: { x: number; y: number }, b: { x: number; y: number }, ratio: number): Area {
  let [w, h] = [Math.abs(b.x - a.x), Math.abs(b.y - a.y)];
  if (ratio) {
    w = Math.max(w, h * ratio);
    h = w / ratio;
    const k = Math.min(1, (b.x < a.x ? a.x : 1 - a.x) / w, (b.y < a.y ? a.y : 1 - a.y) / h);
    w *= k;
    h *= k;
  }
  return { x: b.x < a.x ? a.x - w : a.x, y: b.y < a.y ? a.y - h : a.y, w, h };
}

const point = (el: HTMLElement, e: PointerEvent) => {
  const r = el.getBoundingClientRect();
  return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
};

/** Стрелки двигают рамку, с Shift меняют её размер */
function byKeys(e: KeyboardEvent, a: Area, ratio: number): Area | null {
  const [dx, dy] = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key] ?? [0, 0];
  if (!dx && !dy) return null;
  e.preventDefault();
  return reshape(a, e.shiftKey ? (dx ? 'e' : 's') : 'move', dx, dy, ratio);
}

const Handles = ({ kinds = HANDLES, start }: { kinds?: string[]; start: (kind: string) => (e: PointerEvent) => void }) => <>{kinds.map((k) => <i key={k} className={`h ${k}`} onPointerDown={start(k)} />)}</>;

/** Одна рамка: что вокруг неё, уйдёт */
export function AreaPicker({ value, onValue, ratio = 0 }: { value?: Area; onValue: (a: Area) => void; ratio?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: string; x: number; y: number; from: Area } | null>(null);
  const a = value ?? { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
  useEffect(() => {
    if (!value || ratio) onValue(shaped(a, ratio));
  }, [ratio]); // eslint-disable-line
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(ref.current!, e);
    if (d.kind !== 'new') return onValue(reshape(d.from, d.kind, p.x - d.x, p.y - d.y, ratio));
    if (Math.abs(p.x - d.x) > 0.01 && Math.abs(p.y - d.y) > 0.01) onValue(between(d, p, ratio));
  };
  const start = (kind: string) => (e: PointerEvent) => {
    e.stopPropagation();
    ref.current!.setPointerCapture(e.pointerId);
    drag.current = { kind, ...point(ref.current!, e), from: a };
  };
  const stop = () => { drag.current = null; };
  return (
    <div ref={ref} className="area" onPointerDown={start('new')} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>
      <div className="area-box" tabIndex={0} role="group" aria-label={t('Рамка: стрелки двигают её, Shift со стрелками меняет размер')} style={place(a)} onPointerDown={start('move')} onKeyDown={(e) => { const next = byKeys(e, a, ratio); if (next) onValue(next); }}>
        <Handles start={start} />
      </div>
    </div>
  );
}

/** Сколько угодно рамок: каждую можно подвинуть, растянуть и убрать */
export function AreasPicker({ value, onValue }: { value: Area[]; onValue: (a: Area[]) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; kind: string; x: number; y: number; from?: Area } | null>(null);
  const [draft, setDraft] = useState<Area | null>(null);
  const [active, setActive] = useState(-1);
  const put = (i: number, a: Area) => onValue(value.map((x, k) => (k === i ? a : x)));
  // Только что нарисованная рамка сразу слушается клавиш
  const fresh = useRef(false);
  useEffect(() => {
    if (fresh.current) ref.current!.querySelector<HTMLElement>('.area-box.on')?.focus({ preventScroll: true });
    fresh.current = false;
  }, [value.length]);
  const drop = (i: number) => {
    onValue(value.filter((_, k) => k !== i));
    setActive(-1);
  };
  const start = (i: number, kind: string) => (e: PointerEvent) => {
    e.stopPropagation();
    ref.current!.setPointerCapture(e.pointerId);
    drag.current = { i, kind, ...point(ref.current!, e), from: value[i] };
    setActive(i);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(ref.current!, e);
    if (d.from) put(d.i, reshape(d.from, d.kind, p.x - d.x, p.y - d.y));
    else setDraft(between(d, p, 0));
  };
  const stop = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setDraft(null);
    if (!d || d.from) return;
    // Считаем по самому отпусканию: рамка на экране могла не успеть за быстрой рукой
    const a = between(d, point(ref.current!, e), 0);
    if (a.w <= 0.006 || a.h <= 0.006) return;
    fresh.current = true;
    onValue([...value, a]);
    setActive(value.length);
  };
  return (
    <div ref={ref} className="area many" onPointerDown={start(-1, 'new')} onPointerMove={move} onPointerUp={stop} onPointerCancel={() => { drag.current = null; setDraft(null); }}>
      {value.map((a, i) => (
        <div
          key={i} className={i === active ? 'area-box on' : 'area-box'} tabIndex={0} role="group" aria-label={t`Рамка ${i + 1}: стрелки двигают её, Delete убирает`} style={place(a)}
          onPointerDown={start(i, 'move')} onFocus={() => setActive(i)}
          onKeyDown={(e) => {
            if (e.key === 'Delete' || e.key === 'Backspace') return drop(i);
            const next = byKeys(e, a, 0);
            if (next) put(i, next);
          }}
        >
          {i === active && <Handles kinds={CORNERS} start={(k) => start(i, k)} />}
          {i === active && <span className={a.y < 0.12 ? 'area-x low' : 'area-x'} onPointerDown={(e) => e.stopPropagation()}><IconButton small icon="x" label={t('Убрать рамку')} onClick={() => drop(i)} /></span>}
        </div>
      ))}
      {draft && <div className="area-box on" style={place(draft)} />}
    </div>
  );
}
