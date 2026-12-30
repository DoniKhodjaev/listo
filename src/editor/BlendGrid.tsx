import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { Obj } from '@/core/ops/bake';
import type { Blend } from '@/core/light';
import { perLang, t } from '@/i18n';
import { BLENDS } from '@/tools/blends';
import { bitmapUrl } from '@/ui/bitmap';
import { viewNow } from './files';
import { outer } from './geometry';
import { useInked } from './ink';
import { ObjectView } from './ObjectView';
import type { Doc } from './state';

const SIZE = 58;
const modes = perLang(() => BLENDS.flatMap((g) => g.options.map(([v, t]) => [v as Blend, t.replace(/:.*/, '')] as const)));

/** Шестнадцать видов наложения на настоящем куске страницы: видно, что получится, до щелчка */
export function BlendGrid({ d, o: now, onValue }: { d: Doc; o: Obj; onValue: (v: Blend) => void }) {
  const o = useDeferredValue(now);
  const [hover, setHover] = useState<Blend | null>(null);
  const [back, setBack] = useState('');
  const view = viewNow(d.source);
  const { erase } = useInked(d.id, o.page);
  const info = view?.pages[o.page];
  const area = useMemo(() => {
    if (!info) return null;
    const b = outer(o);
    const side = Math.max(24, Math.min(Math.max(b.w, b.h) * 1.12, info.width, info.height));
    const hold = (v: number, max: number) => Math.min(Math.max(0, v), max - side);
    return { x: Math.round(hold(b.x + b.w / 2 - side / 2, info.width)), y: Math.round(hold(b.y + b.h / 2 - side / 2, info.height)), w: side, h: side };
  }, [info, o.page, Math.round(o.x / 3), Math.round(o.y / 3), Math.round(o.w), Math.round(o.h), o.angle]); // eslint-disable-line

  useEffect(() => {
    if (!view || !area) return;
    const stop = new AbortController();
    const t = setTimeout(() => {
      view.render(o.page, (SIZE * Math.min(2, devicePixelRatio)) / area.w, { region: area, erase }, 3, stop.signal).then(bitmapUrl).then((url) => {
        if (stop.signal.aborted) URL.revokeObjectURL(url);
        else setBack(url);
      }, () => {});
    }, 160);
    return () => {
      stop.abort();
      clearTimeout(t);
    };
  }, [view, area, o.page, erase]);
  // Прежний кусок страницы отпускаем, когда на экране уже новый
  useEffect(() => () => URL.revokeObjectURL(back), [back]);

  const value = now.blend ?? 'normal';
  if (!area) return null;
  const local = { ...o, x: o.x - area.x, y: o.y - area.y, hidden: false } as Obj;
  return (
    <div className="field">
      <span className="lab">{t('Наложение')}<output>{modes().find(([v]) => v === (hover ?? value))![1]}</output></span>
      <div className="blends" role="radiogroup" aria-label={t('Наложение')} onPointerLeave={() => setHover(null)}>
        {modes().map(([mode, title]) => (
          <button key={mode} type="button" role="radio" aria-checked={value === mode} aria-label={title} onPointerEnter={() => setHover(mode)} onFocus={() => setHover(mode)} onBlur={() => setHover(null)} onClick={() => onValue(mode)}>
            <span style={{ backgroundImage: back ? `url(${back})` : undefined }}><ObjectView o={{ ...local, blend: mode === 'normal' ? undefined : mode }} z={SIZE / area.w} doc={d.id} quiet /></span>
          </button>
        ))}
      </div>
    </div>
  );
}
