import { useEffect, useRef, useState } from 'react';
import type { StampSpec } from '@/core/ops/stamp-maker';
import { mm } from '@/core/pages';
import { t, texts } from '@/i18n';
import { call } from '@/worker/client';
import { Button, Check, ColorInput, Field, Input, Modal, NumberInput, Segmented, Select, Slider, TextArea } from '@/ui/kit';
import { FONT_GROUPS } from '../Fields';
import { AssetImage } from '../AssetField';
import { saveAsset } from '../library';
import { uid, type Asset } from '../db';
import { explain, toastError } from '../toast';

const INK = ['#2b3fa8', '#3a2f8f', '#bf3420', '#1a6e47', '#1b2320'];

/** Готовые заготовки. Гербов и чужих организаций здесь нет намеренно. */
const PRESETS: { name: string; spec: StampSpec }[] = texts([
  { name: 'Организация', spec: { shape: 'round', color: '#2b3fa8', size: 40, ring: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ', ring2: 'ОГРН 0000000000000 * ГОРОД', center: '«НАЗВАНИЕ»', big: true, border: 2, star: true, bold: true, font: 'arial' } },
  { name: 'Предприниматель', spec: { shape: 'round', color: '#2b3fa8', size: 38, ring: 'ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ', ring2: 'ИНН 000000000000', center: 'Фамилия\nИмя\nОтчество', big: false, border: 2, star: true, bold: true, font: 'arial' } },
  { name: 'Штамп', spec: { shape: 'rect', color: '#2b3fa8', size: 60, height: 26, ring: '', center: 'ВХОДЯЩИЙ\n№ __________\n«___» __________ 20__ г.', big: true, border: 1, star: false, bold: true, font: 'arial', radius: 1.5 } },
  { name: 'Копия верна', spec: { shape: 'rect', color: '#3a2f8f', size: 48, height: 13, ring: '', center: 'КОПИЯ ВЕРНА', big: true, border: 1, star: false, bold: true, font: 'arial', radius: 0 } },
  { name: 'Оплачено', spec: { shape: 'rect', color: '#1a6e47', size: 48, height: 16, ring: '', center: 'ОПЛАЧЕНО', big: true, border: 2, star: false, bold: true, font: 'arial', radius: 2 } },
  { name: 'Отдел', spec: { shape: 'triangle', color: '#2b3fa8', size: 42, height: 37, ring: '', center: 'ОТДЕЛ\nКАДРОВ', big: false, border: 2, star: false, bold: true, font: 'arial' } },
  { name: 'Овальная', spec: { shape: 'oval', color: '#2b3fa8', size: 48, height: 32, ring: 'ДЛЯ ДОКУМЕНТОВ', center: 'АРХИВ', big: true, border: 2, star: true, bold: true, font: 'arial' } },
]);

export function StampMaker({ onClose, onDone, edit }: { onClose: () => void; onDone: (a: Asset) => void; edit?: Asset }) {
  const old = edit?.spec as { spec: StampSpec; wear: number; seed: number } | undefined;
  const [spec, setSpec] = useState<StampSpec>(old?.spec ?? PRESETS[0].spec);
  const [wear, setWear] = useState(old?.wear ?? 0.25);
  const [seed, setSeed] = useState(old?.seed ?? 7);
  const [name, setName] = useState(edit?.name ?? '');
  const [shot, setShot] = useState<{ id: string; bytes: Uint8Array; mime: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const put = (p: Partial<StampSpec>) => setSpec((s) => ({ ...s, ...p }));

  const build = async (dpi: number) => {
    const pdf = await call('makeStamp', [spec]);
    if (!wear) return { bytes: pdf, mime: 'application/pdf' };
    const r = await call('wornStamp', [pdf, { strength: wear, seed, dpi }]);
    return { bytes: r.png, mime: 'image/png' };
  };

  useEffect(() => {
    const my = ++turn.current;
    const t = setTimeout(() => {
      build(200).then((r) => { if (my === turn.current) { setShot({ id: uid(), ...r }); setError(''); } }, (e) => my === turn.current && setError(explain(e)));
    }, 160);
    return () => clearTimeout(t);
  }, [spec, wear, seed]); // eslint-disable-line

  const save = async () => {
    setBusy(true);
    try {
      const r = await build(600);
      const h = spec.shape === 'round' ? spec.size : spec.height ?? spec.size * 0.6;
      onDone(saveAsset({ id: edit?.id, type: 'stamp', name: name.trim() || spec.center.split('\n')[0].trim() || t('Печать'), ...r, width: mm(spec.size), height: mm(h), spec: { spec, wear, seed } }));
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };
  const flat = spec.shape === 'rect' || spec.shape === 'triangle';

  return (
    <Modal wide title={t('Печать')} onClose={onClose} foot={<><Button onClick={onClose}>{t('Отмена')}</Button><Button main busy={busy} disabled={!!error} onClick={save}>{t('Сохранить печать')}</Button></>}>
      <div className="maker">
        <div className="maker-view">
          <div className="sheet maker-sheet">{shot && <AssetImage asset={shot} />}</div>
          {error && <p className="note bad">{error}</p>}
          <div className="tokens" aria-label={t('Заготовки')}>
            {PRESETS.map((p) => <button key={p.name} type="button" className="token" onClick={() => setSpec(p.spec)}>{p.name}</button>)}
          </div>
        </div>
        <div className="maker-form">
          <Field label={t('Форма')}><Segmented label={t('Форма')} value={spec.shape} onValue={(shape) => put({ shape, height: shape === 'round' ? undefined : spec.height ?? Math.round(spec.size * 0.6) })} options={[['round', t('Круглая')], ['oval', t('Овальная')], ['rect', t('Прямоугольная')], ['triangle', t('Треугольная')]]} /></Field>
          {!flat && <Field label={t('По кругу')}><Input value={spec.ring} onValue={(ring) => put({ ring })} /></Field>}
          {spec.shape === 'round' && <Field label={t('Второй круг')} hint={t('Звёздочка * разделяет части')}><Input value={spec.ring2 ?? ''} onValue={(ring2) => put({ ring2 })} /></Field>}
          <Field label={t('В середине')}><TextArea rows={3} value={spec.center} onValue={(center) => put({ center })} /></Field>
          <Check value={!!spec.big} onValue={(big) => put({ big })}>{t('Первая строка крупнее')}</Check>
          <div className="two">
            <Field label={spec.shape === 'round' ? t('Диаметр') : t('Ширина')}><NumberInput value={spec.size} onValue={(size) => put({ size })} min={10} max={120} unit={t('мм')} /></Field>
            {spec.shape !== 'round' && <Field label={t('Высота')}><NumberInput value={spec.height ?? 20} onValue={(height) => put({ height })} min={6} max={120} unit={t('мм')} /></Field>}
          </div>
          <Field label={t('Рамка')}><Segmented label={t('Рамка')} value={String(spec.border)} onValue={(b) => put({ border: +b as 1 | 2 | 3 })} options={[['1', t('Одна линия')], ['2', t('Две')], ['3', t('Три')]]} /></Field>
          <Field label={t('Шрифт')}><Select value={spec.font} onValue={(font) => put({ font })} groups={FONT_GROUPS} label={t('Шрифт')} /></Field>
          <Field label={t('Чернила')}><ColorInput label={t('Чернила')} value={spec.color} onValue={(color) => put({ color })} colors={INK} /></Field>
          <Check value={!!spec.solid} onValue={(solid) => put({ solid })}>{t('Белые буквы на цветном')}</Check>
          <Field label={t('Износ оттиска')} value={wear ? `${Math.round(wear * 100)}%` : t('идеально ровный')} hint={wear ? undefined : t('Без износа печать останется векторной и резкой при любом увеличении')}><Slider label={t('Износ')} value={wear} onValue={setWear} min={0} max={1} step={0.05} /></Field>
          {wear > 0 && <Button size="small" icon="arrowClockwise" onClick={() => setSeed(Math.floor(Math.random() * 1e6))}>{t('Другой рисунок чернил')}</Button>}
          <Field label={t('Название в библиотеке')}><Input value={name} onValue={setName} placeholder={spec.center.split('\n')[0]} /></Field>
        </div>
      </div>
    </Modal>
  );
}
