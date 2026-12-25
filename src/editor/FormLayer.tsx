import type { FieldInfo, FieldValue } from '@/core/ops/forms';
import { t } from '@/i18n';
import { Icon } from '@/ui/icons';
import { change, useEditor } from './state';

/** Поля самого документа: печатаем прямо в них, Tab ведёт к следующему */
export function FormLayer({ doc, page, z, fields, live }: { doc: string; page: number; z: number; fields: FieldInfo[]; live: boolean }) {
  const values = useEditor((s) => s.docs[doc]?.values);
  return fields.map((f) => f.places.map((p, i) => {
    if (p.page !== page || f.readOnly || f.kind === 'button') return null;
    const value = values?.[f.name] ?? f.value;
    const touched = values?.[f.name] !== undefined;
    const set = (v: FieldValue) => change(doc, (d) => ({ values: { ...d.values, [f.name]: v } }), `value:${f.name}`);
    const { box } = p;
    const size = f.multiline ? Math.min(12, box.h * 0.3) : Math.min(12, box.h * 0.68);
    const style = { left: box.x * z, top: box.y * z, width: box.w * z, height: box.h * z, fontSize: Math.max(4, size) * z, pointerEvents: live ? undefined : ('none' as const) };
    // По букве в клетку: шаг букв равен ширине клетки
    const step = f.comb && f.maxLength ? box.w / f.maxLength : 0;
    if (step) Object.assign(style, { fontFamily: 'Consolas, "Courier New", monospace', letterSpacing: (step - Math.max(4, size) * 0.55) * z, paddingLeft: ((step - Math.max(4, size) * 0.55) / 2) * z, paddingRight: 0 });
    const shared = { className: touched ? 'ff on' : 'ff', style, 'aria-label': f.name, 'data-tip': f.required ? t`${f.name}: обязательно` : f.name };
    const key = `${f.name}.${i}`;
    switch (f.kind) {
      case 'text': return f.multiline
        ? <textarea key={key} {...shared} maxLength={f.maxLength} value={String(value ?? '')} onChange={(e) => set(e.target.value)} />
        : <input key={key} {...shared} maxLength={f.maxLength} value={String(value ?? '')} onChange={(e) => set(e.target.value)} />;
      case 'check': return <button key={key} type="button" role="checkbox" aria-checked={!!value} {...shared} className={`ff tick${touched ? ' on' : ''}`} onClick={() => set(!value)}>{touched && value ? <Icon name="checkBold" size={box.h * z * 0.8} /> : null}</button>;
      case 'radio': {
        const own = f.options?.[i] ?? '';
        const on = value === own;
        return <button key={key} type="button" role="radio" aria-checked={on} {...shared} className={`ff tick round${touched ? ' on' : ''}`} data-tip={own} onClick={() => set(own)}>{touched && on ? <i /> : null}</button>;
      }
      case 'select': return (
        <select key={key} {...shared} value={String(value ?? '')} onChange={(e) => set(e.target.value)}>
          <option value="" />
          {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
      case 'list': return (
        <select key={key} multiple {...shared} value={Array.isArray(value) ? value : [String(value)]} onChange={(e) => set([...e.target.selectedOptions].map((o) => o.value))}>
          {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
      case 'signature': return <button key={key} type="button" {...shared} className="ff sign" onClick={() => useEditor.setState({ tool: 'sign', placing: null, spot: { doc, page, box } })}><Icon name="signature" size={Math.min(28, box.h * z * 0.6)} />{t('Поставить подпись')}</button>;
    }
  }));
}
