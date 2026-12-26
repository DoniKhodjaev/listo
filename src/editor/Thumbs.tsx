import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { View } from '@/worker/views';
import { toastError } from '@/app/toast';
import { t } from '@/i18n';
import { IconButton, useMenu } from '@/ui/kit';
import { PageCanvas } from '@/ui/PageCanvas';
import { replan } from './actions';
import { viewNow } from './files';
import { track } from './gesture';
import { pageMenu } from './menus';
import { ObjectView } from './ObjectView';
import { showPage, useEditor, type Doc } from './state';

const WIDTH = 104;

/** Листы документа сбоку: щёлкнуть, перетащить, повернуть, убрать. still — только перейти к листу: в просмотре сам файл не трогают. */
export function Thumbs({ doc: d, still }: { doc: Doc; still?: boolean }) {
  const view = viewNow(d.source);
  const at = useEditor((s) => s.at[d.id] ?? 0);
  const box = useRef<HTMLDivElement>(null);
  const [gap, setGap] = useState<number | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const menu = useMenu();

  useEffect(() => { box.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [at]);

  /** Щелчок мышью приходит в конце жеста, а от пальца и клавиатуры — обычным нажатием кнопки */
  const mine = useRef(false);
  const drag = (e: React.PointerEvent, from: number) => {
    // Пальцем полосу листают, поэтому там порядок меняют через меню
    mine.current = !still && !e.button && e.pointerType !== 'touch';
    if (!mine.current) return;
    let to = from;
    track(e, {
      move(ev) {
        setHeld(from);
        const slots = [...box.current!.querySelectorAll<HTMLElement>('.th')];
        to = slots.findIndex((s) => { const r = s.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        if (to < 0) to = slots.length;
        setGap(to);
      },
      up(_, moved) {
        setGap(null);
        setHeld(null);
        if (!moved) return showPage(d.id, from);
        if (to === from || to === from + 1 || !view) return;
        const order = view.pages.map((_, i) => i).filter((i) => i !== from);
        order.splice(to > from ? to - 1 : to, 0, from);
        replan(d.id, order.map((i) => ({ from: i, turn: 0 }))).catch(toastError);
      },
      cancel() { setGap(null); setHeld(null); },
    }, { slack: 5, scroller: box.current });
  };

  if (!view) return <div className="thumbs mat" />;
  return (
    <div ref={box} className={still ? 'thumbs mat still' : 'thumbs mat'} role="list" aria-label={t('Листы документа')}>
      {view.pages.map((_, i) => (
        <div key={i} role="listitem" className={['th', gap === i && 'before', gap === view.pages.length && i === gap - 1 && 'after', held === i && 'held'].filter(Boolean).join(' ')} onContextMenu={still ? undefined : menu.open(pageMenu(d.id, i, view.pages.length))}>
          <button type="button" aria-current={i === at ? 'page' : undefined} aria-label={t`Лист ${i + 1}`} onPointerDown={(e) => drag(e, i)} onClick={(e) => { if (!mine.current || !e.detail) showPage(d.id, i); }}>
            <Mini d={d} view={view} page={i} />
            <span className="num">{i + 1}</span>
          </button>
          {!still && <IconButton small icon="dots" label={t`Действия с листом ${i + 1}`} onClick={menu.open(pageMenu(d.id, i, view.pages.length))} />}
        </div>
      ))}
      {menu.node}
    </div>
  );
}

const Mini = memo(function Mini({ d, view, page }: { d: Doc; view: View; page: number }) {
  const info = view.pages[page];
  const list = useMemo(() => d.objects.filter((o) => o.page === page && !['link', 'note'].includes(o.kind)), [d.objects, page]);
  const width = info.width > info.height ? WIDTH : Math.min(WIDTH, 136 * (info.width / info.height));
  const under = list.filter((o) => o.under);
  return (
    <span className="sheet mini" style={{ width, aspectRatio: `${info.width} / ${info.height}` } as CSSProperties}>
      {under.map((o) => <ObjectView key={o.id} o={o} z={width / info.width} doc={d.id} quiet />)}
      <PageCanvas view={view} page={page} width={width} erase={d.erase[page]} transparent={under.length > 0} rank={0} />
      {list.filter((o) => !o.under).map((o) => <ObjectView key={o.id} o={o} z={width / info.width} doc={d.id} quiet />)}
    </span>
  );
}, (a, b) => a.view === b.view && a.page === b.page && a.d.objects === b.d.objects && a.d.erase === b.d.erase);
