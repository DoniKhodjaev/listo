import { useEffect, useRef, useState } from 'react';
import { t } from '@/i18n';
import { call } from '@/worker/client';
import { Button, Check, ColorInput, Field, Input, Modal, Segmented, Slider } from '@/ui/kit';
import { Icon } from '@/ui/icons';
import { keyName } from '@/ui/keys';
import { touch } from '@/ui/system';
import type { Asset } from '../db';
import { chooseFiles } from '../desk';
import { saveAsset } from '../library';
import { readFiles } from '../read';
import { explain } from '../toast';

export interface Cleaned {
  png: Uint8Array;
  width: number;
  height: number;
}

interface Area { x: number; y: number; w: number; h: number }

/** Фото подписи или печати на бумаге → прозрачная картинка */
export function CleanPane({ onChange, ink }: { onChange: (r: Cleaned | null) => void; ink?: string[] }) {
  const [src, setSrc] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  const [threshold, setThreshold] = useState(0.5);
  const [softness, setSoftness] = useState(0.35);
  const [color, setColor] = useState('');
  const [crop, setCrop] = useState<Area | null>(null);
  const [out, setOut] = useState<{ url: string } | null>(null);
  const [error, setError] = useState('');
  const turn = useRef(0);
  const from = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const take = async (file?: File) => {
    const [f] = await readFiles(file ? [file] : []);
    if (!f) return;
    setCrop(null);
    setSrc({ bytes: f.bytes, url: URL.createObjectURL(f.file) });
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) {
        e.preventDefault();
        e.stopPropagation();
        void take(f);
      }
    };
    addEventListener('paste', paste, true);
    return () => removeEventListener('paste', paste, true);
  }, []);
  useEffect(() => {
    if (!src) return;
    const my = ++turn.current;
    const t = setTimeout(() => {
      call('clearImage', [src.bytes, { threshold: 0.9 - threshold * 0.55, softness: 0.04 + softness * 0.4, ink: color || undefined, trim: true, crop: crop ?? undefined, max: 1600 }]).then(
        (r) => {
          if (my !== turn.current) return;
          setError('');
          setOut({ url: URL.createObjectURL(new Blob([r.png as BlobPart], { type: 'image/png' })) });
          onChange(r);
        },
        (e) => {
          if (my !== turn.current) return;
          setError(explain(e));
          onChange(null);
        },
      );
    }, 180);
    return () => clearTimeout(t);
  }, [src, threshold, softness, color, crop]); // eslint-disable-line

  const at = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };

  if (!src) {
    return (
      <button type="button" className="filebox" style={{ minHeight: 150, justifyContent: 'center', flexDirection: 'column' }} onClick={async () => take((await chooseFiles('image/*,.heic', false))[0])} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void take(e.dataTransfer.files[0]); }}>
        <Icon name="camera" size={28} />
        <span style={{ flex: 'none', whiteSpace: 'normal', textAlign: 'center' }}>{touch ? t('Выберите фото или снимите его.') : t`Выберите фото или вставьте его через ${keyName('Ctrl+V')}.`}<br />{t('Лучше всего выходит тёмная ручка на белом листе.')}</span>
      </button>
    );
  }
  return (
    <>
      <div className="two">
        <div>
          <p className="hint" style={{ marginBottom: 6 }}>{t('Обведите нужное место, если на фото есть лишнее')}</p>
          <div
            ref={box} className="clean-src"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = at(e); setCrop(null); }}
            onPointerMove={(e) => { if (!from.current) return; const p = at(e); const a = from.current; const w = Math.abs(p.x - a.x); const h = Math.abs(p.y - a.y); if (w > 0.02 && h > 0.02) setCrop({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w, h }); }}
            onPointerUp={() => (from.current = null)}
          >
            <img src={src.url} alt={t('Исходное фото')} draggable={false} />
            {crop && <i style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }} />}
          </div>
        </div>
        <div>
          <p className="hint" style={{ marginBottom: 6 }}>{t('Так ляжет на документ')}</p>
          <div className="clean-out">{error ? <p className="note bad">{error}</p> : out && <img src={out.url} alt={t('Без фона')} />}</div>
        </div>
      </div>
      <div className="two">
        <Field label={t('Сколько фона убрать')}><Slider label={t('Сколько фона убрать')} value={threshold} onValue={setThreshold} min={0} max={1} step={0.02} /></Field>
        <Field label={t('Мягкость краёв')}><Slider label={t('Мягкость')} value={softness} onValue={setSoftness} min={0} max={1} step={0.02} /></Field>
      </div>
      <Field label={t('Цвет чернил')} hint={t('Без цвета останется как на фото')}><ColorInput label={t('Цвет чернил')} value={color} onValue={setColor} colors={ink} none /></Field>
      <Button size="small" icon="image" onClick={async () => take((await chooseFiles('image/*,.heic', false))[0])}>{t('Другое фото')}</Button>
    </>
  );
}

export function CleanMaker({ onClose, onDone }: { onClose: () => void; onDone: (a: Asset) => void }) {
  const [r, set] = useState<Cleaned | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<'stamp' | 'signature' | 'clip'>('stamp');
  const [round, setRound] = useState(false);
  return (
    <Modal wide title={t('Вырезать с фотографии')} onClose={onClose} foot={<><Button onClick={onClose}>{t('Отмена')}</Button><Button main disabled={!r} onClick={() => r && onDone(saveAsset({ type, name: name.trim() || t('С фотографии'), bytes: r.png, mime: 'image/png', width: 113, height: round ? 113 : (113 * r.height) / r.width }))}>{t('Сохранить в библиотеку')}</Button></>}>
      <CleanPane onChange={set} ink={['#2b3fa8', '#1b2320', '#bf3420']} />
      <Field label={t('Что это')}><Segmented label={t('Что это')} value={type} onValue={setType} options={[['stamp', t('Печать')], ['signature', t('Подпись')], ['clip', t('Другое')]]} /></Field>
      {type === 'stamp' && <Check value={round} onValue={setRound} hint={t('Если печать снята под углом и сплющилась')}>{t('Сделать круглой')}</Check>}
      <Field label={t('Название')}><Input value={name} onValue={setName} placeholder={t('Печать отдела')} /></Field>
    </Modal>
  );
}
