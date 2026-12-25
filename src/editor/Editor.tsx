import { useCallback, useEffect, useRef, useState } from 'react';
import { addFiles, fileById, kindOf, openDialog, useDesk, type DeskFile } from '@/app/desk';
import { DropZone, FileSheet, Invite } from '@/app/DeskView';
import { desktop } from '@/app/desktop';
import { printPdf } from '@/app/print';
import { go } from '@/app/router';
import { otherWays } from '@/app/Sources';
import { toast, toastError } from '@/app/toast';
import { t, texts } from '@/i18n';
import { Icon, type IconName } from '@/ui/icons';
import { Button, IconButton, Menu, Modal, useMenu, type MenuItem } from '@/ui/kit';
import { dropPictures, newText, type CutText } from './actions';
import { closeTab, openAny, result, save, settle, sweepDrafts, viewNow } from './files';
import { shift, type Point } from './geometry';
import { Inspector } from './Inspector';
import { copyObjects, duplicate, isOurs, objectMenu, pageMenu, pasteObjects } from './menus';
import { Pane } from './Pane';
import { change, docOf, edit, endTyping, isDirty, isEdited, redo, remove, reorder, select, setTool, setZoom, showPage, undo, useEditor, type Order, type Tool } from './state';
import { Thumbs } from './Thumbs';
import { pickAll } from './words';
import './editor.css';

const TOOLS: [Tool, string, IconName, string][] = texts([
  ['select', 'Выбрать', 'cursor', 'V'], ['edit', 'Править', 'pencil', 'E'], ['text', 'Текст', 'textT', 'T'], ['sign', 'Подпись', 'signature', 'S'], ['stamp', 'Печать', 'stamp', 'B'],
  ['image', 'Картинка', 'image', 'I'], ['cut', 'Вырезать', 'scissors', 'X'], ['mark', 'Пометка', 'highlighter', 'H'], ['pen', 'Перо', 'pen', 'P'], ['shape', 'Фигуры', 'shapes', 'R'],
  ['hide', 'Закрасить', 'eraser', 'K'], ['note', 'Заметка', 'note', 'N'], ['link', 'Ссылка', 'link', 'L'], ['field', 'Поле', 'textbox', 'F'],
]);
const choose = (t: Tool) => {
  const s = useEditor.getState();
  const id = s.panes[s.pane];
  setTool(t);
  if (id && t !== 'select') select(id, []);
};

const current = () => {
  const s = useEditor.getState();
  return docOf(s.panes[s.pane]);
};

/** Открыть документ в половине. Если он уже виден в другой, переходим туда. */
function show(id: string, pane = useEditor.getState().pane): void {
  useEditor.setState((s) => {
    const tabs = s.tabs.includes(id) ? s.tabs : [...s.tabs, id];
    const seen = s.panes.indexOf(id);
    if (seen >= 0) return { tabs, pane: seen, found: null };
    return { tabs, pane, found: null, panes: s.panes.map((p, i) => (i === pane ? id : p)) };
  });
}

/** Середина видимой части листа: туда ложится всё, что пришло из буфера */
function sight(doc: string, page: number): Point {
  const slot = document.querySelector<HTMLElement>(`.page-slot[data-doc="${doc}"][data-page="${page}"]`);
  const box = slot?.closest<HTMLElement>('.canvas');
  if (!slot || !box) return [200, 200];
  const [a, b, z] = [slot.getBoundingClientRect(), box.getBoundingClientRect(), Number(box.dataset.z)];
  const mid = (p0: number, p1: number, w0: number, w1: number) => (Math.max(p0, w0) + Math.min(p1, w1)) / 2 - p0;
  return [mid(a.left, a.right, b.left, b.right) / z, mid(a.top, a.bottom, b.top, b.bottom) / z];
}

async function print(id: string): Promise<void> {
  const d = docOf(id);
  if (d) await printPdf(await result(d, true));
}

const busyElsewhere = (e: Event) => !!document.querySelector('dialog[open]') || !!(e.target as Element | null)?.closest?.('input, textarea, select');

export default function Editor({ fileId, page }: { fileId?: string; page?: string }) {
  const { docs, tabs, panes, pane, tool, zoom, real, thumbs, find } = useEditor();
  const files = useDesk((s) => s.files);
  const ready = useDesk((s) => s.ready);
  const id = panes[pane];
  const d = docOf(id);
  const file = files.find((f) => f.id === id);
  const menu = useMenu();
  const [spot, setSpot] = useState<{ x: number; y: number; items: (MenuItem | null)[] } | null>(null);
  const [text, setText] = useState<CutText | null>(null);
  const had = useRef(false);

  const open = useCallback((list: DeskFile[], at?: number) => {
    void (async () => {
      for (const f of list) await openAny(f).then((x) => { if (x) show(x, at); }, toastError);
    })();
  }, []);

  useEffect(() => { if (ready) void sweepDrafts(); }, [ready]);
  useEffect(() => {
    const f = fileId && useDesk.getState().files.find((x) => x.id === fileId);
    if (!f) return;
    open([f]);
    if (page) showPage(f.id, Math.max(0, +page - 1 || 0));
  }, [fileId, page, ready, open]);
  // На столе один документ: спрашивать, какой открыть, незачем
  const bare = useRef(!fileId);
  useEffect(() => {
    if (!ready || !bare.current) return;
    bare.current = false;
    const all = useDesk.getState().files;
    if (all.length === 1 && all[0].kind === 'pdf' && !useEditor.getState().tabs.length) open(all);
  }, [ready, open]);
  // Адрес показывает документ перед глазами: ссылку можно обновить или отправить в закладки
  useEffect(() => {
    if (id || had.current) location.replace(id ? `#/editor/${id}` : '#/editor');
    had.current = !!id;
  }, [id]);
  useEffect(() => () => { endTyping(); void settle(); }, []);
  useEffect(() => { document.title = t`${file?.name ?? t('Редактор')} — Оттиск`; }, [file?.name]);
  // Файл убрали со стола: вкладке показывать больше нечего
  useEffect(() => { if (ready) for (const t of tabs) if (!files.some((f) => f.id === t)) void closeTab(t); }, [files, tabs, ready]);

  const native = !!desktop && !!file?.path;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const s = useEditor.getState();
      const doc = current();
      if (!doc || document.querySelector('dialog[open]')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const stop = (fn: () => void) => { e.preventDefault(); fn(); };
      if (ctrl && e.code === 'KeyS') return stop(() => { endTyping(); void save(doc.id, desktop && fileById(doc.id)?.path && !e.shiftKey ? 'path' : 'download'); });
      if (ctrl && e.code === 'KeyP') return stop(() => { endTyping(); void print(doc.id).catch(toastError); });
      if (ctrl && e.code === 'KeyF') return stop(() => useEditor.setState({ find: true }));
      if (ctrl && e.code === 'KeyO') return stop(() => void openDialog().then((f) => open(f), toastError));
      if ((e.target as Element).closest?.('input, textarea, select')) return;
      const mine = doc.objects.filter((o) => doc.selected.includes(o.id));
      if (ctrl) {
        if (e.code === 'KeyZ') return stop(() => (e.shiftKey ? redo : undo)(doc.id));
        if (e.code === 'KeyY') return stop(() => redo(doc.id));
        if (e.code === 'KeyD') return stop(() => duplicate(doc.id));
        if (e.code === 'KeyA') return stop(() => {
          const at = s.at[doc.id] ?? 0;
          const here = doc.objects.filter((o) => o.page === at && !o.locked && !o.hidden);
          if (here.length) return select(doc.id, here.map((o) => o.id));
          void viewNow(doc.source)?.lines(at).then((l) => l.length && useEditor.setState({ tool: 'select', picked: { doc: doc.id, ...pickAll(l, at) } }));
        });
        if (e.code === 'Equal' || e.code === 'Minus') return stop(() => setZoom(s.pane, s.real[s.pane] * (e.code === 'Equal' ? 1.2 : 1 / 1.2)));
        if (e.code === 'Digit0') return stop(() => setZoom(s.pane, null));
        return;
      }
      if (e.code === 'Escape') {
        if (s.crop) return useEditor.setState({ crop: null });
        if (s.placing || s.tool !== 'select') return choose('select');
        if (s.picked) return useEditor.setState({ picked: null });
        if (doc.selected.length) return select(doc.id, []);
        return useEditor.setState({ find: false, found: null });
      }
      if (e.code === 'Enter' && s.crop) return stop(() => useEditor.setState({ crop: null }));
      if (e.code === 'Enter' && mine.length === 1 && mine[0].kind === 'text') return stop(() => useEditor.setState({ editing: mine[0].id }));
      if ((e.code === 'Delete' || e.code === 'Backspace') && mine.length) return stop(() => remove(doc.id, doc.selected));
      if ((e.code === 'BracketLeft' || e.code === 'BracketRight') && mine.length) {
        const up = e.code === 'BracketRight';
        return stop(() => reorder(doc.id, doc.selected, (e.shiftKey ? (up ? 'front' : 'back') : up ? 'up' : 'down') as Order));
      }
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
      if (step && mine.length) return stop(() => edit(doc.id, doc.selected, (o) => (o.locked ? o : shift(o, step[0] * (e.shiftKey ? 10 : 1), step[1] * (e.shiftKey ? 10 : 1))), 'nudge'));
      const t = !e.altKey && !e.shiftKey && TOOLS.find((x) => `Key${x[3]}` === e.code);
      if (t) choose(t[0]);
    };
    const copy = (e: ClipboardEvent) => {
      const doc = current();
      if (!doc || busyElsewhere(e) || !getSelection()?.isCollapsed) return;
      const { picked } = useEditor.getState();
      const words = picked?.text ?? copyObjects(doc.id);
      if (!words) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', words);
      if (e.type === 'cut' && !picked) remove(doc.id, doc.selected);
    };
    const paste = (e: ClipboardEvent) => {
      const doc = current();
      if (!doc || busyElsewhere(e) || !e.clipboardData) return;
      const s = useEditor.getState();
      const at = s.at[doc.id] ?? 0;
      const got = [...e.clipboardData.files];
      const words = e.clipboardData.getData('text/plain');
      if (isOurs(words) || (!got.length && !words && s.clipboard.length)) pasteObjects(doc.id, at);
      else if (got.length && got.every((f) => kindOf(f.name) === 'image')) dropPictures(doc.id, at, got, sight(doc.id, at)).catch(toastError);
      else if (got.length) void addFiles(got).then((f) => open(f));
      else if (words.trim()) {
        const [x, y] = sight(doc.id, at);
        const w = viewNow(doc.source)?.pages[at].width ?? 595;
        const wide = Math.min(w * 0.6, 360);
        void newText(doc.id, at, [Math.max(12, x - wide / 2), y], { text: words.trim(), width: wide }).then(() => setTool('select'));
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    addEventListener('keydown', key);
    addEventListener('copy', copy);
    addEventListener('cut', copy);
    addEventListener('paste', paste, true);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('copy', copy);
      removeEventListener('cut', copy);
      removeEventListener('paste', paste, true);
    };
  }, [open]);

  const onMenu = useCallback((e: React.MouseEvent, object: string | null, at: number, point: Point) => {
    const s = useEditor.getState();
    const doc = s.panes[s.pane]!;
    const paste: MenuItem = { label: t('Вставить сюда'), icon: 'clipboard', keys: 'Ctrl V', off: !s.clipboard.length, run: () => pasteObjects(doc, at, point) };
    setSpot({ x: e.clientX, y: e.clientY, items: object ? objectMenu(doc) : [paste, null, ...pageMenu(doc, at, viewNow(docOf(doc)?.source)?.pages.length ?? 1)] });
  }, []);

  const pdfs = files.filter((f) => f.kind === 'pdf');
  if (!tabs.length && !id) {
    return (
      <DropZone className="desk mat bare" onFiles={(f) => open(f)}>
        {pdfs.length ? (
          <div>
            <div className="bench-bar"><h1>{t('Какой документ открыть?')}</h1></div>
            <div className="sheets">{pdfs.map((f) => <FileSheet key={f.id} file={f} onPick={() => open([f])} />)}</div>
          </div>
        ) : <Invite title={t('Положите документ на стол')} hint={t('Подпишите его, поставьте печать, поправьте текст или вырежьте нужное.')} onFiles={(f) => open(f)} />}
      </DropZone>
    );
  }
  const split = panes.length > 1;
  const reset = () => {
    const before = d!.past[0];
    change(id!, () => ({ source: before?.source ?? d!.source, objects: [], erase: {}, values: {}, selected: [] }));
    toast(t('Правки убраны'), { action: { label: t('Вернуть'), run: () => undo(id!) } });
  };
  return (
    <DropZone className="ed" onFiles={(f) => open(f)}>
      <div className="ed-tabs">
        <IconButton icon="sidebar" label={thumbs ? t('Спрятать листы') : t('Показать листы')} pressed={thumbs} onClick={() => useEditor.setState({ thumbs: !thumbs })} />
        <div className="ed-list" role="tablist" aria-label={t('Открытые документы')}>
          {tabs.map((tab) => (
            <span key={tab} className={panes.includes(tab) ? 'ed-tab on' : 'ed-tab'} onAuxClick={(e) => { if (e.button === 1) void closeTab(tab); }}>
              <button type="button" role="tab" aria-selected={tab === id} onClick={() => show(tab)}>{docs[tab] && isDirty(docs[tab]) && <i aria-label={t('Есть правки')} />}{files.find((f) => f.id === tab)?.name ?? t('Документ')}</button>
              <IconButton small icon="x" label={t('Закрыть документ')} onClick={() => void closeTab(tab)} />
            </span>
          ))}
        </div>
        <IconButton icon="plus" label={t('Открыть ещё документ')} onClick={menu.open([{ label: t('Выбрать файлы'), icon: 'folder', keys: 'Ctrl O', run: () => void openDialog().then((f) => open(f), toastError) }, ...otherWays((f) => open(f)), ...pdfs.filter((f) => !tabs.includes(f.id)).map((f): MenuItem => ({ label: f.name, icon: 'file', run: () => open([f]) }))])} />
        <span className="grow" />
        <IconButton icon="magnifier" label={t('Найти в документе')} keys="Ctrl F" pressed={find} onClick={() => useEditor.setState({ find: !find, found: null })} />
        <IconButton icon="splitH" label={split ? t('Оставить один документ') : t('Два документа рядом')} pressed={split} onClick={() => useEditor.setState({ pane: 0, panes: split ? [id] : [id, tabs.find((t) => t !== id) ?? null] })} />
      </div>
      <div className="ed-tools" role="toolbar" aria-label={t('Инструменты редактора')}>
        <div className="ed-set">
          {TOOLS.map(([t, title, icon, k]) => <button key={t} type="button" className="ed-tool" aria-pressed={tool === t} data-tip={`${title} (${k})`} aria-label={title} onClick={() => choose(t)}><Icon name={icon} size={20} /><span>{title}</span></button>)}
        </div>
        <IconButton icon="undo" label={t('Отменить')} keys="Ctrl Z" disabled={!d?.past.length} onClick={() => id && undo(id)} />
        <IconButton icon="redo" label={t('Вернуть||отменённое')} keys="Ctrl Y" disabled={!d?.future.length} onClick={() => id && redo(id)} />
        <span className="ed-scale">
          <IconButton icon="minus" label={t('Мельче')} keys="Ctrl −" onClick={() => setZoom(pane, real[pane] / 1.2)} />
          <button type="button" className="ed-zoom num" data-tip={t('Вписать по ширине')} onClick={() => setZoom(pane, null)} aria-pressed={zoom[pane] === null}>{Math.round((real[pane] / (96 / 72)) * 100)} %</button>
          <IconButton icon="plus" label={t('Крупнее')} keys="Ctrl +" onClick={() => setZoom(pane, real[pane] * 1.2)} />
        </span>
        <Button main icon={native ? 'floppy' : 'download'} disabled={!d} onClick={() => id && void save(id, native ? 'path' : 'download')}>{native ? t('Сохранить') : t('Скачать PDF')}</Button>
        <IconButton icon="caretDown" label={t('Другие способы сохранить')} disabled={!d} onClick={menu.open([
          ...(native ? [{ label: t('Сохранить как'), icon: 'floppy' as const, keys: 'Ctrl Shift S', run: () => void save(id!, 'download') }] : []),
          { label: t('Скачать, впечатав пометки и поля'), icon: 'stamp', run: () => void save(id!, 'flat') },
          { label: t('Положить копию на стол'), icon: 'copy', run: () => void save(id!, 'copy') },
          { label: t('Напечатать'), icon: 'printer', keys: 'Ctrl P', run: () => void print(id!).catch(toastError) },
          null,
          { label: t('Разложить листы на столе'), icon: 'selection', run: () => go(`/pages/${id}`) },
          { label: t('Убрать все правки'), icon: 'undo', bad: true, off: !d || !(isEdited(d) || d.past.length), run: reset },
        ])} />
      </div>
      <div className={['ed-body', split && 'split', thumbs && 'wide'].filter(Boolean).join(' ')}>
        {thumbs && (d ? <Thumbs key={d.id} doc={d} /> : <div className="thumbs mat" />)}
        {panes.map((_, i) => <Pane key={i} index={i} onMenu={onMenu} onText={setText} onOpen={show} />)}
        {d ? <Inspector doc={d} /> : <aside className="insp" />}
      </div>
      {menu.node}
      {spot && <Menu at={spot} items={spot.items} onClose={() => setSpot(null)} />}
      {text && (
        <Modal title={t('Текст из выделенного')} onClose={() => setText(null)} foot={(
          <>
            <Button icon="copy" onClick={() => { void navigator.clipboard.writeText(text.text).then(() => toast(t('Текст скопирован'), { kind: 'good' }), toastError); setText(null); }}>{t('Скопировать')}</Button>
            <Button main onClick={() => { void newText(text.doc, text.page, [text.box.x, text.box.y], { text: text.text, width: Math.max(60, text.box.w) }); setText(null); setTool('select'); }}>{t('Поставить на страницу')}</Button>
          </>
        )}><textarea className="inp" rows={10} aria-label={t('Текст')} value={text.text} onChange={(e) => setText({ ...text, text: e.target.value })} /></Modal>
      )}
    </DropZone>
  );
}
