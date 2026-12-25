import { useMemo, type CSSProperties, type ReactNode } from 'react';
import type { Box } from '@/core/pdfium';
import { t } from '@/i18n';
import type { View } from '@/worker/views';
import { IconButton } from '@/ui/kit';
import { PageCanvas } from '@/ui/PageCanvas';
import { useDesk, type DeskFile } from '../desk';
import { FileSheet } from '../DeskView';
import './screens.css';

/** PDF на столе, с которыми можно работать. С какого начать, подсказывает выбор на столе. */
export function usePdfs(): { files: DeskFile[]; open: DeskFile[]; first?: DeskFile } {
  const all = useDesk((s) => s.files);
  const picked = useDesk((s) => s.picked);
  return useMemo(() => {
    const files = all.filter((f) => f.kind === 'pdf' && !f.broken);
    const open = files.filter((f) => !f.locked);
    return { files, open, first: open.find((f) => picked.includes(f.id)) ?? open[0] };
  }, [all, picked]);
}

export interface Spot extends Box {
  tone?: 'marker' | 'good' | 'bad' | 'now';
}

/** Лист с отметками поверх. Координаты отметок в пунктах страницы. */
export function MarkedPage({ view, page, spots = [], width = 760, hide, children }: { view: View; page: number; spots?: Spot[]; width?: number; hide?: string[]; children?: ReactNode }) {
  const p = view.pages[page];
  if (!p) return null;
  const at = (b: Box): CSSProperties => ({ left: `${(b.x / p.width) * 100}%`, top: `${(b.y / p.height) * 100}%`, width: `${(b.w / p.width) * 100}%`, height: `${(b.h / p.height) * 100}%` });
  return (
    <div className="sheet" style={{ aspectRatio: `${p.width} / ${p.height}`, '--ratio': p.width / p.height } as CSSProperties}>
      <PageCanvas key={view.key} view={view} page={page} width={width} hide={hide} />
      {spots.map((b, i) => <i key={i} className={`mark ${b.tone ?? 'marker'}`} style={at(b)} />)}
      {children}
    </div>
  );
}

export function PageBar({ page, total, onPage, children }: { page: number; total: number; onPage: (i: number) => void; children?: ReactNode }) {
  return (
    <div className="pv-bar">
      <IconButton icon="caretLeft" label={t('Предыдущая страница')} disabled={page < 1} onClick={() => onPage(page - 1)} />
      <span className="num">{t`${page + 1} из ${total}`}</span>
      <IconButton icon="caretRight" label={t('Следующая страница')} disabled={page >= total - 1} onClick={() => onPage(page + 1)} />
      {children}
    </div>
  );
}

/** Полоска с файлами: один из них открыт */
export function Strip({ files, active, onPick }: { files: DeskFile[]; active?: string; onPick: (id: string) => void }) {
  return (
    <div className="sheets strip">
      {files.map((f) => <FileSheet key={f.id} file={f} small active={f.id === active} onPick={() => onPick(f.id)} />)}
    </div>
  );
}
