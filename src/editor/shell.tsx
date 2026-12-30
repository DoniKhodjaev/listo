import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { fileById, openDialog, pickOnly, useDesk, type DeskFile } from '@/app/desk';
import { desktop } from '@/app/desktop';
import { canSaveAs, hasPlace, isUnsaved } from '@/app/disk';
import { printPdf } from '@/app/print';
import { go } from '@/app/router';
import { canShare } from '@/app/save';
import { otherWays } from '@/app/Sources';
import { toast, toastError } from '@/app/toast';
import { t } from '@/i18n';
import { Button, IconButton, useMenu, type MenuItem } from '@/ui/kit';
import { closeTab, openAny, result, save, settle, sweepDrafts } from './files';
import { docOf, endTyping, isDirty, redo, setZoom, showPage, undo, useEditor, type Doc } from './state';

/**
 * Общее у просмотра и редактора. Документы, вкладки, масштаб и отмена у них одни:
 * перешли из одного в другой — всё осталось на своих местах.
 */

/** Все инструменты на виду, листать их не нужно. На телефоне у них своя строка, её листают пальцем, а в одну строку встают остальные кнопки. */
export const toolRoom = (bar: HTMLElement) => {
  const set = bar.querySelector('.ed-set')!;
  if (getComputedStyle(bar).flexWrap !== 'wrap') return set.scrollWidth <= set.clientWidth && bar.scrollWidth <= bar.clientWidth;
  return set.nextElementSibling!.getBoundingClientRect().bottom > bar.lastElementChild!.getBoundingClientRect().top;
};

export const current = () => {
  const s = useEditor.getState();
  return docOf(s.panes[s.pane]);
};

/** Открыть документ в половине. Если он уже виден в другой, переходим туда. */
export function show(id: string, pane = useEditor.getState().pane): void {
  useEditor.setState((s) => {
    const tabs = s.tabs.includes(id) ? s.tabs : [...s.tabs, id];
    const seen = s.panes.indexOf(id);
    if (seen >= 0) return { tabs, pane: seen, found: null };
    return { tabs, pane, found: null, panes: s.panes.map((p, i) => (i === pane ? id : p)) };
  });
}

export async function print(id: string): Promise<void> {
  const d = docOf(id);
  if (d) await printPdf(await result(d, true));
}

/** Сначала дописываем правки в файл на столе, потом открываем инструмент с этим файлом */
export async function toTool(doc: string, id: string): Promise<void> {
  await settle([doc]);
  pickOnly([doc]);
  go(`/t/${id}`);
}

/** Документы, о которых уже сказали */
const told = new Set<string>();
/** Хотели выделить или поправить текст, а его на листе нет: скан сначала надо распознать */
export function tellScan(doc: string): void {
  if (told.has(doc)) return;
  told.add(doc);
  toast(t('На этом листе нет текста: похоже, это скан.'), { action: { label: t('Распознать'), run: () => void toTool(doc, 'ocr').catch(toastError) } });
}

/** У файла есть место на диске: его и перезаписываем */
export const native = (id: string | null | undefined) => !!id && hasPlace(fileById(id));

export const typingIn = (e: Event) => !!(e.target as Element | null)?.closest?.('input, textarea, select');

/**
 * Клавиши, которые в просмотре и в редакторе значат одно и то же. Возвращает, обработано ли нажатие.
 * Пока документ читается, его здесь нет, но и браузеру такое нажатие отдавать нельзя: он откроет свой поиск или предложит сохранить страницу.
 */
export function sharedKey(e: KeyboardEvent, doc: Doc | undefined, open: (list: DeskFile[]) => void): boolean {
  if (!e.ctrlKey && !e.metaKey) return false;
  const s = useEditor.getState();
  const id = s.panes[s.pane];
  if (!id && e.code !== 'KeyO') return false;
  const everywhere: Record<string, () => void> = {
    KeyS: () => { endTyping(); void save(id!, e.shiftKey ? 'as' : native(id) ? 'place' : 'download'); },
    KeyP: () => { endTyping(); void print(id!).catch(toastError); },
    KeyF: () => {
      useEditor.setState({ find: true });
      // Поле уже открыто, а курсор в документе: возвращаем его к слову
      const field = document.querySelector<HTMLInputElement>('.findbar input');
      field?.focus();
      field?.select();
    },
    KeyO: () => void openDialog('', true).then((f) => open(f), toastError),
  };
  const outside: Record<string, () => void> = {
    KeyZ: () => (e.shiftKey ? redo : undo)(id!),
    KeyY: () => redo(id!),
    Equal: () => setZoom(s.pane, s.real[s.pane] * 1.2),
    Minus: () => setZoom(s.pane, s.real[s.pane] / 1.2),
    Digit0: () => setZoom(s.pane, null),
  };
  const run = everywhere[e.code] ?? (typingIn(e) ? undefined : outside[e.code]);
  if (!run) return false;
  e.preventDefault();
  if (doc || e.code === 'KeyF' || e.code === 'KeyO') run();
  return true;
}

export interface Shell {
  /** Документ перед глазами */
  id: string | null;
  file?: DeskFile;
  files: DeskFile[];
  tabs: string[];
  open: (list: DeskFile[], pane?: number) => void;
}

export function useShell(place: 'view' | 'editor', name: string, fileId?: string, page?: string): Shell {
  const id = useEditor((s) => s.panes[s.pane]);
  const tabs = useEditor((s) => s.tabs);
  const files = useDesk((s) => s.files);
  const ready = useDesk((s) => s.ready);
  const file = files.find((f) => f.id === id);
  const had = useRef(false);
  const asked = useRef('');

  const open = useCallback((list: DeskFile[], at?: number) => {
    void (async () => {
      for (const f of list) await openAny(f).then((x) => { if (x) show(x, at); }, toastError);
    })();
  }, []);

  useEffect(() => { if (ready) void sweepDrafts(); }, [ready]);
  // Пустой поиск закрывается вместе с документом: иначе следующий открылся бы на телефоне сразу с клавиатурой
  useEffect(() => () => { if (!useEditor.getState().found) useEditor.setState({ find: false }); }, []);
  // Адрес показывает документ перед глазами: ссылку можно обновить или отправить в закладки.
  // Пока открывается тот, который попросил адрес, не трогаем его: иначе прежний документ перетянул бы адрес к себе.
  const tell = useCallback(() => {
    if (asked.current) return;
    const { panes, pane } = useEditor.getState();
    const now = panes[pane];
    if (now || had.current) location.replace(now ? `#/${place}/${now}` : `#/${place}`);
    had.current = !!now;
  }, [place]);
  useEffect(() => {
    if (!fileId) return;
    const f = useDesk.getState().files.find((x) => x.id === fileId);
    if (!f) {
      // Файлы с прошлого раза ещё не вернулись на стол: этот может быть среди них
      if (!ready) return;
      had.current = true;
      return tell();
    }
    asked.current = f.id;
    void openAny(f).then((x) => { if (x && asked.current === f.id) show(x); }, toastError).finally(() => {
      if (asked.current !== f.id) return;
      asked.current = '';
      tell();
    });
    if (page) showPage(f.id, Math.max(0, +page - 1 || 0));
  }, [fileId, page, ready, tell]);
  // На столе один документ: спрашивать, какой открыть, незачем
  const bare = useRef(!fileId);
  useEffect(() => {
    if (!ready || !bare.current) return;
    bare.current = false;
    const all = useDesk.getState().files;
    if (all.length === 1 && all[0].kind === 'pdf' && !useEditor.getState().tabs.length) open(all);
  }, [ready, open]);
  useEffect(tell, [id, tell]);
  useEffect(() => () => { endTyping(); void settle(); }, []);
  useEffect(() => { document.title = t`${file?.name ?? name} — Listo`; }, [file?.name, name]);
  // Файл убрали со стола: вкладке показывать больше нечего
  useEffect(() => { if (ready) for (const t of tabs) if (!files.some((f) => f.id === t)) void closeTab(t); }, [files, tabs, ready]);

  return { id, file, files, tabs, open };
}

/** Строка с открытыми документами. Слева кнопка листов, справа то, что относится ко всему окну. */
export function Tabs({ id, files, tabs, open, side, onSide, children }: Shell & { side: boolean; onSide: () => void; children: ReactNode }) {
  const docs = useEditor((s) => s.docs);
  const panes = useEditor((s) => s.panes);
  const menu = useMenu();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [id, tabs.length]);
  const others = files.filter((f) => f.kind === 'pdf' && !tabs.includes(f.id));
  return (
    <div className="ed-tabs">
      <IconButton icon="sidebar" label={side ? t('Спрятать листы') : t('Показать листы')} pressed={side} onClick={onSide} />
      <div ref={list} className="ed-list" role="tablist" aria-label={t('Открытые документы')}>
        {tabs.map((tab) => {
          const f = files.find((x) => x.id === tab);
          const name = f?.name ?? t('Документ');
          return (
            <span key={tab} className={panes.includes(tab) ? 'ed-tab on' : 'ed-tab'} style={{ '--n': name.length } as CSSProperties} onAuxClick={(e) => { if (e.button === 1) void closeTab(tab); }}>
              <button type="button" role="tab" aria-selected={tab === id} onClick={() => show(tab)}>{((docs[tab] && isDirty(docs[tab])) || isUnsaved(f)) && <i aria-label={t('Есть правки')} />}{name}</button>
              <IconButton small icon="x" label={t('Закрыть документ')} onClick={() => void closeTab(tab)} />
            </span>
          );
        })}
      </div>
      <IconButton icon="plus" label={t('Открыть ещё документ')} onClick={menu.open([{ label: t('Выбрать файлы'), icon: 'folder', keys: 'Ctrl O', run: () => void openDialog('', true).then((f) => open(f), toastError) }, ...otherWays((f) => open(f)), ...others.map((f): MenuItem => ({ label: f.name, icon: 'file', run: () => open([f]) }))])} />
      <span className="grow" />
      {children}
      {menu.node}
    </div>
  );
}

/** Мельче, крупнее и масштаб в процентах: щелчок по числу вписывает лист в окно */
export function Scale({ fit = null, label }: { fit?: null | 'page'; label?: string }) {
  const pane = useEditor((s) => s.pane);
  const zoom = useEditor((s) => s.zoom[s.pane]);
  const real = useEditor((s) => s.real[s.pane]);
  return (
    <span className="ed-scale">
      <IconButton icon="minus" label={t('Мельче')} keys="Ctrl −" onClick={() => setZoom(pane, real / 1.2)} />
      <button type="button" className="ed-zoom num" data-tip={label ?? t('Вписать по ширине')} onClick={() => setZoom(pane, fit)} aria-pressed={typeof zoom !== 'number'}>{Math.round((real / (96 / 72)) * 100)} %</button>
      <IconButton icon="plus" label={t('Крупнее')} keys="Ctrl +" onClick={() => setZoom(pane, real * 1.2)} />
    </span>
  );
}

/** Сохранить и другие способы это сделать */
export function Saving({ id, off, quiet, more = [] }: { id: string | null; off: boolean; quiet?: boolean; more?: (MenuItem | null)[] }) {
  const menu = useMenu();
  useDesk((s) => s.files);
  const own = native(id);
  const disk = own || !!desktop;
  return (
    <>
      <Button main={!quiet} icon={disk ? 'floppy' : 'download'} disabled={off} onClick={() => id && void save(id, own ? 'place' : 'download')}>{disk ? t('Сохранить') : t('Скачать PDF')}</Button>
      <IconButton icon="caretDown" label={t('Другие способы сохранить')} disabled={off} onClick={menu.open([
        ...(canSaveAs() && (own || !desktop) ? [{ label: t('Сохранить как'), icon: 'floppy' as const, keys: 'Ctrl Shift S', run: () => void save(id!, 'as') }] : []),
        ...(canShare([{ name: 'a.pdf', mime: 'application/pdf' }]) ? [{ label: t('Поделиться'), icon: 'share' as const, run: () => void save(id!, 'share') }] : []),
        ...(own && !desktop ? [{ label: t('Скачать PDF'), icon: 'download' as const, run: () => void save(id!, 'download') }] : []),
        { label: desktop ? t('Сохранить, впечатав пометки и поля') : t('Скачать, впечатав пометки и поля'), icon: 'stamp', run: () => void save(id!, 'flat') },
        { label: t('Положить копию на стол'), icon: 'copy', run: () => void save(id!, 'copy') },
        { label: t('Напечатать'), icon: 'printer', keys: 'Ctrl P', run: () => void print(id!).catch(toastError) },
        null,
        { label: t('Разложить листы на столе'), icon: 'selection', run: () => go(`/pages/${id}`) },
        ...more,
      ])} />
      {menu.node}
    </>
  );
}
