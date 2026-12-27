import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type CSSProperties, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { closeToast, useToasts } from '@/app/toast';
import { num, t, texts } from '@/i18n';
import { INKS, MARKERS } from './colors';
import { Icon, type IconName } from './icons';
import { keyName } from './keys';
import { mine } from './taps';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { main?: boolean; quiet?: boolean; bad?: boolean; size?: 'small' | 'big'; wide?: boolean; icon?: IconName; busy?: boolean };

export function Button({ main, quiet, bad, size, wide, icon, busy, className, children, ...rest }: BtnProps) {
  const cls = ['btn', main && 'main', quiet && 'quiet', bad && 'bad', size, wide && 'wide', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} aria-busy={busy || undefined} {...rest}>
      {busy ? <Icon name="spinner" className="spin" /> : icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

type IBtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; pressed?: boolean; small?: boolean; keys?: string };

export function IconButton({ icon, label, pressed, small, keys, className, ...rest }: IBtnProps) {
  return (
    <button type="button" className={['ibtn', small && 'small', className].filter(Boolean).join(' ')} aria-label={label} data-tip={keys ? `${label} (${keyName(keys)})` : label} aria-pressed={pressed} {...rest}>
      <Icon name={icon} size={small ? 16 : 19} />
    </button>
  );
}

/** Подпись над полем становится его именем и для программ чтения с экрана */
const LabelId = createContext<string | undefined>(undefined);
const useName = (own?: string) => {
  const id = useContext(LabelId);
  return own ? { 'aria-label': own } : { 'aria-labelledby': id };
};

export function Field({ label, value, hint, error, children }: { label?: ReactNode; value?: ReactNode; hint?: ReactNode; error?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      {label && (
        <span className="lab" onClick={(e) => e.currentTarget.parentElement!.querySelector<HTMLElement>('.inp')?.focus()}>
          <span id={id}>{label}</span>
          {value !== undefined && <output>{value}</output>}
        </span>
      )}
      <LabelId value={label ? id : undefined}>{children}</LabelId>
      {error ? <p className="hint bad">{error}</p> : hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export function Input({ value, onValue, ...rest }: Omit<ComponentProps<'input'>, 'value'> & { value: string; onValue: (v: string) => void }) {
  return <input className="inp" data-focus={rest.autoFocus || undefined} value={value} onChange={(e) => onValue(e.target.value)} {...useName(rest['aria-label'])} {...rest} />;
}

export function TextArea({ value, onValue, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & { value: string; onValue: (v: string) => void }) {
  return <textarea className="inp" value={value} onChange={(e) => onValue(e.target.value)} {...useName(rest['aria-label'])} {...rest} />;
}

/** Число с единицей измерения. Пока человек печатает, не мешаем; границы проверяем, когда закончил. */
export function NumberInput({ value, onValue, min, max, step = 1, unit, label }: { value: number; onValue: (v: number) => void; min?: number; max?: number; step?: number; unit?: string; label?: string }) {
  const [text, setText] = useState(String(value));
  const live = useRef(false);
  const name = useName(label);
  useEffect(() => {
    if (!live.current) setText(num(value));
  }, [value]);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const set = (v: number) => onValue(+clamp(v).toFixed(3));
  return (
    <span className="with-unit">
      <input
        className="inp"
        inputMode="decimal"
        {...name}
        value={text}
        style={unit ? undefined : { paddingRight: 10 }}
        onFocus={() => (live.current = true)}
        onChange={(e) => {
          setText(e.target.value);
          const v = parseFloat(e.target.value.replace(',', '.'));
          if (!Number.isNaN(v) && clamp(v) === v) onValue(v);
        }}
        onBlur={() => {
          live.current = false;
          const v = parseFloat(text.replace(',', '.'));
          if (Number.isNaN(v)) setText(num(value));
          else {
            set(v);
            setText(num(+clamp(v).toFixed(3)));
          }
        }}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          const v = +clamp(value + d * step * (e.shiftKey ? 10 : 1)).toFixed(3);
          onValue(v);
          setText(num(v));
        }}
      />
      {unit && <span>{unit}</span>}
    </span>
  );
}

export function Slider({ value, onValue, min, max, step = 1, label, onCommit }: { value: number; onValue: (v: number) => void; min: number; max: number; step?: number; label: string; onCommit?: () => void }) {
  return (
    <input
      type="range" className="range" aria-label={label} min={min} max={max} step={step} value={value}
      style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
      onChange={(e) => onValue(+e.target.value)} onPointerUp={onCommit} onKeyUp={onCommit}
    />
  );
}

export type Choice<T extends string = string> = readonly [value: T, label: string];

export function Select<T extends string>({ value, onValue, options, label, groups }: { value: T; onValue: (v: T) => void; options?: readonly Choice<T>[]; groups?: { title: string; options: readonly Choice<T>[] }[]; label?: string }) {
  const list = (o: readonly Choice<T>[]) => o.map(([v, t]) => <option key={v} value={v}>{t}</option>);
  return (
    <select className="inp" {...useName(label)} value={value} onChange={(e) => onValue(e.target.value as T)}>
      {options && list(options)}
      {groups?.map((g) => <optgroup key={g.title} label={g.title}>{list(g.options)}</optgroup>)}
    </select>
  );
}

export function Segmented<T extends string>({ value, onValue, options, label }: { value: T; onValue: (v: T) => void; options: readonly (readonly [T, string, IconName?])[]; label: string }) {
  const name = useId();
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, t, icon]) => (
        <label key={v} data-tip={icon ? t : undefined}>
          <input type="radio" name={name} checked={value === v} onChange={() => onValue(v)} aria-label={t} />
          <span>{icon ? <Icon name={icon} /> : t}</span>
        </label>
      ))}
    </div>
  );
}

/** Переключатель. В длинном перечне (list) это строка с галочкой. */
export function Check({ value, onValue, children, hint, disabled, list }: { value: boolean; onValue: (v: boolean) => void; children: ReactNode; hint?: ReactNode; disabled?: boolean; list?: boolean }) {
  return (
    <label className={list ? 'choice' : 'check'}>
      <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onValue(e.target.checked)} />
      <span>
        {children}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

export { INKS, MARKERS };

export function ColorInput({ value, onValue, colors = INKS, none, label }: { value: string | undefined; onValue: (v: string) => void; colors?: string[]; none?: boolean; label: string }) {
  const custom = !!value && !colors.includes(value);
  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      {none && <button type="button" role="radio" aria-checked={!value} aria-label={t('Без цвета')} data-tip={t('Без цвета')} className="swatch none" onClick={() => onValue('')} />}
      {colors.map((c) => <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} className="swatch" style={{ background: c }} onClick={() => onValue(c)} />)}
      <span className="swatch pick" role="radio" aria-checked={custom} data-tip={t('Свой цвет')} style={custom ? { background: value } : undefined}>
        <input type="color" aria-label={t('Свой цвет')} value={/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '#1b2320'} onChange={(e) => onValue(e.target.value)} />
      </span>
    </div>
  );
}

const ANCHORS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'] as const;
const ANCHOR_NAMES = texts(['Слева сверху', 'Сверху по центру', 'Справа сверху', 'Слева посередине', 'В центре', 'Справа посередине', 'Слева снизу', 'Снизу по центру', 'Справа снизу']);

export function AnchorPicker({ value, onValue }: { value: string; onValue: (v: string) => void }) {
  return (
    <div className="anchors" role="radiogroup" aria-label={t('Место на странице')}>
      {ANCHORS.map((a, i) => <button key={a} type="button" role="radio" aria-checked={value === a} aria-label={ANCHOR_NAMES[i]} data-tip={ANCHOR_NAMES[i]} onClick={() => onValue(a)} />)}
    </div>
  );
}

export function Progress({ value, label }: { value?: number; label?: string }) {
  return (
    <div className={value ? 'bar' : 'bar soft'} role="progressbar" aria-label={label ?? t('Выполнение')} aria-valuenow={value ? Math.round(value * 100) : undefined} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${(value ?? 0) * 100}%` }} />
    </div>
  );
}

/** Верхнее из открытых окон. Меню, подсказки и сообщения живут в нём: всё, что снаружи, оказалось бы под ним. */
const upper = () => [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1) ?? document.body;
/** Сколько окон уже закрыли */
const useClosed = create<{ count: number }>()(() => ({ count: 0 }));

export function Modal({ title, onClose, children, foot, wide }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d || d.open) return;
    const own = d.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    d.showModal();
    // Окно само ставит фокус на крестик. Отдаём его полю, которое просило, или самому окну.
    (d.querySelector<HTMLElement>('[data-focus]') ?? own ?? d).focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => () => useClosed.setState((s) => ({ count: s.count + 1 })), []);
  return createPortal(
    <dialog
      ref={ref} tabIndex={-1} className={wide ? 'modal wide' : 'modal'} aria-label={title}
      onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }}
      onMouseDown={(e) => { if (e.target === ref.current) { const r = ref.current.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose(); } }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={mine}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <IconButton small icon="x" label={t('Закрыть')} onClick={onClose} />
      </div>
      <div className="modal-body">{children}</div>
      {foot && <div className="modal-foot">{foot}</div>}
    </dialog>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  keys?: string;
  bad?: boolean;
  off?: boolean;
  /** Пункт из выбора «одно из нескольких»: у включённого стоит галочка */
  on?: boolean;
  run: () => void;
}

/** Меню у кнопки или в точке клика */
export function Menu({ at, items, onClose }: { at: { x: number; y: number; w?: number; h?: number }; items: (MenuItem | null)[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  /** Где был фокус до меню */
  const back = useRef<HTMLElement | null>(null);
  // Место меню находит до первого показа. Прятать его на это время нельзя: невидимому фокус не достаётся, и клавиши идут мимо
  const [pos, setPos] = useState<CSSProperties>({ left: at.x, top: at.y + (at.h ?? 0) + 4 });
  useLayoutEffect(() => {
    back.current ??= document.activeElement as HTMLElement | null;
    const r = ref.current!.getBoundingClientRect();
    let x = at.x;
    let y = at.y + (at.h ?? 0) + 4;
    if (x + r.width > innerWidth - 8) x = Math.max(8, at.x + (at.w ?? 0) - r.width);
    if (y + r.height > innerHeight - 8) y = Math.max(8, at.y - r.height - 4);
    setPos({ left: x, top: y });
    ref.current!.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [at.x, at.y, at.w, at.h]);
  useEffect(() => {
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    addEventListener('pointerdown', out, true);
    addEventListener('blur', onClose);
    return () => {
      removeEventListener('pointerdown', out, true);
      removeEventListener('blur', onClose);
      if (back.current?.isConnected && document.activeElement === document.body) back.current.focus({ preventScroll: true });
    };
  }, [onClose]);
  const move = (d: number) => {
    const all = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    all[(all.indexOf(document.activeElement as HTMLElement) + d + all.length) % all.length]?.focus();
  };
  const host = upper();
  return createPortal(
    <div
      ref={ref} className="menu" role="menu" style={pos} onClick={mine}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      }}
    >
      {items.map((m, i) =>
        m ? (
          <button key={i} type="button" role={m.on === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={m.on} className={m.bad ? 'bad' : undefined} disabled={m.off} onClick={() => { onClose(); m.run(); }}>
            {m.on !== undefined && <Icon name="checkBold" size={14} style={{ visibility: m.on ? 'visible' : 'hidden' }} />}
            {m.icon && <Icon name={m.icon} />}
            {m.label}
            {m.keys && <kbd>{keyName(m.keys)}</kbd>}
          </button>
        ) : <hr key={i} />,
      )}
    </div>,
    host,
  );
}

export function useMenu(): { open: (items: (MenuItem | null)[]) => (e: React.MouseEvent) => void; node: ReactNode; on: boolean } {
  const [state, set] = useState<{ at: { x: number; y: number; w?: number; h?: number }; items: (MenuItem | null)[] } | null>(null);
  const close = useCallback(() => set(null), []);
  return {
    on: !!state,
    open: (items) => (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'contextmenu') return set({ at: { x: e.clientX, y: e.clientY }, items });
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      set({ at: { x: r.left, y: r.top, w: r.width, h: r.height }, items });
    },
    node: state && <Menu at={state.at} items={state.items} onClose={close} />,
  };
}

/** Одна подсказка на всё приложение: любой элемент с data-tip */
export function Tips() {
  const [tip, set] = useState<{ text: string; r: DOMRect } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  useEffect(() => {
    let timer = 0;
    const find = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip]');
    const show = (e: Event, wait: number) => {
      const el = find(e);
      clearTimeout(timer);
      if (!el) return set(null);
      timer = window.setTimeout(() => el.isConnected && set({ text: el.dataset.tip!, r: el.getBoundingClientRect() }), wait);
    };
    // Вслед за касанием iPhone шлёт движение мыши, которой у него нет
    const mouse = matchMedia('(any-hover: hover)');
    const over = (e: PointerEvent) => { if (e.pointerType === 'mouse' && mouse.matches) show(e, 420); };
    const focus = (e: FocusEvent) => { if ((e.target as Element).matches?.(':focus-visible')) show(e, 200); };
    const hide = () => { clearTimeout(timer); set(null); };
    addEventListener('pointerover', over);
    addEventListener('focusin', focus);
    addEventListener('pointerdown', hide, true);
    addEventListener('keydown', hide, true);
    addEventListener('scroll', hide, true);
    return () => {
      removeEventListener('pointerover', over);
      removeEventListener('focusin', focus);
      removeEventListener('pointerdown', hide, true);
      removeEventListener('keydown', hide, true);
      removeEventListener('scroll', hide, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!tip || !ref.current) return;
    const b = ref.current.getBoundingClientRect();
    const x = Math.min(innerWidth - b.width - 6, Math.max(6, tip.r.left + tip.r.width / 2 - b.width / 2));
    const y = tip.r.bottom + b.height + 10 > innerHeight ? tip.r.top - b.height - 7 : tip.r.bottom + 7;
    setPos({ left: x, top: y });
  }, [tip]);
  if (!tip?.text) return null;
  return createPortal(<div ref={ref} className="tip" role="tooltip" style={pos}>{tip.text}</div>, upper());
}

export function Toasts() {
  const list = useToasts((s) => s.list);
  // Окно закрылось вместе с сообщением, которое в нём показывали: ищем сообщению новое место
  useClosed();
  const host = upper();
  return createPortal(
    <div className="toasts" role="status" aria-live="polite" onClick={mine}>
      {list.map((x) => (
        <div key={x.id} className="toast">
          {x.kind !== 'info' && <Icon name={x.kind === 'good' ? 'checkCircle' : 'warning'} className={x.kind} />}
          <p>{x.text}</p>
          {x.action && <button type="button" className="do" onClick={() => { closeToast(x.id); x.action!.run(); }}>{x.action.label}</button>}
          <button type="button" aria-label={t('Закрыть сообщение')} onClick={() => closeToast(x.id)}><Icon name="x" size={16} style={{ marginTop: 0 }} /></button>
        </div>
      ))}
    </div>,
    host,
  );
}
