import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { openDialog, useDesk, type DeskFile } from '@/app/desk';
import { printPdf } from '@/app/print';
import { otherWays } from '@/app/Sources';
import { toastError } from '@/app/toast';
import { t } from '@/i18n';
import { IconButton, useMenu, type MenuItem } from '@/ui/kit';
import { closeTab, openAny, result, settle, sweepDrafts } from './files';
import { docOf, endTyping, isDirty, showPage, useEditor } from './state';

/**
 * Общее у просмотра и редактора. Документы, вкладки, масштаб и отмена у них одни:
 * перешли из одного в другой — всё осталось на своих местах.
 */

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
    if (id || had.current) location.replace(id ? `#/${place}/${id}` : `#/${place}`);
    had.current = !!id;
  }, [id, place]);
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
  const others = files.filter((f) => f.kind === 'pdf' && !tabs.includes(f.id));
  return (
    <div className="ed-tabs">
      <IconButton icon="sidebar" label={side ? t('Спрятать листы') : t('Показать листы')} pressed={side} onClick={onSide} />
      <div className="ed-list" role="tablist" aria-label={t('Открытые документы')}>
        {tabs.map((tab) => (
          <span key={tab} className={panes.includes(tab) ? 'ed-tab on' : 'ed-tab'} onAuxClick={(e) => { if (e.button === 1) void closeTab(tab); }}>
            <button type="button" role="tab" aria-selected={tab === id} onClick={() => show(tab)}>{docs[tab] && isDirty(docs[tab]) && <i aria-label={t('Есть правки')} />}{files.find((f) => f.id === tab)?.name ?? t('Документ')}</button>
            <IconButton small icon="x" label={t('Закрыть документ')} onClick={() => void closeTab(tab)} />
          </span>
        ))}
      </div>
      <IconButton icon="plus" label={t('Открыть ещё документ')} onClick={menu.open([{ label: t('Выбрать файлы'), icon: 'folder', keys: 'Ctrl O', run: () => void openDialog().then((f) => open(f), toastError) }, ...otherWays((f) => open(f)), ...others.map((f): MenuItem => ({ label: f.name, icon: 'file', run: () => open([f]) }))])} />
      <span className="grow" />
      {children}
      {menu.node}
    </div>
  );
}
