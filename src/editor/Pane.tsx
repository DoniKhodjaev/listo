import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { PasswordError } from '@/core/env';
import type { FieldInfo } from '@/core/ops/forms';
import { fileById, kindOf, openDialog, toPdfFile, useDesk, type DeskFile } from '@/app/desk';
import { FileSheet, PasswordDialog } from '@/app/DeskView';
import { explain, toastError } from '@/app/toast';
import { t } from '@/i18n';
import { Icon } from '@/ui/icons';
import { Button, IconButton } from '@/ui/kit';
import { call } from '@/worker/client';
import type { View } from '@/worker/views';
import { dropPictures, type CutText } from './actions';
import { openAny, openDoc, viewNow } from './files';
import { FindBar } from './FindBar';
import { dropGesture, track } from './gesture';
import { Page, type Hit } from './Page';
import { setZoom, useEditor } from './state';

const [GAP, PAD] = [26, 24];
const NO_HITS: Hit[] = [];
const NO_FIELDS: FieldInfo[] = [];

export interface PaneEvents {
  onMenu: (e: React.MouseEvent, id: string | null, page: number, at: [number, number]) => void;
  onText: (t: CutText) => void;
  onOpen: (id: string, pane: number) => void;
}

/** Одна половина редактора: коврик с листами документа */
export function Pane({ index, ...on }: { index: number } & PaneEvents) {
  const id = useEditor((s) => s.panes[index]);
  const source = useEditor((s) => (id ? s.docs[id]?.source : undefined));
  const split = useEditor((s) => s.panes.length > 1);
  const active = useEditor((s) => s.pane === index);
  const find = useEditor((s) => s.find);
  const files = useDesk((s) => s.files);
  const file = files.find((f) => f.id === id);
  const [error, setError] = useState<Error | null>(null);
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    if (!id || !file) return;
    let live = true;
    setError(null);
    openDoc(id).catch((e: Error) => {
      if (!live) return;
      setError(e);
      setAsk(e instanceof PasswordError);
    });
    return () => { live = false; };
  }, [id, file?.bytes, file?.password]); // eslint-disable-line
  const view = viewNow(source);
  return (
    <section className={split && active ? 'pane active' : 'pane'} aria-label={file?.name ?? t('Документ не выбран')} onPointerDownCapture={() => { if (!active) useEditor.setState({ pane: index }); }}>
      {split && (
        <header className="pane-head">
          <span>{file?.name ?? t('Второй документ')}</span>
          <IconButton small icon="x" label={t('Убрать эту половину')} onClick={() => useEditor.setState((s) => ({ pane: 0, panes: s.panes.filter((_, i) => i !== index) }))} />
        </header>
      )}
      {!id ? <Choice files={files} pane={index} onOpen={on.onOpen} /> : error ? (
        <div className="pane-pick mat">
          <h2>{error instanceof PasswordError ? t('Файл защищён паролем') : t('Файл не открылся')}</h2>
          <p>{explain(error)}</p>
          {error instanceof PasswordError && <Button main onClick={() => setAsk(true)}>{t('Ввести пароль')}</Button>}
          {ask && file && <PasswordDialog file={file} onClose={() => setAsk(false)} />}
        </div>
      ) : view && source ? <Canvas key={id} id={id} index={index} view={view} source={source} {...on} /> : <div className="pane-pick mat"><Icon name="spinner" size={30} className="spin" /></div>}
      {find && active && id && view && <FindBar doc={id} view={view} />}
    </section>
  );
}

function Choice({ files, pane, onOpen }: { files: DeskFile[]; pane: number; onOpen: PaneEvents['onOpen'] }) {
  const panes = useEditor((s) => s.panes);
  const rest = files.filter((f) => f.kind === 'pdf' && !panes.includes(f.id));
  const take = (f: DeskFile) => openAny(f).then((x) => x && onOpen(x, pane), toastError);
  return (
    <div className="pane-pick mat">
      <h2>{rest.length ? t('Какой документ открыть рядом?') : t('Откройте рядом второй документ')}</h2>
      {rest.length > 0 && <div className="sheets">{rest.map((f) => <FileSheet key={f.id} file={f} onPick={() => void take(f)} />)}</div>}
      <Button main={!rest.length} icon="folder" onClick={() => void openDialog().then((l) => { if (l[0]) void take(l[0]); }, toastError)}>{t('Выбрать файл')}</Button>
    </div>
  );
}

/** Где остановились в каждом документе: вернулись на вкладку — стоим там же */
const places = new Map<string, { page: number; dy: number }>();
/** Последняя выполненная просьба показать место */
let served = 0;

function Canvas({ id, index, view, source, onMenu, onText }: { id: string; index: number; view: View; source: DeskFile } & PaneEvents) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [range, setRange] = useState<[number, number]>([0, 1]);
  const [fields, setFields] = useState(NO_FIELDS);
  const zoom = useEditor((s) => s.zoom[index]);
  const goal = useEditor((s) => s.goal);
  const found = useEditor((s) => (s.found?.doc === id ? s.found : null));
  const widest = useMemo(() => Math.max(...view.pages.map((p) => p.width)), [view]);
  const z = zoom ?? Math.min(1.7, Math.max(0.2, (room - PAD * 2) / widest));
  const was = useRef(0);
  const cursor = useRef<[number, number] | null>(null);
  const pos = useRef([0, 0]);

  const tops = useMemo(() => {
    let y = PAD;
    return view.pages.map((p) => {
      const t = y;
      y += p.height * z + GAP;
      return t;
    });
  }, [view, z]);

  const look = () => {
    const el = box.current;
    if (!el || !room) return;
    pos.current = [el.scrollLeft, el.scrollTop];
    const [a, b] = [el.scrollTop - el.clientHeight * 0.8, el.scrollTop + el.clientHeight * 1.8];
    const first = Math.max(0, tops.findIndex((t, i) => t + view.pages[i].height * z > a));
    let last = first;
    while (last + 1 < tops.length && tops[last + 1] < b) last++;
    setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    const pageAt = (y: number) => {
      let p = 0;
      while (p + 1 < tops.length && tops[p + 1] <= y) p++;
      return p;
    };
    const top = pageAt(el.scrollTop);
    places.set(id, { page: top, dy: (el.scrollTop - tops[top]) / z });
    const now = pageAt(el.scrollTop + el.clientHeight * 0.4);
    if (useEditor.getState().at[id] !== now) useEditor.setState((s) => ({ at: { ...s.at, [id]: now } }));
  };

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setRoom(el.clientWidth));
    ro.observe(el);
    setRoom(el.clientWidth);
    if (document.activeElement === document.body) el.focus({ preventScroll: true });
    return () => ro.disconnect();
  }, []);

  // Масштаб меняется вокруг курсора, а с кнопок — вокруг середины окна
  useLayoutEffect(() => {
    const el = box.current!;
    if (!room) return;
    const wide = (k: number) => Math.max(room, widest * k + PAD * 2);
    if (!was.current) {
      const p = places.get(id);
      const n = Math.min(p?.page ?? 0, tops.length - 1);
      el.scrollTo((wide(z) - room) / 2, p ? tops[n] + p.dy * z : 0);
    } else if (was.current !== z) {
      const [ax, ay] = cursor.current ?? [room / 2, el.clientHeight / 2];
      const [left, top] = pos.current;
      const old = was.current;
      // Промежутки между листами не растут, поэтому считаем от листа, на который смотрим
      let y = PAD;
      let i = 0;
      while (i + 1 < view.pages.length && y + view.pages[i].height * old + GAP <= top + ay) y += view.pages[i++].height * old + GAP;
      el.scrollTo(((left + ax - wide(old) / 2) / old) * z + wide(z) / 2 - ax, tops[i] + ((top + ay - y) / old) * z - ay);
    }
    was.current = z;
    cursor.current = null;
    useEditor.setState((s) => ({ real: s.real.map((r, i) => (i === index ? z : r)) }));
    look();
  }, [z, view, !room]); // eslint-disable-line

  useLayoutEffect(() => {
    if (goal?.doc !== id || goal.n <= served || !room) return;
    served = goal.n;
    const p = Math.min(goal.page, tops.length - 1);
    const el = box.current!;
    // Место уже перед глазами — страницу не дёргаем
    const y = tops[p] + (goal.y ?? 0) * z;
    if (goal.y !== undefined && y > el.scrollTop + 60 && y < el.scrollTop + el.clientHeight - 80) return;
    el.scrollTop = goal.y === undefined ? tops[p] - 14 : y - el.clientHeight * 0.3;
  }, [goal, !room, tops]); // eslint-disable-line

  useEffect(() => {
    const el = box.current!;
    let pinch: { d: number; z: number } | null = null;
    let held = false;
    const point = (x: number, y: number): [number, number] => {
      const r = el.getBoundingClientRect();
      return [x - r.left, y - r.top];
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      cursor.current = point(e.clientX, e.clientY);
      setZoom(index, was.current * Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022));
    };
    const touch = (e: TouchEvent) => {
      if (e.touches.length !== 2) return void (pinch = null);
      e.preventDefault();
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (!pinch) {
        dropGesture();
        pinch = { d, z: was.current };
      } else {
        cursor.current = point((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        setZoom(index, (pinch.z * d) / pinch.d);
      }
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
      if (button && (button !== pressed || !(held || el.matches(':hover')))) return;
      e.preventDefault();
      held = e.type === 'keydown';
      el.classList.toggle('grab', held);
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 1 && !(held && e.button === 0)) return;
      e.preventDefault();
      e.stopPropagation();
      const from = [el.scrollLeft, el.scrollTop];
      track(e, { move: (ev) => el.scrollTo(from[0] - ev.clientX + e.clientX, from[1] - ev.clientY + e.clientY) }, { slack: 0 });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('touchstart', touch, { passive: false });
    el.addEventListener('touchmove', touch, { passive: false });
    el.addEventListener('touchend', touch);
    el.addEventListener('pointerdown', down, true);
    addEventListener('pointerdown', press, true);
    addEventListener('keydown', space);
    addEventListener('keyup', space);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', touch);
      el.removeEventListener('touchmove', touch);
      el.removeEventListener('touchend', touch);
      el.removeEventListener('pointerdown', down, true);
      removeEventListener('pointerdown', press, true);
      removeEventListener('keydown', space);
      removeEventListener('keyup', space);
    };
  }, [index]);

  useEffect(() => {
    let live = true;
    if (!view.hasForm) setFields(NO_FIELDS);
    else call('listFields', [toPdfFile(source)]).then((f) => live && setFields(f), () => {});
    return () => { live = false; };
  }, [view]); // eslint-disable-line

  const hits = useMemo(() => {
    const map = new Map<number, Hit[]>();
    found?.list.forEach((h, n) => map.set(h.page, [...(map.get(h.page) ?? []), { n, boxes: h.boxes }]));
    return map;
  }, [found?.list]); // eslint-disable-line

  return (
    <div
      ref={box} className="canvas mat" data-z={z} tabIndex={0} aria-label={t`Страницы: ${fileById(id)?.name ?? ''}`} style={{ '--cm': `${28.35 * z}px` } as CSSProperties} onScroll={look}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => {
        const pics = [...e.dataTransfer.files].filter((f) => kindOf(f.name) === 'image');
        const slot = (e.target as Element).closest<HTMLElement>('.page-slot');
        if (!pics.length || !slot) return;
        e.preventDefault();
        const r = slot.getBoundingClientRect();
        dropPictures(id, +slot.dataset.page!, pics, [(e.clientX - r.left) / z, (e.clientY - r.top) / z]).catch(toastError);
      }}
    >
      <div className="stack" style={{ padding: PAD, gap: GAP }}>
        {room > 0 && view.pages.map((_, i) => (
          <Page key={i} doc={id} index={i} view={view} z={z} near={i >= range[0] && i <= range[1]} fields={fields} hits={hits.get(i) ?? NO_HITS} now={found?.list[found.at]?.page === i ? found.at : -1} onMenu={onMenu} onText={onText} />
        ))}
      </div>
    </div>
  );
}
