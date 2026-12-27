import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PasswordError, type UserError } from '@/core/env';
import type { FieldInfo } from '@/core/ops/forms';
import type { Box } from '@/core/pdfium';
import { toPdfFile, useDesk, type DeskFile } from '@/app/desk';
import { PasswordDialog } from '@/app/DeskView';
import { explain } from '@/app/toast';
import { t } from '@/i18n';
import { Icon } from '@/ui/icons';
import { Button } from '@/ui/kit';
import { call } from '@/worker/client';
import type { View } from '@/worker/views';
import { openDoc, viewNow } from './files';
import { useEditor } from './state';

/** Открытый документ. Пока он открывается или если не открылся, на его месте объяснение. */
export function Opened({ id, children }: { id: string; children: (view: View, source: DeskFile) => ReactNode }) {
  const source = useEditor((s) => s.docs[id]?.source);
  const file = useDesk((s) => s.files.find((f) => f.id === id));
  const [error, setError] = useState<Error | null>(null);
  const [ask, setAsk] = useState(false);
  const [tries, retry] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!file) return;
    let live = true;
    setError(null);
    openDoc(id).catch((e: Error) => {
      if (!live) return;
      setError(e);
      setAsk(e instanceof PasswordError);
    });
    return () => { live = false; };
  }, [id, file?.bytes, file?.password, tries]); // eslint-disable-line
  // Программа не догрузила свой движок: связь вернётся, и документ откроется сам
  const cut = (error as UserError | null)?.code === 'load';
  useEffect(() => {
    if (!cut) return;
    addEventListener('online', retry);
    return () => removeEventListener('online', retry);
  }, [cut]);
  const view = viewNow(source);
  if (view && source && !error) return children(view, source);
  if (!error) return <div className="pane-pick mat"><Icon name="spinner" size={30} className="spin" /></div>;
  const locked = error instanceof PasswordError;
  return (
    <div className="pane-pick mat">
      <h2>{locked ? t('Файл защищён паролем') : t('Файл не открылся')}</h2>
      <p>{explain(error)}</p>
      {locked && <Button main onClick={() => setAsk(true)}>{t('Ввести пароль')}</Button>}
      {cut && <Button main onClick={retry}>{t('Попробовать ещё раз')}</Button>}
      {ask && file && <PasswordDialog file={file} onClose={() => setAsk(false)} />}
    </div>
  );
}

const NO_FIELDS: FieldInfo[] = [];

/** Поля формы: их заполняют прямо на листе */
export function useFields(view: View, source: DeskFile): FieldInfo[] {
  const [fields, set] = useState(NO_FIELDS);
  useEffect(() => {
    let live = true;
    if (!view.hasForm) set(NO_FIELDS);
    else call('listFields', [toPdfFile(source)]).then((f) => live && set(f), () => {});
    return () => { live = false; };
  }, [view]); // eslint-disable-line
  return fields;
}

export interface Hit {
  n: number;
  boxes: Box[];
}

const NO_HITS: Hit[] = [];

/** Найденное, разложенное по листам, и номер места, которое сейчас показываем */
export function useHits(doc: string): (page: number) => { hits: Hit[]; now: number } {
  const found = useEditor((s) => (s.found?.doc === doc ? s.found : null));
  const map = useMemo(() => {
    const m = new Map<number, Hit[]>();
    found?.list.forEach((h, n) => m.set(h.page, [...(m.get(h.page) ?? []), { n, boxes: h.boxes }]));
    return m;
  }, [found?.list]); // eslint-disable-line
  return (page) => ({ hits: map.get(page) ?? NO_HITS, now: found?.list[found.at]?.page === page ? found.at : -1 });
}

export const css = (b: Box, z: number, pad = 0): CSSProperties => ({ left: b.x * z - pad, top: b.y * z - pad, width: b.w * z + pad * 2, height: b.h * z + pad * 2 });

export function Hits({ hits, now, z }: { hits: Hit[]; now: number; z: number }) {
  return hits.map((h) => h.boxes.map((b, i) => <Mark key={`${h.n}.${i}`} box={b} z={z} now={h.n === now} first={!i} />));
}

function Mark({ box, z, now, first }: { box: Box; z: number; now: boolean; first: boolean }) {
  const ref = useRef<HTMLElement>(null);
  // Лист крупнее окна: место нашлось за правым краем
  useEffect(() => { if (now && first) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [now, first]);
  return <i ref={ref} className={now ? 'find now' : 'find'} style={css(box, z)} />;
}
