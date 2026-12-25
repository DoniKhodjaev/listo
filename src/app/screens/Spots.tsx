import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { OutFile } from '@/core/env';
import { fitText, type SpotKind } from '@/core/signing';
import type { Box } from '@/core/pdfium';
import { t } from '@/i18n';
import type { IconName } from '@/ui/icons';
import { Button, useMenu, type MenuItem } from '@/ui/kit';
import { eml, type Letter } from '../letter';
import { saveFile } from '../save';
import { isAbort, toast, toastError } from '../toast';

export const SPOT_ICONS: Record<SpotKind, IconName> = { sign: 'signature', initials: 'textAa', stamp: 'stamp', name: 'user', date: 'calendar', text: 'textT', check: 'check' };

export interface ShownSpot extends Box {
  id: string;
  color: string;
  title: string;
  /** Уже заполнено: что показать вместо подсказки */
  node?: ReactNode;
  /** Чужое место: видно, но не нажимается */
  off?: boolean;
  /** Печать стоит посередине места, а подпись на его нижней строке */
  mid?: boolean;
}

interface LayerProps {
  /** Размер страницы в пунктах */
  size: { width: number; height: number };
  spots: ShownSpot[];
  active?: string;
  onPick: (id: string) => void;
  onMove?: (id: string, box: Box) => void;
  onRemove?: (id: string) => void;
  /** Что появится по щелчку */
  ghost?: { w: number; h: number; color: string; title: string };
  onAdd?: (at: [number, number], more: boolean) => void;
}

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const between = (v: number, a: number, b: number) => Math.min(Math.max(v, a), Math.max(a, b));

/** Места для подписи поверх листа. Координаты в пунктах страницы. */
export function SpotLayer({ size, spots, active, onPick, onMove, onRemove, ghost, onAdd }: LayerProps) {
  const layer = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<[number, number] | null>(null);
  const place = (b: Box): CSSProperties => ({ left: `${(b.x / size.width) * 100}%`, top: `${(b.y / size.height) * 100}%`, width: `${(b.w / size.width) * 100}%`, height: `${(b.h / size.height) * 100}%` });
  const point = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = layer.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * size.width, ((e.clientY - r.top) / r.height) * size.height];
  };
  const moved = (b: Box, dx: number, dy: number): Box => ({ x: between(b.x + dx, 0, size.width - b.w), y: between(b.y + dy, 0, size.height - b.h), w: b.w, h: b.h });
  const sized = (b: Box, dx: number, dy: number): Box => ({ x: b.x, y: b.y, w: between(b.w + dx, 10, size.width - b.x), h: between(b.h + dy, 10, size.height - b.y) });
  const grab = (s: ShownSpot, how: typeof moved) => (e: React.PointerEvent<HTMLElement>) => {
    if (!onMove || e.button) return;
    e.stopPropagation();
    onPick(s.id);
    const el = e.currentTarget;
    const from = point(e);
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => { const [x, y] = point(m); onMove(s.id, how(s, x - from[0], y - from[1])); };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const keys = (s: ShownSpot) => (e: React.KeyboardEvent) => {
    if (!onMove) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      return onRemove?.(s.id);
    }
    const d = STEPS[e.key];
    if (!d) return;
    e.preventDefault();
    const k = e.shiftKey ? 10 : 1;
    onMove(s.id, moved(s, d[0] * k, d[1] * k));
  };
  const adding = ghost && onAdd;
  return (
    <div ref={layer} className="spots">
      {adding && (
        <button
          type="button" className="spot-plane" aria-label={t`${ghost.title}: щёлкните там, где поставить`}
          onPointerMove={(e) => e.pointerType === 'mouse' && setAt(point(e))} onPointerLeave={() => setAt(null)}
          // С клавиатуры точки нет: ставим посередине, дальше место двигают стрелками
          onClick={(e) => { setAt(null); onAdd(e.detail ? point(e) : [size.width / 2, size.height / 2], e.shiftKey); }}
        />
      )}
      {spots.map((s) => (
        <button
          key={s.id} type="button" className={`spot-box${s.node ? ' done' : ''}${s.off ? ' off' : ''}${s.mid ? ' mid' : ''}${onMove ? ' free' : ''}`} disabled={s.off} aria-pressed={s.id === active} aria-label={s.title}
          style={{ ...place(s), '--who': s.color } as CSSProperties}
          onPointerDown={grab(s, moved)} onClick={() => onPick(s.id)} onKeyDown={keys(s)}
        >
          {s.node ?? <span style={{ fontSize: `max(8px, ${(900 / size.width).toFixed(3)}cqw)` }}>{s.title}</span>}
          {onMove && s.id === active && <i className="spot-grip" onPointerDown={grab(s, sized)} />}
        </button>
      ))}
      {adding && at && <i className="spot-ghost" style={{ ...place(moved({ x: at[0] - ghost.w / 2, y: at[1] - ghost.h / 2, w: ghost.w, h: ghost.h }, 0, 0)), '--who': ghost.color } as CSSProperties} />}
    </div>
  );
}

let pen: CanvasRenderingContext2D | null = null;
const measure = (s: string, size: number) => {
  pen ??= document.createElement('canvas').getContext('2d')!;
  pen.font = '100px Arial, "Liberation Sans", sans-serif';
  return (pen.measureText(s).width * size) / 100;
};

/** Вписанный текст: тем же кеглем и с теми же строками, что лягут в файл */
export function SpotText({ text, box, page }: { text: string; box: Box; page: number }) {
  const { lines, size } = fitText(text, box, measure);
  return <span className="spot-said" style={{ fontSize: `${((size / page) * 100).toFixed(3)}cqw`, paddingLeft: `${(200 / page).toFixed(3)}cqw` }}>{lines.map((l, i) => <span key={i}>{l}</span>)}</span>;
}

/** Кому и как отдать файл: письмо с вложением, текст или «Поделиться» на телефоне */
export function Addressee({ name, email, color, hint, letter, extra = [] }: { name: string; email?: string; color?: string; hint?: string; letter?: () => Letter; extra?: MenuItem[] }) {
  const menu = useMenu();
  const items = (l: Letter): MenuItem[] => {
    const file = new File([l.file.bytes as BlobPart], l.file.name, { type: l.file.mime });
    const data = { files: [file], title: l.subject, text: l.text };
    const share = navigator.canShare?.(data) ? [{ label: t('Отправить через другую программу'), icon: 'share' as const, run: () => void navigator.share(data).catch((e) => !isAbort(e) && toastError(e)) }] : [];
    const out: OutFile = { name: `${l.file.name.replace(/\.pdf$/i, '')}, ${name}.eml`, bytes: new Uint8Array(), mime: 'message/rfc822' };
    return [
      ...share,
      { label: t('Сохранить письмо с вложением'), icon: 'envelope', run: () => void saveFile({ ...out, bytes: eml(l) }).catch(toastError) },
      { label: t('Скопировать текст письма'), icon: 'copy', run: () => void navigator.clipboard.writeText(l.text).then(() => toast(t('Текст скопирован'), { kind: 'good' }), toastError) },
      ...extra,
    ];
  };
  return (
    <div className="addressee" style={{ '--who': color ?? 'var(--ink-3)' } as CSSProperties}>
      <i />
      <span><b>{name}</b>{(hint || email) && <small>{hint ?? email}</small>}</span>
      {letter && <Button size="small" icon="envelope" onClick={(e) => menu.open(items(letter()))(e)}>{t('Письмо')}</Button>}
      {menu.node}
    </div>
  );
}
