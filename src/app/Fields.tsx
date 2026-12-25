import { useEffect, useRef, useState } from 'react';
import { redactLabels } from './labels';
import { FONT_FAMILIES } from '@/core/fonts';
import type { Layer } from '@/core/layers';
import { PAPER } from '@/core/pages';
import { t, texts } from '@/i18n';
import { BLENDS } from '@/tools/blends';
import type { FieldDef, FileValue, Opts } from '@/tools/types';
import { OCR_LANGS } from '@/services/langs';
import { call } from '@/worker/client';
import { AnchorPicker, Button, Check, ColorInput, Field, IconButton, Input, NumberInput, Segmented, Select, Slider, TextArea, type Choice } from '@/ui/kit';
import { Icon } from '@/ui/icons';
import { AssetField } from './AssetField';
import { chooseFiles, toPdfFile, type DeskFile } from './desk';
import { PagePicker } from './PagePicker';

export const FONT_GROUPS = texts([
  { title: 'Для текста', options: FONT_FAMILIES.filter((f) => f.kind !== 'hand').map((f): Choice => [f.id, f.title.replace(/ \(.*/, '')]) },
  { title: 'Рукописные', options: FONT_FAMILIES.filter((f) => f.kind === 'hand').map((f): Choice => [f.id, f.title]) },
]);

const PAPERS = Object.keys(PAPER).map((k): Choice => [k, k]);

interface Props {
  fields: FieldDef[];
  value: Opts;
  onChange: (patch: Opts) => void;
  /** Файл, по которому показываем листы при выборе страниц */
  file?: DeskFile;
}

export function Fields({ fields, value, onChange, file }: Props) {
  return (
    <>
      {fields.filter((f) => !f.when || f.when(value)).map((f) => <One key={f.k} def={f} value={value} onChange={onChange} file={file} />)}
    </>
  );
}

function One({ def: f, value: o, onChange, file }: { def: FieldDef } & Omit<Props, 'fields'>) {
  const v = o[f.k];
  const set = (x: unknown) => onChange({ [f.k]: x });
  const wrap = (node: React.ReactNode, out?: React.ReactNode) => <Field label={f.label} hint={f.hint} value={out}>{node}</Field>;
  switch (f.t) {
    case 'text': return wrap(<Input value={v ?? ''} onValue={set} placeholder={f.placeholder} aria-label={f.label} />);
    case 'password': return wrap(<Password value={v ?? ''} onValue={set} placeholder={f.placeholder} label={f.label ?? ''} />);
    case 'area': return wrap(<TextArea value={v ?? ''} onValue={set} placeholder={f.placeholder} rows={f.rows ?? 3} aria-label={f.label} />);
    case 'number': return wrap(<NumberInput value={+v || 0} onValue={set} min={f.min} max={f.max} step={f.step} unit={f.unit} label={f.label} />);
    case 'slider': return wrap(<Slider value={+v || 0} onValue={set} min={f.min} max={f.max} step={f.step} label={f.label ?? ''} />, f.show?.(+v || 0) ?? v);
    case 'select': return wrap(<Select value={String(v)} onValue={set} options={f.options} label={f.label} />);
    case 'seg': return wrap(<Segmented value={String(v)} onValue={set} options={f.options} label={f.label ?? ''} />);
    case 'check': return <Check value={!!v} onValue={set} hint={f.hint}>{f.label}</Check>;
    case 'color': return wrap(<ColorInput value={v} onValue={set} colors={f.colors} none={f.none} label={f.label ?? t('Цвет')} />);
    case 'anchor': return wrap(<AnchorPicker value={v} onValue={set} />);
    case 'font': return wrap(<Select value={v} onValue={set} groups={FONT_GROUPS} label={f.label} />);
    case 'blend': return wrap(<Select value={v} onValue={set} groups={BLENDS} label={f.label} />);
    case 'paper': return wrap(<Select value={v} onValue={set} options={[...(f.extra ?? []), ...PAPERS]} label={f.label} />);
    case 'pages': return wrap(<PagesInput value={v ?? ''} onValue={set} file={file} all={f.all} label={f.label ?? t('Страницы')} />);
    case 'template': return wrap(<TemplateInput value={v ?? ''} onValue={set} tokens={f.tokens} rows={f.rows} label={f.label ?? ''} />);
    case 'file': return wrap(<FileInput value={v} onValue={set} accept={f.accept} />);
    case 'files': return wrap(<FilesInput value={v ?? []} onValue={set} />);
    case 'asset': return wrap(<AssetField value={v} onValue={set} types={f.types} />);
    case 'langs': return wrap(<Langs value={v ?? []} onValue={set} />);
    case 'patterns': return wrap(<Patterns value={v ?? []} onValue={set} />);
    case 'layers': return wrap(<Layers value={v ?? {}} onValue={set} file={file} />);
    case 'note': return <p className="note">{f.text}</p>;
  }
}

function Password({ value, onValue, placeholder, label }: { value: string; onValue: (v: string) => void; placeholder?: string; label: string }) {
  const [show, setShow] = useState(false);
  return (
    <span style={{ display: 'flex', gap: 4 }}>
      <Input type={show ? 'text' : 'password'} value={value} onValue={onValue} placeholder={placeholder} autoComplete="new-password" aria-label={label} />
      <IconButton icon={show ? 'eyeSlash' : 'eye'} label={show ? t('Скрыть пароль') : t('Показать пароль')} onClick={() => setShow(!show)} />
    </span>
  );
}

export function PagesInput({ value, onValue, file, all, label }: { value: string; onValue: (v: string) => void; file?: DeskFile; all?: boolean; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span style={{ display: 'flex', gap: 6 }}>
        <Input value={value} onValue={onValue} placeholder={all ? t('Все. Или например: 1-3, 5, 8-') : t('Например: 1-3, 5, 8-')} aria-label={label} />
        {file?.kind === 'pdf' && !!file.pages && <IconButton icon="selection" label={t('Выбрать на листах')} onClick={() => setOpen(true)} />}
      </span>
      <span className="tokens">
        {all && <button type="button" className="token" onClick={() => onValue('')}>{t('все')}</button>}
        {[t('нечётные'), t('чётные'), t('первая'), t('последняя')].map((w) => <button key={w} type="button" className="token" onClick={() => onValue(w)}>{w}</button>)}
      </span>
      {open && file && <PagePicker file={file} value={value} onClose={() => setOpen(false)} onValue={onValue} />}
    </>
  );
}

function TemplateInput({ value, onValue, tokens, rows, label }: { value: string; onValue: (v: string) => void; tokens: readonly Choice[]; rows?: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const put = (t: string) => {
    const el = ref.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    const at = el?.selectionStart ?? value.length;
    const to = el?.selectionEnd ?? at;
    onValue(value.slice(0, at) + t + value.slice(to));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + t.length, at + t.length);
    });
  };
  const [focus, setFocus] = useState(false);
  return (
    <div ref={ref} style={{ display: 'grid', gap: 5 }} onFocus={() => setFocus(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false); }}>
      {rows ? <TextArea value={value} onValue={onValue} rows={rows} aria-label={label} /> : <Input value={value} onValue={onValue} aria-label={label} />}
      {(focus || !!rows) && (
        <span className="tokens">
          {tokens.map(([t, name]) => <button key={t} type="button" className="token" data-tip={t} onClick={() => put(t)}>{name}</button>)}
        </span>
      )}
    </div>
  );
}

function FileInput({ value, onValue, accept }: { value?: FileValue; onValue: (v: FileValue | undefined) => void; accept: string }) {
  const take = async (files: Iterable<File>) => {
    const [f] = files;
    if (f) onValue({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  };
  return (
    <div style={{ display: 'flex', gap: 4 }} onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void take(e.dataTransfer.files); }}>
      <button type="button" className={value ? 'filebox full' : 'filebox'} onClick={async () => take(await chooseFiles(accept, false))}>
        <Icon name={value ? 'file' : 'upload'} />
        <span>{value?.name ?? t`Выбрать файл ${accept.split(',').slice(0, 3).join(', ')}`}</span>
      </button>
      {value && <IconButton icon="x" label={t('Убрать файл')} onClick={() => onValue(undefined)} style={{ alignSelf: 'center' }} />}
    </div>
  );
}

function FilesInput({ value, onValue }: { value: FileValue[]; onValue: (v: FileValue[]) => void }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {value.map((f, i) => (
        <span key={i} className="filebox full">
          <Icon name="file" />
          <span>{f.name}</span>
          <IconButton small icon="x" label={t`Убрать ${f.name}`} onClick={() => onValue(value.filter((_, k) => k !== i))} />
        </span>
      ))}
      <Button icon="plus" onClick={async () => {
        const list = await chooseFiles();
        const read = await Promise.all(list.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
        onValue([...value, ...read]);
      }}>{t('Выбрать файлы')}</Button>
    </div>
  );
}

export function Langs({ value, onValue }: { value: string[]; onValue: (v: string[]) => void }) {
  const name = (c: string) => OCR_LANGS.find(([x]) => x === c)?.[1] ?? c;
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <span className="tokens">
        {value.map((c) => (
          <button key={c} type="button" className="token" style={{ display: 'inline-flex', gap: 4, alignItems: 'center', background: 'var(--accent-wash)', color: 'var(--accent-ink)', padding: '4px 8px' }} aria-label={t`Убрать ${name(c)}`} onClick={() => onValue(value.filter((x) => x !== c))}>
            {name(c)}<Icon name="x" size={12} />
          </button>
        ))}
      </span>
      <Select value="" onValue={(c) => c && onValue([...value, c])} label={t('Добавить язык')} options={[['', t('Добавить язык')], ...OCR_LANGS.filter(([c]) => !value.includes(c))]} />
    </div>
  );
}

function Patterns({ value, onValue }: { value: string[]; onValue: (v: string[]) => void }) {
  return (
    <div>
      {redactLabels().map(([k, title]) => <Check list key={k} value={value.includes(k)} onValue={(on) => onValue(on ? [...value, k] : value.filter((x) => x !== k))}>{title}</Check>)}
    </div>
  );
}

/** Слои открытого файла. Выбор хранится по названиям, поэтому подходит и остальным файлам пачки. */
function Layers({ value, onValue, file }: { value: Record<string, boolean>; onValue: (v: Record<string, boolean>) => void; file?: DeskFile }) {
  const [list, setList] = useState<Layer[] | null>(null);
  const ready = file?.kind === 'pdf' && !file.locked;
  useEffect(() => {
    let live = true;
    setList(null);
    if (ready) call('layerList', [toPdfFile(file)]).then((l) => live && setList(l), () => live && setList([]));
    return () => { live = false; };
  }, [file?.bytes, ready]); // eslint-disable-line
  if (!ready) return <p className="note">{t('Положите файл на стол, и здесь появятся его слои.')}</p>;
  if (!list) return <p className="note">{t('Ищу слои')}</p>;
  if (!list.length) return <p className="note">{t`В «${file.name}» слоёв нет. Они бывают в чертежах, картах и макетах.`}</p>;
  const every = (on: boolean) => onValue({ ...value, ...Object.fromEntries(list.map((l) => [l.name, on])) });
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {list.length > 1 && (
        <span className="tokens">
          <button type="button" className="token" onClick={() => every(true)}>{t('показать все')}</button>
          <button type="button" className="token" onClick={() => every(false)}>{t('спрятать все')}</button>
        </span>
      )}
      <div style={{ maxHeight: 340, overflow: 'auto' }}>
        {list.map((l) => <Check list key={l.name} value={value[l.name] ?? l.on} onValue={(on) => onValue({ ...value, [l.name]: on })}>{l.name}</Check>)}
      </div>
    </div>
  );
}
