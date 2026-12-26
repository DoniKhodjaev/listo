import { useEffect, useRef, useState } from 'react';
import type { View } from '@/worker/views';
import { Icon } from '@/ui/icons';
import { IconButton } from '@/ui/kit';
import { go } from '@/app/router';
import { t } from '@/i18n';
import { touch } from '@/ui/system';
import { settle } from './files';
import { showPage, useEditor } from './state';

/** Поиск по документу: Ctrl+F. view нет, пока документ читается: слово уже можно набрать. plain — только искать: заменять текст в просмотре не предлагаем. */
export function FindBar({ doc, view, plain }: { doc: string; view?: View; plain?: boolean }) {
  const found = useEditor((s) => (s.found?.doc === doc ? s.found : null));
  const [q, setQ] = useState(found?.query ?? '');
  const [exact, setExact] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const reveal = (h: { page: number; boxes: { x: number; y: number }[] }) => showPage(doc, h.page, h.boxes[0]?.y, { x: h.boxes[0]?.x });

  // Поиск перешёл сюда вместе с документом: курсор на телефоне сразу поднял бы клавиатуру
  useEffect(() => { if (touch && found) return; input.current?.focus(); input.current?.select(); }, []);
  useEffect(() => {
    if (!q.trim()) return useEditor.setState({ found: null });
    if (!view) return;
    let live = true;
    const t = setTimeout(async () => {
      setBusy(true);
      const list = await view.find(q, { matchCase: exact }).catch(() => []);
      if (!live) return;
      setBusy(false);
      const from = useEditor.getState().at[doc] ?? 0;
      const at = Math.max(0, list.findIndex((h) => h.page >= from));
      useEditor.setState({ found: { doc, query: q, list, at } });
      if (list[at]) reveal(list[at]);
    }, 220);
    return () => { live = false; clearTimeout(t); };
  }, [q, exact, view, doc]);

  const step = (d: number) => {
    if (!found?.list.length) return;
    const at = (found.at + d + found.list.length) % found.list.length;
    useEditor.setState({ found: { ...found, at } });
    reveal(found.list[at]);
  };
  const close = () => useEditor.setState({ find: false, found: null });
  const n = found?.list.length ?? 0;
  const wait = busy || (!view && !!q.trim());
  return (
    <div className="findbar" role="search">
      <Icon name={wait ? 'spinner' : 'magnifier'} className={wait ? 'spin' : undefined} />
      <input
        ref={input} value={q} placeholder={t('Найти в документе')} aria-label={t('Найти в документе')} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
          if (e.key === 'Escape') { e.stopPropagation(); close(); }
        }}
      />
      {found && <span className="num">{n ? t`${found.at + 1} из ${n}` : t('Нет')}</span>}
      <IconButton small icon="textT" label={t('Различать большие и маленькие буквы')} pressed={exact} onClick={() => setExact(!exact)} />
      <IconButton small icon="caretUp" label={t('Предыдущее')} keys="Shift Enter" disabled={!n} onClick={() => step(-1)} />
      <IconButton small icon="caretDown" label={t('Следующее')} keys="Enter" disabled={!n} onClick={() => step(1)} />
      {!plain && <IconButton small icon="pencil" label={t('Заменить во всём документе')} onClick={() => void settle([doc]).then(() => go('/t/find-replace'))} />}
      <IconButton small icon="x" label={t('Закрыть поиск')} onClick={close} />
    </div>
  );
}
