import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { pagesWord, plural } from '@/core/pages';
import { colon, t } from '@/i18n';
import type { View } from '@/worker/views';
import { inCompany, inLine, useFit } from '@/ui/fit';
import { Icon } from '@/ui/icons';
import { keyName } from '@/ui/keys';
import { Button, IconButton, Modal, Slider, useMenu, type MenuItem } from '@/ui/kit';
import { PageCanvas, useView } from '@/ui/PageCanvas';
import { bringBack, buildStack, closeStack, copyLeaves, dropLeaves, editStack, isChanged, joinStacks, moveLeaves, moveStack, pasteLeaves, redoBoard, restBoard, stackToDesk, syncBoard, turnLeaves, undoBoard, useBoard, type Leaf, type Stack } from '../board';
import { uid } from '../db';
import { fileById, openDialog, useDesk, type DeskFile } from '../desk';
import { desktop } from '../desktop';
import { DropZone, Invite, NameDialog } from '../DeskView';
import { runJob } from '../jobs';
import { go, scrollPage } from '../router';
import { saveAll } from '../save';
import { MoreSources } from '../Sources';
import { toast, toastError } from '../toast';
import './pages.css';

interface Drop {
  stack: string | null;
  at: number;
}

let clipboard: Leaf[] = [];
let size = 132;

/** Пока есть чем поступиться, кнопки стоят в один ряд */
const barRoom = (bar: HTMLElement, step: number) => (step < 4 ? inLine(bar) : inCompany(bar));

/** @param some сколько документов изменено, если изменены не все */
const saveLabel = (some: number) => {
  if (desktop) return some ? t`Сохранить изменённые: ${some}` : t('Сохранить');
  return some ? t`Скачать изменённые: ${some}` : t('Скачать');
};

export default function Pages({ fileId }: { fileId?: string }) {
  const files = useDesk((s) => s.files);
  const { stacks, sources, away, past, future } = useBoard();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [width, setWidth] = useState(size);
  const [drag, setDrag] = useState<{ ids: Set<string>; copy: boolean } | null>(null);
  const [over, setOver] = useState<Drop | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const last = useRef<string | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const held = useRef<{ el: HTMLElement | null; x: number; y: number }>({ el: null, x: 0, y: 0 });
  const root = useRef<HTMLDivElement>(null);
  const bar = useFit(9, barRoom);
  const menu = useMenu();

  useEffect(() => void (document.title = t('Страницы — Listo')), []);
  useEffect(() => syncBoard(files), [files]);
  useEffect(() => () => restBoard(), []);
  useEffect(() => {
    if (!fileId) return;
    if (useBoard.getState().away.includes(fileId)) bringBack([fileId]);
    const s = useBoard.getState().stacks.find((x) => x.file === fileId);
    if (s) root.current?.querySelector(`[data-stack="${s.id}"]`)?.scrollIntoView({ block: 'start' });
  }, [fileId, stacks.length]);
  useEffect(() => void (size = width), [width]);

  const order = useMemo(() => stacks.flatMap((s) => s.leaves.map((l) => l.id)), [stacks]);
  const alive = useMemo(() => new Set(order), [order]);
  const chosen = useMemo(() => new Set([...picked].filter((x) => alive.has(x))), [picked, alive]);
  const now = useRef(chosen);
  useLayoutEffect(() => { now.current = chosen; }, [chosen]);
  const total = order.length;
  const changed = stacks.filter(isChanged);

  const click = useCallback((id: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; pointerType?: string }) => {
    const all = useBoard.getState().stacks.flatMap((s) => s.leaves.map((l) => l.id));
    setPicked((old) => {
      if (e.shiftKey && last.current && all.includes(last.current)) {
        const [a, b] = [all.indexOf(last.current), all.indexOf(id)].sort((x, y) => x - y);
        return new Set([...old, ...all.slice(a, b + 1)]);
      }
      last.current = id;
      const next = new Set(old);
      if (e.ctrlKey || e.metaKey || e.pointerType === 'touch') {
        if (!next.delete(id)) next.add(id);
        return next;
      }
      return old.size === 1 && old.has(id) ? new Set() : new Set([id]);
    });
  }, []);

  /* ---------- Перетаскивание листов ---------- */
  // Лист под рукой рисуем, когда он уже появился на экране: раньше рисовать негде
  useLayoutEffect(() => {
    const { el, x, y } = held.current;
    const c = ghost.current?.querySelector('canvas');
    if (!el || !c) return;
    ghost.current!.style.translate = `${x}px ${y}px`;
    const from = el.querySelector('canvas');
    const k = from?.width ? 96 / Math.max(from.width, from.height) : 0;
    const [w, h] = k ? [from!.width * k, from!.height * k] : [68, 96];
    [c.width, c.height] = [Math.round(w * devicePixelRatio), Math.round(h * devicePixelRatio)];
    Object.assign(c.style, { width: `${w}px`, height: `${h}px`, rotate: `${parseFloat(el.querySelector<HTMLElement>('.turned')?.style.rotate || '0') - 3}deg` });
    if (!k) return;
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(from!, 0, 0, c.width, c.height);
  }, [!!drag]);
  const start = useCallback((id: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    const from = { x: e.clientX, y: e.clientY };
    const touch = e.pointerType === 'touch';
    const pointer = e.pointerId;
    let on = false;
    let target: Drop | null = null;
    let ids = new Set<string>();
    let speed = 0;
    let frame = 0;
    let hold = 0;
    const begin = (x: number, y: number) => {
      on = true;
      ids = now.current.has(id) ? now.current : new Set([id]);
      held.current = { el, x, y };
      setPicked(ids);
      setDrag({ ids, copy: false });
      const step = () => {
        if (speed) scrollPage(speed);
        frame = requestAnimationFrame(step);
      };
      step();
    };
    if (touch) hold = window.setTimeout(() => { navigator.vibrate?.(12); begin(from.x, from.y); }, 380);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const far = Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > 6;
      if (!on) {
        if (!far) return;
        if (touch) return stop();
        begin(ev.clientX, ev.clientY);
      }
      [held.current.x, held.current.y] = [ev.clientX, ev.clientY];
      if (ghost.current) ghost.current.style.translate = `${ev.clientX}px ${ev.clientY}px`;
      speed = ev.clientY < 110 ? -(110 - ev.clientY) / 5 : ev.clientY > innerHeight - 90 ? (ev.clientY - innerHeight + 90) / 5 : 0;
      target = findDrop(ev.clientX, ev.clientY);
      setOver((o) => (o?.stack === target?.stack && o?.at === target?.at ? o : target));
      const copy = ev.ctrlKey || ev.altKey;
      setDrag((d) => (d && d.copy !== copy ? { ...d, copy } : d));
    };
    const stop = () => {
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', stop);
      removeEventListener('keydown', esc, true);
      removeEventListener('touchmove', still);
      setDrag(null);
      setOver(null);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const was = on;
      const to = target;
      stop();
      if (!was) return click(id, ev);
      // После переноса браузер ещё пришлёт click: он не должен снять выделение
      if (to) setPicked(new Set(moveLeaves(ids, to.stack, to.at, ev.ctrlKey || ev.altKey)));
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      stop();
    };
    const still = (ev: TouchEvent) => { if (on) ev.preventDefault(); };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', stop);
    addEventListener('keydown', esc, true);
    addEventListener('touchmove', still, { passive: false });
  }, [click]);

  /* ---------- Действия ---------- */
  const insertAt = () => {
    const id = [...chosen].at(-1);
    for (const s of stacks) {
      const i = s.leaves.findIndex((l) => l.id === id);
      if (i >= 0) return { stack: s.id, at: i + 1 };
    }
    return stacks[0] && { stack: stacks[0].id, at: stacks[0].leaves.length };
  };
  const remove = () => {
    if (!chosen.size) return;
    dropLeaves(chosen);
    toast(t`Убрано: ${pagesWord(chosen.size)}`, { action: { label: t('Вернуть'), run: undoBoard } });
    setPicked(new Set());
  };
  const copy = () => {
    clipboard = stacks.flatMap((s) => s.leaves.filter((l) => chosen.has(l.id)));
    toast(t`Скопировано: ${pagesWord(clipboard.length)}. Нажмите ${keyName('Ctrl+V')}, чтобы вставить после выбранного листа.`);
  };
  const paste = () => {
    const p = insertAt();
    if (p && clipboard.length) setPicked(new Set(pasteLeaves(clipboard, p.stack, p.at)));
  };
  const blank = (stack: string, at: number) => setPicked(new Set(pasteLeaves([{ id: '', source: '', page: 0, turn: 0 }], stack, at)));
  const save = async (list: Stack[], zip: string) => {
    try {
      const out = await runJob(list.length === 1 ? t`Сборка: ${list[0].name}` : t`Сборка документов: ${list.length}`, '/pages', async (c) => {
        const r = [];
        for (const [i, s] of list.entries()) {
          c.progress(i / list.length, s.name);
          r.push({ name: s.name, bytes: await buildStack(s, c.signal), mime: 'application/pdf' });
        }
        return r;
      });
      await saveAll(out, zip);
    } catch (e) {
      toastError(e);
    }
  };
  const toDesk = async (list: Stack[], then?: (f: DeskFile) => void) => {
    try {
      let f: DeskFile | null = null;
      for (const s of list) f = (await stackToDesk(s)).file;
      setPicked(new Set());
      if (then && f) then(f);
      else toast(list.length === 1 ? t`«${list[0].name}» обновлён на столе` : t`Обновлено на столе: ${list.length}`, { kind: 'good' });
    } catch (e) {
      toastError(e);
    }
  };

  const act = useRef({ undo: undoBoard, redo: redoBoard, remove, copy, paste, all: () => setPicked(new Set(order)), none: () => setPicked(new Set()), turn: (d: number) => turnLeaves(chosen, d), any: chosen.size > 0 });
  act.current = { ...act.current, remove, copy, paste, all: () => setPicked(new Set(order)), turn: (d) => turnLeaves(chosen, d), any: chosen.size > 0 };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]') || (e.target as Element).closest?.('input, textarea, select')) return;
      const a = act.current;
      const mod = e.ctrlKey || e.metaKey;
      const run = mod && e.code === 'KeyZ' ? (e.shiftKey ? a.redo : a.undo) : mod && e.code === 'KeyY' ? a.redo : mod && e.code === 'KeyA' ? a.all : mod && e.code === 'KeyV' && clipboard.length ? a.paste
        : a.any && mod && e.code === 'KeyC' ? a.copy : a.any && mod && e.code === 'KeyX' ? () => { a.copy(); a.remove(); } : a.any && (e.key === 'Delete' || e.key === 'Backspace') ? a.remove
        : a.any && e.key === '[' ? () => a.turn(-90) : a.any && e.key === ']' ? () => a.turn(90) : e.key === 'Escape' ? a.none : null;
      if (!run) return;
      e.preventDefault();
      run();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  // Двойного щелчка на телефоне никто не ждёт, поэтому крупный вид есть и в полоске действий
  const single = chosen.size === 1 ? stacks.flatMap((x) => x.leaves).find((l) => chosen.has(l.id) && l.source)?.id : undefined;
  const hidden = files.filter((f) => away.includes(f.id));
  const locked = files.filter((f) => f.kind === 'pdf' && f.locked);
  if (!stacks.length) {
    return (
      <DropZone className="empty mat">
        <Invite title={t('Разложите страницы на столе')} hint={t('Откройте один PDF или сразу несколько. Листы можно переставлять, поворачивать, убирать и перекладывать из одного документа в другой.')} accept=".pdf">
          {hidden.length > 0 && <Button size="big" onClick={() => bringBack(hidden.map((f) => f.id))}>{t`Вернуть на доску: ${hidden.length}`}</Button>}
        </Invite>
        {locked.length > 0 && <p className="note warn" style={{ margin: '0 auto' }}>{t('Закрытые паролем файлы здесь появятся, когда вы введёте пароль на главном столе.')}</p>}
      </DropZone>
    );
  }

  const leafMenu = (l: Leaf, s: Stack, i: number): (MenuItem | null)[] => {
    const ids = chosen.has(l.id) ? chosen : new Set([l.id]);
    const n = ids.size > 1 ? colon('', ids.size) : '';
    return [
      { label: t('Посмотреть крупно'), icon: 'eye', off: !l.source, run: () => setZoom(l.id) }, null,
      { label: t`Повернуть вправо${n}`, icon: 'arrowClockwise', keys: ']', run: () => turnLeaves(ids, 90) },
      { label: t`Повернуть влево${n}`, icon: 'arrowCounter', keys: '[', run: () => turnLeaves(ids, -90) },
      { label: t`Сделать копию${n}`, icon: 'copy', run: () => copyLeaves(ids) },
      { label: t('Вставить чистый лист'), icon: 'filePlus', run: () => blank(s.id, i + 1) },
      { label: t`Вынести в новый документ${n}`, icon: 'arrowUpRight', run: () => setPicked(new Set(moveLeaves(ids, null, 0))) }, null,
      { label: t`Убрать${n}`, icon: 'trash', bad: true, keys: 'Del', run: () => { dropLeaves(ids); setPicked(new Set()); } },
    ];
  };

  return (
    <DropZone className="board mat">
      <div ref={root} onContextMenu={(e) => e.target === e.currentTarget && e.preventDefault()} onPointerDown={(e) => { if (!(e.target as Element).closest('button, .leaf, a, input')) setPicked(new Set()); }}>
        <div ref={bar} className="board-bar">
          <span className="board-sum">{stacks.length} {plural(stacks.length, 'документ', 'документа', 'документов')}, {pagesWord(total)}</span>
          <span className={past.length || future.length ? 'board-back' : 'board-back idle'}>
            <IconButton icon="undo" label={t('Отменить')} keys="Ctrl+Z" disabled={!past.length} onClick={undoBoard} />
            <IconButton icon="redo" label={t('Вернуть||отменённое')} keys="Ctrl+Y" disabled={!future.length} onClick={redoBoard} />
          </span>
          <span className="board-size"><Slider label={t('Размер листов')} min={72} max={300} step={4} value={width} onValue={setWidth} /></span>
          <span className="grow" />
          {stacks.length > 1 && <Button size="small" className="join" icon="stack" aria-label={t('Сложить в один')} onClick={joinStacks}><span>{t('Сложить в один')}</span></Button>}
          {hidden.length > 0 && <Button size="small" onClick={() => bringBack(hidden.map((f) => f.id))}>{t`Вернуть на доску: ${hidden.length}`}</Button>}
          <MoreSources><Button size="small" icon="plus" aria-label={t('Добавить файлы')} onClick={() => void openDialog('.pdf')}><span className="long">{t('Добавить файлы')}</span></Button></MoreSources>
          <span className="last-two">
            {changed.length > 0 && <Button size="small" icon="check" onClick={() => void toDesk(changed)}>{t('Обновить на столе')}</Button>}
            <Button main size="small" icon="download" onClick={() => void save(changed.length ? changed : stacks, t('Страницы.zip'))}>{saveLabel(changed.length < stacks.length ? changed.length : 0)}</Button>
          </span>
        </div>
        {stacks.map((s, k) => (
          <StackRow
            key={s.id} stack={s} first={!k} final={k === stacks.length - 1} sources={sources} width={width} picked={chosen} dragged={drag && !drag.copy ? drag.ids : null} over={over?.stack === s.id ? over.at : -1}
            folded={folded.has(s.id)} onFold={() => setFolded((f) => { const n = new Set(f); if (!n.delete(s.id)) n.add(s.id); return n; })}
            onStart={start} onZoom={setZoom} onMenu={(l, i, e) => { if (!chosen.has(l.id)) setPicked(new Set([l.id])); menu.open(leafMenu(l, s, i))(e); }}
            onPickAll={() => setPicked(new Set(s.leaves.map((l) => l.id)))} onSave={() => void save([s], '')} onDesk={(then) => void toDesk([s], then)} onBlank={() => blank(s.id, s.leaves.length)}
          />
        ))}
        <div className={['newstack', drag && 'on', over && over.stack === null && 'over'].filter(Boolean).join(' ')} data-newstack>
          <p>{t('Перетащите сюда листы, и получится новый документ')}</p>
        </div>
      </div>
      {chosen.size > 0 && !drag && (
        <div className="float-bar" role="toolbar" aria-label={t('Действия с выбранными листами')}>
          <span className="num" data-n={chosen.size}>{t`Выбрано: ${chosen.size}`}</span>
          {single && <IconButton icon="eye" label={t('Посмотреть крупно')} onClick={() => setZoom(single)} />}
          <IconButton icon="arrowCounter" label={t('Повернуть влево')} keys="[" onClick={() => turnLeaves(chosen, -90)} />
          <IconButton icon="arrowClockwise" label={t('Повернуть вправо')} keys="]" onClick={() => turnLeaves(chosen, 90)} />
          <IconButton icon="copy" label={t('Сделать копию')} onClick={() => copyLeaves(chosen)} />
          <IconButton icon="arrowUpRight" label={t('Вынести в новый документ')} onClick={() => setPicked(new Set(moveLeaves(chosen, null, 0)))} />
          <IconButton icon="trash" label={t('Убрать')} keys="Del" onClick={remove} />
          <IconButton icon="x" label={t('Снять выделение')} keys="Esc" onClick={() => setPicked(new Set())} />
        </div>
      )}
      {drag && (
        <div ref={ghost} className="ghost" aria-hidden>
          <canvas />
          <b>{drag.copy ? '+' : ''}{drag.ids.size}</b>
        </div>
      )}
      {menu.node}
      {zoom && <Zoom id={zoom} onGo={setZoom} onClose={() => setZoom(null)} order={order.filter((id) => stacks.some((s) => s.leaves.some((l) => l.id === id && l.source)))} />}
    </DropZone>
  );
}

/** Куда упадут листы: щель между соседями, конец стопки или новый документ */
function findDrop(x: number, y: number): Drop | null {
  const under = document.elementsFromPoint(x, y);
  if (under.some((e) => e.closest('[data-newstack]'))) return { stack: null, at: 0 };
  const row = under.map((e) => e.closest<HTMLElement>('[data-stack]')).find(Boolean);
  if (!row) return null;
  const leaves = [...row.querySelectorAll<HTMLElement>('[data-leaf]')];
  let best: { d: number; at: number } | null = null;
  leaves.forEach((el, i) => {
    const r = el.getBoundingClientRect();
    if (y < r.top - 14 || y > r.bottom + 14) return;
    const mid = r.left + r.width / 2;
    const d = Math.abs(x - mid);
    if (!best || d < best.d) best = { d, at: x < mid ? i : i + 1 };
  });
  return { stack: row.dataset.stack!, at: (best as { at: number } | null)?.at ?? leaves.length };
}

interface RowProps {
  stack: Stack;
  first: boolean;
  final: boolean;
  sources: Record<string, DeskFile>;
  width: number;
  picked: Set<string>;
  dragged: Set<string> | null;
  over: number;
  folded: boolean;
  onFold: () => void;
  onStart: (id: string, e: React.PointerEvent) => void;
  onZoom: (id: string) => void;
  onMenu: (l: Leaf, i: number, e: React.MouseEvent) => void;
  onPickAll: () => void;
  onSave: () => void;
  onDesk: (then?: (f: DeskFile) => void) => void;
  onBlank: () => void;
}

function StackRow({ stack: s, first, final, sources, width, picked, dragged, over, folded, onFold, onStart, onZoom, onMenu, onPickAll, onSave, onDesk, onBlank }: RowProps) {
  const m = useMenu();
  const [name, setName] = useState(false);
  const items: (MenuItem | null)[] = [
    { label: desktop ? t('Сохранить как') : t('Скачать'), icon: 'download', off: !s.leaves.length, run: onSave },
    { label: s.file && fileById(s.file) ? t('Обновить файл на столе') : t('Положить на стол'), icon: 'check', off: !s.leaves.length || !isChanged(s), run: () => onDesk() },
    { label: t('Открыть в редакторе'), icon: 'pencil', off: !s.leaves.length, run: () => (isChanged(s) ? onDesk((f) => go(`/editor/${f.id}`)) : go(`/editor/${s.file}`)) }, null,
    { label: t('Переименовать'), icon: 'textT', run: () => setName(true) },
    { label: t('Выделить все листы'), icon: 'selection', run: onPickAll },
    { label: t('Выделенные перевернуть задом наперёд'), icon: 'arrowUp', off: picked.size < 2, run: () => editStack(s.id, (x) => {
      const mine = x.leaves.filter((l) => picked.has(l.id)).reverse();
      return { ...x, leaves: x.leaves.map((l) => (picked.has(l.id) ? mine.shift()! : l)) };
    }) },
    { label: t('Весь документ в обратном порядке'), icon: 'arrowUp', run: () => editStack(s.id, (x) => ({ ...x, leaves: [...x.leaves].reverse() })) },
    { label: t('Чистый лист в конец'), icon: 'filePlus', run: onBlank },
    { label: t('Чистый лист после каждой страницы'), icon: 'filePlus', run: () => editStack(s.id, (x) => ({ ...x, leaves: x.leaves.flatMap((l) => [l, { id: uid(), source: '', page: 0, turn: 0 }]) })) }, null,
    { label: t('Поднять выше'), icon: 'arrowUp', off: first, run: () => moveStack(s.id, -1) },
    { label: t('Опустить ниже'), icon: 'arrowDown', off: final, run: () => moveStack(s.id, 1) },
    { label: t('Убрать с доски'), icon: 'x', run: () => closeStack(s.id) },
  ];
  return (
    <section className="stackrow" data-stack={s.id}>
      <header onContextMenu={m.open(items)}>
        <IconButton small icon={folded ? 'caretRight' : 'caretDown'} label={folded ? t('Показать листы') : t('Свернуть')} aria-expanded={!folded} onClick={onFold} />
        <h2 onDoubleClick={() => setName(true)}>{s.name}</h2>
        <span className="num">{pagesWord(s.leaves.length)}{isChanged(s) ? t(', изменён') : ''}</span>
        <IconButton small icon="dots" label={t`Действия с документом ${s.name}`} onClick={m.open(items)} />
      </header>
      {!folded && (
        <div className="leaves" style={{ '--w': `${width}px` } as CSSProperties}>
          {s.leaves.map((l, i) => (
            <LeafCard
              key={l.id} leaf={l} index={i} source={sources[l.source]} width={width} picked={picked.has(l.id)} ghosted={!!dragged?.has(l.id)}
              mark={over === i ? 'before' : over === s.leaves.length && i === s.leaves.length - 1 ? 'after' : ''}
              onStart={onStart} onZoom={onZoom} onMenu={onMenu}
            />
          ))}
          {!s.leaves.length && <p className={over >= 0 ? 'void over' : 'void'}>{t('Листов не осталось. Перетащите сюда другие или уберите документ с доски.')}</p>}
        </div>
      )}
      {m.node}
      {name && <NameDialog title={t('Имя документа')} value={s.name} onClose={() => setName(false)} onDone={(v) => editStack(s.id, (x) => ({ ...x, name: /\.pdf$/i.test(v) ? v : `${v}.pdf`, first: x.first || ' ' }))} />}
    </section>
  );
}

const LeafCard = memo(function LeafCard({ leaf: l, index, source, width, picked, ghosted, mark, onStart, onZoom, onMenu }: { leaf: Leaf; index: number; source?: DeskFile; width: number; picked: boolean; ghosted: boolean; mark: string; onStart: RowProps['onStart']; onZoom: RowProps['onZoom']; onMenu: RowProps['onMenu'] }) {
  const { view } = useView(source);
  const p = view?.pages[l.page];
  const side = l.turn % 180 !== 0;
  const ratio = p ? (side ? p.height / p.width : p.width / p.height) : 0.707;
  // Все листы вписаны в клетку одной высоты: альбомные ниже, но не шире
  const w = Math.min(width, width * 1.414 * ratio);
  return (
    <div className={['leaf', picked && 'picked', ghosted && 'ghosted', mark].filter(Boolean).join(' ')} data-leaf={l.id} onContextMenu={(e) => onMenu(l, index, e)}>
      <button
        type="button" className="leaf-hit" aria-pressed={picked} aria-label={t`${l.source ? t`Страница ${l.page + 1}` : t('Чистый лист')}, место ${index + 1}`}
        onPointerDown={(e) => onStart(l.id, e)} onDoubleClick={() => l.source && onZoom(l.id)}
        onKeyDown={(e) => { if (e.key === 'Enter' && l.source) onZoom(l.id); }}
        onClick={(e) => { if (e.detail === 0) onStart(l.id, { button: 0, clientX: 0, clientY: 0, pointerId: -1, pointerType: 'mouse', currentTarget: e.currentTarget } as never); }}
      >
        <span className="sheet" style={{ width: w, aspectRatio: ratio }}>
          {view && p ? <Turned view={view} page={l.page} turn={l.turn} width={w} /> : !l.source && <span className="blank" style={{ fontSize: '0.8125rem' }}>{t('Чистый лист')}</span>}
          {picked && <span className="tick"><Icon name="checkBold" size={12} /></span>}
        </span>
        <span className="num">{index + 1}</span>
      </button>
    </div>
  );
});

function Turned({ view, page, turn, width }: { view: View; page: number; turn: number; width: number }) {
  const p = view.pages[page];
  const side = turn % 180 !== 0;
  const inner = side ? (width * p.width) / p.height : width;
  return (
    <span className="turned" style={{ width: side ? `${(p.width / p.height) * 100}%` : '100%', rotate: `${turn}deg` }}>
      <PageCanvas view={view} page={page} width={inner} />
    </span>
  );
}

function Zoom({ id, order, onGo, onClose }: { id: string; order: string[]; onGo: (id: string) => void; onClose: () => void }) {
  const { stacks, sources } = useBoard();
  const leaf = stacks.flatMap((s) => s.leaves).find((l) => l.id === id);
  const stack = stacks.find((s) => s.leaves.some((l) => l.id === id));
  const { view } = useView(leaf && sources[leaf.source]);
  const i = order.indexOf(id);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && order[i + 1]) onGo(order[i + 1]);
      if (e.key === 'ArrowLeft' && order[i - 1]) onGo(order[i - 1]);
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [i, order, onGo]);
  if (!leaf || !stack) return null;
  const p = view?.pages[leaf.page];
  const side = leaf.turn % 180 !== 0;
  const ratio = p ? (side ? p.height / p.width : p.width / p.height) : 0.707;
  return (
    <Modal wide title={t`${stack.name}, лист ${stack.leaves.indexOf(leaf) + 1}`} onClose={onClose} foot={
      <>
        <IconButton icon="arrowCounter" label={t('Повернуть влево')} onClick={() => turnLeaves(new Set([id]), -90)} />
        <IconButton icon="arrowClockwise" label={t('Повернуть вправо')} onClick={() => turnLeaves(new Set([id]), 90)} />
        <span style={{ flex: 1 }} />
        <Button icon="caretLeft" disabled={i < 1} onClick={() => onGo(order[i - 1])}>{t('Назад')}</Button>
        <Button disabled={i + 1 >= order.length} onClick={() => onGo(order[i + 1])}>{t('Вперёд')}<Icon name="caretRight" /></Button>
      </>
    }>
      <div className="zoom-page mat"><div className="sheet" style={{ aspectRatio: ratio, '--ratio': ratio } as CSSProperties}>{view && p && <Turned view={view} page={leaf.page} turn={leaf.turn} width={820} />}</div></div>
    </Modal>
  );
}
