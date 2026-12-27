import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { MarkObj } from '@/core/ops/bake';
import type { Box } from '@/core/pdfium';
import type { View } from '@/worker/views';
import { uid } from '@/app/db';
import { setSettings, useSettings } from '@/app/settings';
import { toast, toastError } from '@/app/toast';
import { dayTime, t } from '@/i18n';
import { Icon } from '@/ui/icons';
import { keysNow, onKeys } from '@/ui/keyboard';
import { ColorInput, IconButton, INKS, MARKERS } from '@/ui/kit';
import { around } from '@/editor/geometry';
import { add } from '@/editor/state';
import { canChange, closeCard, editMark, MARK_ICONS, MARK_NAMES, type Mark } from './marks';
import { pickedText } from './pick';
import { Facts } from './Ruler';
import { setLook, useReader } from './state';

/** Всё, что всплывает у листа, стоит рядом с ним, а не на нём: лист могут повернуть и сделать тёмным */
const near = (box: Box, z: number, room: number, wide: number, gap: number): CSSProperties => ({ left: Math.max(0, Math.min(box.x * z, room - wide)), top: (box.y + box.h) * z + gap });

export const copyText = (text: string) => navigator.clipboard.writeText(text).then(() => toast(t('Текст скопирован'), { kind: 'good' }), toastError);

/* ---------- Что сделать с выделенным текстом ---------- */

/** Выделенное становится пометкой: на каждом листе своей */
export function markPicked(style: MarkObj['style'], color: string, write = false): void {
  const { picked } = useReader.getState();
  if (!picked?.parts.length) return;
  const list = picked.parts.map((p): MarkObj => ({ id: uid(), page: p.page, kind: 'mark', style, color, boxes: p.boxes, date: Date.now(), ...around(p.boxes) }));
  add(picked.doc, list, false);
  useReader.setState({ picked: null, card: write ? { doc: picked.doc, key: list.at(-1)!.id, write: true } : null });
}

export function PickBar({ box, z, size }: { doc: string; view: View; box: Box; z: number; size: { width: number } }) {
  const look = useReader((s) => s.look);
  const touch = useReader((s) => s.picked?.touch);
  return (
    <div className="bar-pop pick-bar" style={near(box, z, size.width, 372, touch ? 30 : 8)} role="toolbar" aria-label={t('Выделенный текст')}>
      <IconButton icon="copy" label={t('Скопировать текст')} keys="Ctrl C" onClick={() => { void copyText(pickedText()); useReader.setState({ picked: null }); }} />
      <span className="paints" role="group" aria-label={t('Выделить маркером')}>
        {MARKERS.map((c) => <button key={c} type="button" className="swatch" aria-label={t`Маркер ${c}`} data-tip={t('Выделить маркером')} style={{ background: c }} onClick={() => { setLook({ marker: c }); markPicked('highlight', c); }} />)}
      </span>
      <IconButton icon="textU" label={t('Подчеркнуть')} onClick={() => markPicked('underline', look.line)} />
      <IconButton icon="textS" label={t('Зачеркнуть')} onClick={() => markPicked('strike', look.line)} />
      <IconButton icon="note" label={t('Выделить и написать заметку')} onClick={() => markPicked('highlight', look.marker, true)} />
    </div>
  );
}

/* ---------- Карточка пометки ---------- */

export const signed = (x: { author?: string; date?: number }) => [x.author, x.date && dayTime(x.date)].filter(Boolean).join(', ');

export function Card({ doc, mark, write, box, z, size, onDrop }: { doc: string; mark: Mark; write?: boolean; box: Box; z: number; size: { width: number }; onDrop: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const me = useSettings((s) => s.author);
  const [answer, setAnswer] = useState('');
  const can = canChange(mark);
  const keys = useSyncExternalStore(onKeys, keysNow);
  useLayoutEffect(() => {
    const el = ref.current!;
    const desk = el.closest('.canvas');
    if (!desk || getComputedStyle(el).position !== 'fixed') return void el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // На телефоне карточка лежит у нижнего края экрана или над клавиатурой. Лист сдвигаем так, чтобы пометка осталась над ней
    const y = el.parentElement!.getBoundingClientRect().top + box.y * z;
    const extra = y + box.h * z - el.getBoundingClientRect().top + 14;
    if (extra > 0) desk.scrollBy(0, Math.min(extra, Math.max(0, y - desk.getBoundingClientRect().top - 14)));
  }, [mark.page, mark.box.y, keys]); // eslint-disable-line
  useEffect(() => { if (write) ref.current?.querySelector('textarea')?.focus({ preventScroll: true }); }, [write]);

  const set = (p: Parameters<typeof editMark>[2]) => {
    const key = editMark(doc, mark, p);
    const { card } = useReader.getState();
    if (key !== mark.key || card?.fresh) useReader.setState({ card: { doc, key, fresh: card?.fresh && !p.text?.trim() } });
  };
  const paint = (color: string) => {
    set({ color });
    setLook(mark.kind === 'highlight' ? { marker: color } : mark.kind === 'note' ? { note: color } : mark.kind === 'ink' ? { pen: { ...useReader.getState().look.pen, color } } : mark.ruler ? { measure: { ...useReader.getState().look.measure, color } } : { line: color });
  };
  const reply = () => {
    const text = answer.trim();
    if (!text) return;
    set({ replies: [...mark.replies, { author: me || undefined, date: Date.now(), text }] });
    setAnswer('');
  };
  // Отвечают на чужое. Под своей новой пометкой отвечать пока некому.
  const talk = can && (!!mark.text || mark.replies.length > 0) && (!!mark.file || mark.replies.length > 0 || (!!mark.author && mark.author !== me));
  return (
    <div
      ref={ref} className="nc" role="dialog" aria-label={MARK_NAMES[mark.kind]} style={near(box, z, size.width, 296, 10)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeCard(); document.querySelector<HTMLElement>('.rd .canvas')?.focus({ preventScroll: true }); } }}
    >
      <header>
        <Icon name={MARK_ICONS[mark.kind]} size={17} />
        <span><b>{MARK_NAMES[mark.kind]}</b>{signed(mark) && <small>{signed(mark)}</small>}</span>
        <IconButton small icon="trash" label={t('Удалить пометку')} keys="Del" onClick={onDrop} />
        <IconButton small icon="x" label={t('Закрыть')} onClick={closeCard} />
      </header>
      {mark.ruler && <Facts doc={doc} mark={mark} />}
      {can && <ColorInput label={t('Цвет')} value={mark.color} colors={mark.kind === 'highlight' || mark.kind === 'note' ? MARKERS : INKS} onValue={paint} />}
      {can ? (
        <textarea
          className="inp" rows={2} value={mark.text} placeholder={t('Написать заметку')} aria-label={t('Текст заметки')} onChange={(e) => set({ text: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); closeCard(); } }}
        />
      ) : mark.text && <p className="said">{mark.text}</p>}
      {mark.replies.map((r, i) => <p key={i} className="said">{r.text}{signed(r) && <small>{signed(r)}</small>}</p>)}
      {talk && (
        <form className="answer" onSubmit={(e) => { e.preventDefault(); reply(); }}>
          <input className="inp" value={answer} placeholder={t('Ответить')} aria-label={t('Ответить')} onChange={(e) => setAnswer(e.target.value)} />
          <IconButton icon="arrowUp" label={t('Добавить ответ')} type="submit" disabled={!answer.trim()} />
        </form>
      )}
    </div>
  );
}

/** Имя, которым подписаны новые пометки. Его видят те, кому отправят файл. */
export function MyName() {
  const author = useSettings((s) => s.author);
  return <input className="inp" value={author} placeholder={t('Ваше имя')} aria-label={t('Имя в пометках')} data-tip={t('Им подписаны ваши пометки. Его увидит тот, кому вы отправите файл.')} onChange={(e) => setSettings({ author: e.target.value })} />;
}
