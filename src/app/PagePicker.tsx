import { useMemo, useState } from 'react';
import { parsePages, pagesWord } from '@/core/pages';
import { t } from '@/i18n';
import { Button, Modal } from '@/ui/kit';
import { PageCanvas, useView } from '@/ui/PageCanvas';
import { touch } from '@/ui/system';
import type { DeskFile } from './desk';

/** Список номеров в короткую запись: 1-3, 5 */
export function toSpec(set: Iterable<number>): string {
  const list = [...set].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (list[j + 1] === list[j] + 1) j++;
    out.push(j > i ? `${list[i] + 1}-${list[j] + 1}` : String(list[i] + 1));
    i = j;
  }
  return out.join(', ');
}

export function PagePicker({ file, value, onValue, onClose }: { file: DeskFile; value: string; onValue: (v: string) => void; onClose: () => void }) {
  const { view } = useView(file);
  const count = file.pages ?? 0;
  const start = useMemo(() => {
    try {
      return new Set(value.trim() ? parsePages(value, count) : []);
    } catch {
      return new Set<number>();
    }
  }, []); // eslint-disable-line
  const [set, change] = useState(start);
  const [last, setLast] = useState(0);
  const click = (i: number, shift: boolean) => {
    const next = new Set(set);
    if (shift) for (let k = Math.min(last, i); k <= Math.max(last, i); k++) next.add(k);
    else if (!next.delete(i)) next.add(i);
    change(next);
    setLast(i);
  };
  return (
    <Modal
      wide title={t`Страницы файла «${file.name}»`} onClose={onClose}
      foot={
        <>
          <span style={{ marginRight: 'auto', alignSelf: 'center' }}>{set.size ? t`Выбрано: ${pagesWord(set.size)}` : `${t('Нажимайте на листы.')}${touch ? '' : ` ${t('С клавишей Shift выберется весь промежуток.')}`}`}</span>
          <Button onClick={() => change(new Set())} disabled={!set.size}>{t('Сбросить')}</Button>
          <Button main onClick={() => { onValue(toSpec(set)); onClose(); }}>{t('Выбрать')}</Button>
        </>
      }
    >
      <div className="picker">
        {view && view.pages.map((_, i) => (
          <button key={i} type="button" className="pick-page" aria-pressed={set.has(i)} aria-label={t`Страница ${i + 1}`} onClick={(e) => click(i, e.shiftKey)}>
            <span className="sheet"><PageCanvas view={view} page={i} width={120} /></span>
            <span className="num">{i + 1}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
