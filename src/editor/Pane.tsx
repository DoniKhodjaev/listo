import { useCallback, useMemo } from 'react';
import { fileById, kindOf, openDialog, useDesk, type DeskFile } from '@/app/desk';
import { FileSheet } from '@/app/DeskView';
import { toastError } from '@/app/toast';
import { t } from '@/i18n';
import { Button, IconButton } from '@/ui/kit';
import type { View } from '@/worker/views';
import { dropPictures, type CutText } from './actions';
import { openAny, viewNow } from './files';
import { FindBar } from './FindBar';
import { Opened, useFields, useHits } from './opened';
import { Page } from './Page';
import { reading } from './reading';
import { column, Stage } from './Stage';
import { useEditor } from './state';

export interface PaneEvents {
  onMenu: (e: React.MouseEvent, id: string | null, page: number, at: [number, number]) => void;
  onText: (t: CutText) => void;
  onOpen: (id: string, pane: number) => void;
}

/** Одна половина редактора: коврик с листами документа */
export function Pane({ index, ...on }: { index: number } & PaneEvents) {
  const id = useEditor((s) => s.panes[index]);
  const view = useEditor((s) => viewNow(id ? s.docs[id]?.source : undefined));
  const split = useEditor((s) => s.panes.length > 1);
  const active = useEditor((s) => s.pane === index);
  const find = useEditor((s) => s.find);
  const files = useDesk((s) => s.files);
  const file = files.find((f) => f.id === id);
  return (
    <section className={split && active ? 'pane active' : 'pane'} aria-label={file?.name ?? t('Документ не выбран')} onPointerDownCapture={() => { if (!active) useEditor.setState({ pane: index }); }}>
      {split && (
        <header className="pane-head">
          <span>{file?.name ?? t('Второй документ')}</span>
          <IconButton small icon="x" label={t('Убрать эту половину')} onClick={() => useEditor.setState((s) => ({ pane: 0, panes: s.panes.filter((_, i) => i !== index) }))} />
        </header>
      )}
      {id ? <Opened key={id} id={id}>{(view, source) => <Canvas id={id} index={index} view={view} source={source} {...on} />}</Opened> : <Choice files={files} pane={index} onOpen={on.onOpen} />}
      {find && active && file && (view || !(file.locked || file.broken)) && <FindBar doc={file.id} view={view} />}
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

function Canvas({ id, index, view, source, onMenu, onText }: { id: string; index: number; view: View; source: DeskFile } & PaneEvents) {
  const fields = useFields(view, source);
  const found = useHits(id);
  const rows = useMemo(() => column(view), [view]);
  const onMoved = useCallback(() => reading(id), [id]);
  return (
    <Stage
      doc={id} pane={index} rows={rows} onMoved={onMoved} aria-label={t`Страницы: ${fileById(id)?.name ?? ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => {
        const pics = [...e.dataTransfer.files].filter((f) => kindOf(f.name) === 'image');
        const slot = (e.target as Element).closest<HTMLElement>('.page-slot');
        if (!pics.length || !slot) return;
        e.preventDefault();
        const r = slot.getBoundingClientRect();
        const z = +e.currentTarget.dataset.z!;
        dropPictures(id, +slot.dataset.page!, pics, [(e.clientX - r.left) / z, (e.clientY - r.top) / z]).catch(toastError);
      }}
    >
      {(i, z, near) => <Page key={i} doc={id} index={i} view={view} z={z} near={near} fields={fields} {...found(i)} onMenu={onMenu} onText={onText} />}
    </Stage>
  );
}
