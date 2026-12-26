import { useEffect, useRef, useState } from 'react';
import { FONT_FAMILIES } from '@/core/fonts';
import { strokeOutline } from '@/core/shapes';
import { t } from '@/i18n';
import { call } from '@/worker/client';
import { Button, Check, ColorInput, Field, IconButton, Input, Modal, Segmented, Slider } from '@/ui/kit';
import { usePdfFonts } from '@/ui/pdf-fonts';
import { saveAsset } from '../library';
import type { Asset } from '../db';
import { toastError } from '../toast';
import { CleanPane, type Cleaned } from './CleanMaker';

type Mode = 'draw' | 'type' | 'photo';
const INK = ['#1f2a7a', '#2b3fa8', '#1b2320', '#6b3fa0'];
const HANDS = FONT_FAMILIES.filter((f) => f.kind === 'hand');

export function SignatureMaker({ onClose, onDone }: { onClose: () => void; onDone: (a: Asset) => void }) {
  usePdfFonts();
  const [mode, setMode] = useState<Mode>('draw');
  const [strokes, setStrokes] = useState<number[][]>([]);
  const [width, setWidth] = useState(5);
  const [color, setColor] = useState(INK[0]);
  const [text, setText] = useState('');
  const [hand, setHand] = useState(HANDS[0].id);
  const [flourish, setFlourish] = useState(true);
  const [name, setName] = useState('');
  const [cleaned, setCleaned] = useState<Cleaned | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = mode === 'draw' ? strokes.length > 0 : mode === 'type' ? !!text.trim() : !!cleaned;

  const save = async () => {
    setBusy(true);
    try {
      const title = name.trim() || (mode === 'type' ? text.trim() : t('Подпись'));
      if (mode === 'photo' && cleaned) return onDone(saveAsset({ type: 'signature', name: title, bytes: cleaned.png, mime: 'image/png', width: 150, height: (150 * cleaned.height) / cleaned.width }));
      const bytes = mode === 'draw' ? await call('drawnSignature', [{ strokes, width, color }]) : await call('typedSignature', [{ text: text.trim(), font: hand, color, flourish }]);
      const { View } = await import('@/worker/views');
      const v = await View.open({ name: t('подпись.pdf'), bytes });
      const p = v.pages[0];
      v.close();
      const k = 150 / p.width;
      onDone(saveAsset({ type: 'signature', name: title, bytes, mime: 'application/pdf', width: 150, height: p.height * k }));
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };

  return (
    <Modal wide title={t('Подпись')} onClose={onClose} foot={<><Button onClick={onClose}>{t('Отмена')}</Button><Button main busy={busy} disabled={!ready} onClick={save}>{t('Сохранить подпись')}</Button></>}>
      <Segmented label={t('Способ')} value={mode} onValue={setMode} options={[['draw', t('Нарисовать')], ['type', t('Шрифтом')], ['photo', t('С фотографии')]]} />
      {mode === 'draw' && <Pad strokes={strokes} onStrokes={setStrokes} width={width} color={color} />}
      {mode === 'type' && (
        <>
          <Field label={t('Имя')}><Input autoFocus value={text} onValue={setText} placeholder={t('И. Иванов')} /></Field>
          <div className="hands" role="radiogroup" aria-label={t('Почерк')}>
            {HANDS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={hand === f.id} aria-label={f.title} className="hand" style={{ fontFamily: `'${f.css}'`, color }} onClick={() => setHand(f.id)}>{text.trim() || t('И. Иванов')}</button>
            ))}
          </div>
          <Check value={flourish} onValue={setFlourish}>{t('Росчерк под подписью')}</Check>
        </>
      )}
      {mode === 'photo' ? <CleanPane onChange={setCleaned} ink={INK} /> : (
        <div className="two">
          <Field label={t('Чернила')}><ColorInput label={t('Чернила')} value={color} onValue={setColor} colors={INK} /></Field>
          {mode === 'draw' && <Field label={t('Толщина пера')}><Slider label={t('Толщина')} value={width} onValue={setWidth} min={2} max={12} step={0.5} /></Field>}
        </div>
      )}
      <Field label={t('Название в библиотеке')}><Input value={name} onValue={setName} placeholder={mode === 'type' && text ? text : t('Подпись')} /></Field>
    </Modal>
  );
}

/** Поле для подписи: мышь, палец или перо с нажимом */
export function Pad({ strokes, onStrokes, width, color }: { strokes: number[][]; onStrokes: (s: number[][]) => void; width: number; color: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const live = useRef<number[] | null>(null);
  const [, tick] = useState(0);
  const all = live.current ? [...strokes, live.current] : strokes;
  const point = (e: PointerEvent | React.PointerEvent) => {
    // В низком окне поле ниже и шире своих 800 × 300: рисунок стоит посередине, поэтому считаем от середины
    const r = ref.current!.getBoundingClientRect();
    const k = Math.min(r.width / 800, r.height / 300);
    return [400 + (e.clientX - r.left - r.width / 2) / k, 150 + (e.clientY - r.top - r.height / 2) / k, e.pointerType === 'mouse' ? 0.5 : e.pressure || 0.5];
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && strokes.length) {
        e.preventDefault();
        e.stopPropagation();
        onStrokes(strokes.slice(0, -1));
      }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [strokes, onStrokes]);
  return (
    <div className="pad">
      <svg
        ref={ref} viewBox="0 0 800 300" role="img" aria-label={t('Поле для подписи')}
        onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); live.current = point(e); tick((n) => n + 1); }}
        onPointerMove={(e) => {
          if (!live.current) return;
          for (const x of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) live.current.push(...point(x));
          tick((n) => n + 1);
        }}
        onPointerUp={() => { if (live.current && live.current.length > 6) onStrokes([...strokes, live.current]); live.current = null; tick((n) => n + 1); }}
        onPointerCancel={() => { live.current = null; tick((n) => n + 1); }}
      >
        <path d="M60 232H740" stroke="#c3ccc8" strokeWidth="1.5" strokeDasharray="3 6" />
        {all.map((s, i) => {
          const pts: [number, number, number][] = [];
          for (let k = 0; k + 2 < s.length; k += 3) pts.push([s[k], s[k + 1], s[k + 2]]);
          return <path key={i} d={strokeOutline(pts, width, false)} fill={color} />;
        })}
      </svg>
      {!all.length && <span className="pad-hint">{t('Распишитесь здесь')}</span>}
      {strokes.length > 0 && (
        <span className="pad-tools">
          <IconButton small icon="undo" label={t('Убрать последний штрих')} keys="Ctrl+Z" onClick={() => onStrokes(strokes.slice(0, -1))} />
          <IconButton small icon="trash" label={t('Начать заново')} onClick={() => onStrokes([])} />
        </span>
      )}
    </div>
  );
}
