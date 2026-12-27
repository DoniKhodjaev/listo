import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { LinkObj } from '@/core/ops/bake';
import type { PageLink } from '@/core/outline';
import { openDialog, type DeskFile } from '@/app/desk';
import { DropZone, Invite } from '@/app/DeskView';
import { go } from '@/app/router';
import { toastError } from '@/app/toast';
import type { View } from '@/worker/views';
import { t, texts } from '@/i18n';
import { useFit } from '@/ui/fit';
import { Icon, type IconName } from '@/ui/icons';
import { Button, ColorInput, IconButton, INKS, MARKERS, Menu, useMenu, type MenuItem } from '@/ui/kit';
import { calm, touch } from '@/ui/system';
import { viewNow } from '@/editor/files';
import { FindBar } from '@/editor/FindBar';
import { Opened, useFields, useHits } from '@/editor/opened';
import { reading } from '@/editor/reading';
import { current, print, Saving, Scale, sharedKey, Tabs, toolRoom, typingIn, useShell } from '@/editor/shell';
import { Stage } from '@/editor/Stage';
import { isEdited, redo, showPage, undo, useEditor } from '@/editor/state';
import { useExtras } from './extras';
import { Leaf } from './Leaf';
import { closeCard, dropMarks, marksOf, type Mark } from './marks';
import { pick, pickedText } from './pick';
import { RulerBar, RulerWindows } from './Ruler';
import { dropLaying, finishLaying, stepBack, useRuler } from './measuring';
import { Side } from './Side';
import { rowsOf, toShown, type Spread } from './spread';
import { closeFull, fit, openFull, setLook, setReadTool, turnOf, turnView, useReader, type Look, type ReadTool } from './state';
import '@/editor/editor.css';
import './viewer.css';

const TOOLS: [ReadTool, string, IconName, string][] = texts([
  ['text', 'Курсор', 'cursorText', 'V'], ['hand', 'Рука', 'hand', 'G'], ['highlight', 'Маркер', 'highlighter', 'H'], ['underline', 'Подчеркнуть', 'textU', 'U'], ['strike', 'Зачеркнуть', 'textS', 'S'],
  ['note', 'Заметка', 'note', 'N'], ['pen', 'Перо', 'pen', 'P'], ['measure', 'Измерить', 'ruler', 'M'], ['wipe', 'Ластик', 'eraser', 'D'],
]);

const canvas = () => document.querySelector<HTMLElement>('.rd .canvas');
const view = (id: string) => viewNow(useEditor.getState().docs[id]?.source);

/** Соседний лист, а в развороте соседний разворот */
function leaf(id: string, by: number): void {
  const v = view(id);
  if (!v) return;
  const rows = rowsOf(v.pages, useReader.getState().look.spread, turnOf(id));
  const at = useEditor.getState().at[id] ?? 0;
  const row = rows.findIndex((r) => r.pages.includes(at));
  showPage(id, rows[Math.min(rows.length - 1, Math.max(0, row + by))].pages[0]);
}

/** Что можно поменять в показе. Сам файл остаётся прежним. */
function looks(id: string, look: Look, turned: boolean): (MenuItem | null)[] {
  const spread = (v: Spread, label: string): MenuItem => ({ label, on: look.spread === v, run: () => setLook({ spread: v }) });
  const paper = (v: Look['paper'], label: string): MenuItem => ({ label, on: look.paper === v, run: () => setLook({ paper: v }) });
  return [
    { label: t('По ширине окна'), on: look.fit === 'width', run: () => fit('width') },
    { label: t('Лист целиком'), on: look.fit === 'page', run: () => fit('page') },
    null,
    spread('one', t('По одному листу')),
    spread('two', t('Разворотами')),
    spread('cover', t('Разворотами с обложкой')),
    null,
    paper('white', t('Белая бумага')),
    paper('warm', t('Тёплая бумага')),
    paper('dark', t('Тёмная бумага')),
    null,
    { label: t('Повернуть показ вправо'), icon: 'arrowClockwise', run: () => turnView(id, 90) },
    { label: t('Повернуть показ влево'), icon: 'arrowCounter', run: () => turnView(id, -90) },
    ...(turned ? [{ label: t('Вернуть как было'), icon: 'undo' as const, run: () => useReader.setState((s) => ({ turn: { ...s.turn, [id]: 0 } })) }] : []),
    // На телефоне этой кнопке нет места в строке
    ...(innerWidth <= 560 ? [null, { label: t('На весь экран'), icon: 'cornersOut' as const, run: openFull }] : []),
  ];
}

export default function Viewer({ fileId, page }: { fileId?: string; page?: string }) {
  const tools = useFit(5, toolRoom);
  const shell = useShell('view', t('Просмотр'), fileId, page);
  const { id, file, files, tabs, open } = shell;
  const d = useEditor((s) => (id ? s.docs[id] : undefined));
  const find = useEditor((s) => s.find);
  const tool = useReader((s) => s.tool);
  const look = useReader((s) => s.look);
  const full = useReader((s) => !!s.full);
  const turn = useReader((s) => (id ? s.turn[id] ?? 0 : 0));
  const extras = useExtras(d?.source);
  const marks = useMemo(() => (d ? marksOf(d, extras.notes) : []), [d?.objects, d?.erase, extras.notes]); // eslint-disable-line
  const menu = useMenu();

  useEffect(() => {
    // Масштаб, с которым человек читал в прошлый раз
    const { zoom, pane } = useEditor.getState();
    if (zoom[pane] === null && useReader.getState().look.fit === 'page') fit('page');
    return () => { closeFull(); useReader.setState({ card: null, picked: null, trace: null, tool: 'text' }); };
  }, []);
  useEffect(() => { useReader.setState({ card: null, picked: null, trace: null }); }, [id]);
  // Выбрали мышью в меню — клавиши снова листают документ. У дошедших до кнопки с клавиатуры она остаётся под рукой.
  useEffect(() => { if (!menu.on && document.activeElement?.matches('.rd-tools button:not(:focus-visible)')) canvas()?.focus({ preventScroll: true }); }, [menu.on]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const doc = current();
      if (document.querySelector('dialog[open]') || sharedKey(e, doc, open)) return;
      if (!doc) return;
      const r = useReader.getState();
      const stop = (fn: () => void) => { e.preventDefault(); fn(); };
      if (e.code === 'Escape' && !typingIn(e)) {
        if (r.card) return closeCard();
        if (r.picked) return useReader.setState({ picked: null });
        if (r.full) return closeFull();
        if (useRuler.getState().laying) return dropLaying();
        if (useRuler.getState().known) return useRuler.setState({ known: false });
        if (r.tool !== 'text') return setReadTool('text');
        return useEditor.setState({ find: false, found: null });
      }
      if (typingIn(e)) return;
      const el = canvas();
      const v = view(doc.id);
      if (!el || !v) return;
      const last = v.pages.length - 1;
      if (e.ctrlKey || e.metaKey) {
        if (e.code === 'KeyA') return stop(() => { setReadTool('text'); pick(doc.id, v, { page: 0, spot: 'start' }, { page: last, spot: 'end' }); });
        return;
      }
      if (e.altKey) {
        if (e.code === 'ArrowLeft' && r.back) return stop(goBack);
        return;
      }
      // Пока ставят точки, Enter заканчивает измерение, а Backspace убирает последнюю
      if (useRuler.getState().laying && ['Enter', 'NumpadEnter', 'Backspace'].includes(e.code)) return stop(() => (e.code === 'Backspace' ? stepBack() : finishLaying()));
      if ((e.code === 'Delete' || e.code === 'Backspace') && r.card) return stop(() => {
        const list = marksOf(doc, extras.notes).filter((m) => m.key === r.card!.key);
        dropMarks(doc.id, list);
      });
      const inside = el.contains(document.activeElement);
      const by = (n: number) => el.scrollBy(0, n);
      const screen = el.clientHeight - 60;
      const sheets = r.full || el.scrollWidth <= el.clientWidth + 1;
      switch (e.code) {
        case 'PageDown': return stop(() => (r.full ? leaf(doc.id, 1) : by(screen)));
        case 'PageUp': return stop(() => (r.full ? leaf(doc.id, -1) : by(-screen)));
        case 'Home': return stop(() => showPage(doc.id, 0));
        case 'End': return stop(() => (r.full ? showPage(doc.id, last) : by(el.scrollHeight)));
        case 'ArrowRight': return sheets ? stop(() => leaf(doc.id, 1)) : undefined;
        case 'ArrowLeft': return sheets ? stop(() => leaf(doc.id, -1)) : undefined;
        case 'ArrowDown': return r.full ? stop(() => leaf(doc.id, 1)) : inside ? undefined : stop(() => by(60));
        case 'ArrowUp': return r.full ? stop(() => leaf(doc.id, -1)) : inside ? undefined : stop(() => by(-60));
        case 'KeyF': return e.shiftKey ? undefined : stop(r.full ? closeFull : openFull);
      }
      const t = !e.shiftKey && !r.full && TOOLS.find((x) => `Key${x[3]}` === e.code);
      if (t) setReadTool(t[0]);
    };
    const copy = (e: ClipboardEvent) => {
      const text = pickedText();
      if (!text || typingIn(e) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', text);
    };
    const left = () => { if (!document.fullscreenElement) closeFull(); };
    addEventListener('keydown', key);
    addEventListener('copy', copy);
    document.addEventListener('fullscreenchange', left);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('copy', copy);
      document.removeEventListener('fullscreenchange', left);
    };
  }, [open, extras.notes]);

  const pdfs = files.filter((f) => f.kind === 'pdf');
  if (!tabs.length && !id) {
    return (
      <DropZone className="empty mat" onFiles={(f) => open(f)}>
        {pdfs.length ? <Invite title={t('Какой документ открыть?')} files={pdfs} onFiles={(f) => open(f)} />
          : <Invite title={t('Откройте документ')} hint={t('Читайте, выделяйте маркером, оставляйте заметки. Файл остаётся на вашем устройстве.')} onFiles={(f) => open(f)} />}
      </DropZone>
    );
  }
  const v = viewNow(d?.source);
  const edited = !!d && isEdited(d);
  return (
    <DropZone className={['ed rd', `paper-${look.paper}`, full && 'full'].filter(Boolean).join(' ')} onFiles={(f) => open(f)}>
      <Tabs {...shell} side={look.open} onSide={() => setLook({ open: !look.open })}>
        <IconButton icon="magnifier" label={t('Найти в документе')} keys="Ctrl F" pressed={find} onClick={() => useEditor.setState({ find: !find, found: null })} />
        <IconButton icon="printer" className="wide-only" label={t('Напечатать')} keys="Ctrl P" disabled={!d} onClick={() => id && void print(id).catch(toastError)} />
        <IconButton icon="cornersOut" className="to-full" label={t('На весь экран')} keys="F" disabled={!d} onClick={openFull} />
      </Tabs>
      <div ref={tools} className="ed-tools rd-tools" role="toolbar" aria-label={t('Инструменты просмотра')} onPointerUp={(e) => { if (e.pointerType === 'mouse' && (e.target as Element).closest('.ed-tool')) requestAnimationFrame(() => canvas()?.focus({ preventScroll: true })); }}>
        {id && v && <PageField key={id} id={id} count={v.pages.length} />}
        <div className="rd-kit">
          <div className="ed-set">
            {TOOLS.map(([k, title, icon, letter]) => <button key={k} type="button" className={k === 'hand' ? 'ed-tool wide-only' : 'ed-tool'} aria-pressed={tool === k} data-tip={`${title} (${letter})`} aria-label={title} onClick={() => setReadTool(k)}><Icon name={icon} size={20} /><span>{title}</span></button>)}
          </div>
          <IconButton icon="undo" label={t('Отменить')} keys="Ctrl Z" disabled={!d?.past.length} onClick={() => id && undo(id)} />
          <IconButton icon="redo" label={t('Вернуть||отменённое')} keys="Ctrl Y" disabled={!d?.future.length} onClick={() => id && redo(id)} />
        </div>
        <Scale fit={look.fit === 'page' ? 'page' : null} label={look.fit === 'page' ? t('Лист целиком') : undefined} />
        <IconButton icon="bookOpen" label={t('Вид||показа')} disabled={!d} onClick={(e) => id && menu.open(looks(id, look, turn > 0))(e)} />
        <Button className="to-edit" icon="pencil" disabled={!id} aria-label={t('Редактировать')} onClick={() => go(`/editor/${id}`)}><span>{t('Редактировать')}</span></Button>
        <Saving id={id} off={!d} quiet={!edited} />
      </div>
      <div className="rd-body">
        {look.open && !full && (d && v ? <Side doc={d} view={v} extras={extras} marks={marks} /> : <aside className="side" />)}
        {look.open && !full && <button type="button" className="side-veil" aria-label={t('Закрыть панель')} onClick={() => setLook({ open: false })} />}
        <section className="pane" aria-label={files.find((f) => f.id === id)?.name ?? t('Документ не выбран')}>
          {find && !full && file && (v || !(file.locked || file.broken)) && <FindBar key={file.id} doc={file.id} view={v} plain />}
          {id ? <Opened key={id} id={id}>{(v, source) => <Reading id={id} view={v} source={source} marks={marks} links={extras.links} />}</Opened> : (
            <div className="pane-pick mat">
              <h2>{t('Какой документ открыть?')}</h2>
              <Button main icon="folder" onClick={() => void openDialog('.pdf', true).then((f) => open(f), toastError)}>{t('Выбрать файлы')}</Button>
            </div>
          )}
        </section>
      </div>
      {menu.node}
    </DropZone>
  );
}

const NO_LINKS: PageLink[] = [];
const NO_MARKS: Mark[] = [];
/** Разложить по листам. Списки листов, на которых ничего не поменялось, остаются теми же: их не перерисовываем. */
function byPage<T extends { page: number }>(list: T[]): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const x of list) m.set(x.page, [...(m.get(x.page) ?? []), x]);
  return m;
}

/** Двойное касание приближает лист, если не занято другим: инструментом или заметкой, которую открыло первое касание */
const closer = () => {
  const { tool, card, full } = useReader.getState();
  return (tool === 'text' || tool === 'hand') && !card && !full;
};

function Reading({ id, view, source, marks, links }: { id: string; view: View; source: DeskFile; marks: Mark[]; links: PageLink[] }) {
  const pane = useEditor((s) => s.pane);
  const objects = useEditor((s) => s.docs[id]?.objects);
  const look = useReader((s) => s.look);
  const tool = useReader((s) => s.tool);
  const full = useReader((s) => !!s.full);
  const turn = useReader((s) => s.turn[id] ?? 0);
  const fields = useFields(view, source);
  const found = useHits(id);
  const [spot, setSpot] = useState<{ x: number; y: number; items: (MenuItem | null)[] } | null>(null);
  const small = innerWidth <= 560;
  const rows = useMemo(() => rowsOf(view.pages, look.spread, turn), [view, look.spread, turn]);
  const onPage = useMemo(() => byPage(marks), [marks]);
  // Ссылки, поставленные в редакторе, работают и до сохранения
  const jumps = useMemo(() => byPage([...links, ...(objects ?? []).filter((o): o is LinkObj => o.kind === 'link' && (!!o.url || o.target !== undefined)).map((o): PageLink => ({ page: o.page, box: o, ...(o.target !== undefined ? { target: o.target } : { url: o.url }) }))]), [links, objects]);
  const onMoved = useCallback(() => reading(id), [id]);
  const depth = useCallback((p: number, x: number, y: number) => toShown([x, y], view.pages[p], turn)[1], [view, turn]);
  const onSpace = useCallback((back: boolean) => {
    const el = canvas();
    if (useReader.getState().full) leaf(id, back ? -1 : 1);
    else el?.scrollBy({ top: (el.clientHeight - 60) * (back ? -1 : 1), behavior: calm() ? 'instant' : 'smooth' });
  }, [id]);
  return (
    <>
      <Stage
        doc={id} pane={pane} rows={rows} pad={small ? 10 : 24} gap={small ? 12 : 26} slides={full} hand={tool === 'hand' && !full} onSpace={onSpace} closer={closer} onMoved={onMoved} depth={depth}
        aria-label={t`Страницы: ${source.name}`}
        onContextMenu={(e) => {
          if ((e.target as Element).closest('input, textarea, select, .nc')) return;
          e.preventDefault();
          if ((e.nativeEvent as PointerEvent).pointerType === 'touch') return;
          // Как в чертёжных программах: правая кнопка заканчивает линию
          if (useRuler.getState().laying) return finishLaying();
          const words = pickedText();
          setSpot({ x: e.clientX, y: e.clientY, items: [...(words ? [{ label: t('Скопировать текст'), icon: 'copy' as const, keys: 'Ctrl C', run: () => void navigator.clipboard.writeText(words).catch(toastError) }, null] : []), ...looks(id, look, turn > 0)] });
        }}
      >
        {(i, z, near) => <Leaf key={i} doc={id} index={i} view={view} z={z} near={near} turn={turn} fields={fields} {...found(i)} links={jumps.get(i) ?? NO_LINKS} marks={onPage.get(i) ?? NO_MARKS} />}
      </Stage>
      {!full && <Palette doc={id} view={view} />}
      <RulerWindows />
      <Back id={id} />
      {full ? <FullBar id={id} count={view.pages.length} /> : <span className="rd-at num" aria-hidden="true"><Now id={id} /> / {view.pages.length}</span>}
      {spot && <Menu at={spot} items={spot.items} onClose={() => setSpot(null)} />}
    </>
  );
}

const Now = ({ id }: { id: string }) => <>{(useEditor((s) => s.at[id]) ?? 0) + 1}</>;

/** Номер листа: виден, меняется при прокрутке, и его можно напечатать */
function PageField({ id, count }: { id: string; count: number }) {
  const at = useEditor((s) => s.at[id] ?? 0);
  const [text, setText] = useState<string | null>(null);
  const set = () => {
    const n = parseInt(text ?? '', 10);
    if (n) showPage(id, Math.min(count, Math.max(1, n)) - 1);
    setText(null);
  };
  return (
    <span className="rd-nav">
      <IconButton icon="caretUp" label={t('Предыдущий лист')} keys="←" disabled={!at} onClick={() => leaf(id, -1)} />
      <input
        className="inp num" inputMode="numeric" aria-label={t('Номер листа')} value={text ?? at + 1} style={{ '--n': String(count).length } as CSSProperties}
        onFocus={(e) => { setText(String(at + 1)); const el = e.currentTarget; requestAnimationFrame(() => el.select()); }} onChange={(e) => setText(e.target.value.replace(/\D/g, ''))} onBlur={() => setText(null)}
        onKeyDown={(e) => { if (e.key === 'Enter') { set(); canvas()?.focus({ preventScroll: true }); } if (e.key === 'Escape') canvas()?.focus({ preventScroll: true }); }}
      />
      <span className="num">{t`из ${count}`}</span>
      <IconButton icon="caretDown" label={t('Следующий лист')} keys="→" disabled={at >= count - 1} onClick={() => leaf(id, 1)} />
    </span>
  );
}

const WIDTHS: [number, string][] = texts([[1, 'Тонкое перо'], [1.6, 'Среднее перо'], [3.2, 'Толстое перо'], [6, 'Очень толстое перо']]);

/** Настройки инструмента, который в руке */
function Palette({ doc, view }: { doc: string; view: View }) {
  const tool = useReader((s) => s.tool);
  const look = useReader((s) => s.look);
  if (tool === 'text' || tool === 'hand') return null;
  if (tool === 'measure') return <div className="bar-pop palette measuring" role="toolbar" aria-label={t('Измерить')}><RulerBar doc={doc} view={view} /></div>;
  return (
    <div className="bar-pop palette" role="toolbar" aria-label={TOOLS.find((x) => x[0] === tool)![1]}>
      {tool === 'highlight' && <ColorInput label={t('Цвет маркера')} colors={MARKERS} value={look.marker} onValue={(marker) => setLook({ marker })} />}
      {(tool === 'underline' || tool === 'strike') && <ColorInput label={t('Цвет линии')} colors={INKS} value={look.line} onValue={(line) => setLook({ line })} />}
      {tool === 'note' && <><ColorInput label={t('Цвет заметки')} colors={MARKERS} value={look.note} onValue={(note) => setLook({ note })} /><span>{t('Нажмите на лист там, где нужна заметка')}</span></>}
      {tool === 'pen' && (
        <>
          <ColorInput label={t('Цвет пера')} colors={INKS} value={look.pen.color} onValue={(color) => setLook({ pen: { ...look.pen, color } })} />
          <span className="nibs" role="radiogroup" aria-label={t('Толщина')}>
            {WIDTHS.map(([w, title]) => <button key={w} type="button" role="radio" aria-checked={look.pen.width === w} aria-label={title} data-tip={title} onClick={() => setLook({ pen: { ...look.pen, width: w } })}><i style={{ width: 4 + w * 2, height: 4 + w * 2 }} /></button>)}
          </span>
        </>
      )}
      {tool === 'wipe' && <span>{t('Проведите по пометке, и она исчезнет')}</span>}
      <IconButton small icon="x" label={t('Убрать инструмент')} keys="Esc" onClick={() => setReadTool('text')} />
    </div>
  );
}

function goBack(): void {
  const { back } = useReader.getState();
  if (!back) return;
  useReader.setState({ back: null });
  showPage(back.doc, back.place.page, undefined, { dy: back.place.dy });
}

/** После прыжка по ссылке: одной кнопкой обратно, туда, где читали */
function Back({ id }: { id: string }) {
  const back = useReader((s) => (s.back?.doc === id ? s.back : null));
  useEffect(() => {
    if (!back) return;
    const timer = setTimeout(() => useReader.setState((s) => (s.back === back ? { back: null } : s)), 20_000);
    return () => clearTimeout(timer);
  }, [back]);
  if (!back) return null;
  return <Button className="rd-back" icon="undo" onClick={goBack}>{t`Вернуться на лист ${back.place.page + 1}`}</Button>;
}

/** На весь экран: мышью листают щелчком. Пальцем, как в читалках: у правого края вперёд, у левого назад, а посередине касание показывает и прячет кнопки. */
function FullBar({ id, count }: { id: string; count: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    let timer = 0;
    let finger = touch;
    let on = true;
    const show = (v: boolean) => {
      setQuiet(!(on = v));
      clearTimeout(timer);
      // Пальцу до кнопки тянуться дольше, чем мыши
      if (v) timer = window.setTimeout(() => show(false), finger ? 4000 : 2200);
    };
    // На касание полоса отвечает только щелчком. Проявись она раньше, Safari на iPhone решит, что касание было ради неё, и щелчка не пришлёт
    const move = (e: PointerEvent) => {
      finger = e.pointerType !== 'mouse';
      if (!finger) show(true);
    };
    const tap = (e: MouseEvent) => {
      const at = e.target as Element;
      if (at.closest('.full-bar')) return show(true);
      if (!at.closest('.canvas') || at.closest('a, button')) return;
      const r = ref.current!.getBoundingClientRect();
      const side = e.clientX / innerWidth;
      if (!finger) leaf(id, 1);
      else if (e.clientY > r.top - 12 && e.clientX > r.left - 12 && e.clientX < r.right + 12) show(true);
      else if (side > 0.7) leaf(id, 1);
      else if (side < 0.3) leaf(id, -1);
      else show(!on);
    };
    show(true);
    addEventListener('pointermove', move);
    addEventListener('pointerdown', move);
    addEventListener('click', tap);
    return () => {
      clearTimeout(timer);
      removeEventListener('pointermove', move);
      removeEventListener('pointerdown', move);
      removeEventListener('click', tap);
    };
  }, [id]);
  return (
    <div ref={ref} className={quiet ? 'full-bar quiet' : 'full-bar'} role="toolbar" aria-label={t('Показ')}>
      <IconButton icon="caretLeft" label={t('Предыдущий лист')} keys="←" onClick={() => leaf(id, -1)} />
      <span className="num"><Now id={id} /> / {count}</span>
      <IconButton icon="caretRight" label={t('Следующий лист')} keys="→" onClick={() => leaf(id, 1)} />
      <IconButton icon="cornersIn" label={t('Выйти из полного экрана')} keys="Esc" onClick={closeFull} />
    </div>
  );
}

