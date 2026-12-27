import { create } from 'zustand';
import { notLoaded, saysNotLoaded } from '@/core/env';
import { t } from '@/i18n';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'good' | 'bad';
  action?: { label: string; run: () => void };
}

export const useToasts = create<{ list: Toast[] }>()(() => ({ list: [] }));
let seq = 0;

export function toast(text: string, o: { kind?: Toast['kind']; action?: Toast['action']; ms?: number } = {}): void {
  const t: Toast = { id: ++seq, text, kind: o.kind ?? 'info', action: o.action };
  useToasts.setState((s) => ({ list: [...s.list.filter((x) => x.text !== text), t].slice(-4) }));
  setTimeout(() => closeToast(t.id), o.ms ?? (o.kind === 'bad' || o.action ? 9000 : 4500));
}

export const closeToast = (id: number) => useToasts.setState((s) => ({ list: s.list.filter((x) => x.id !== id) }));

export const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError';

/** Что сказать человеку. У своих ошибок есть код и понятный текст, остальные приходят от движков и браузера по-английски. */
export function explain(e: unknown): string {
  const x = e as Error & { code?: unknown; told?: boolean };
  // У ошибок браузера код бывает числом
  if (typeof x?.code === 'string') return x.message;
  // О своей ошибке программа уже всё сказала человеку: искать её причину в коде незачем
  if (x?.told) return t`Не получилось: ${x.message}`;
  console.error(e);
  const text = x?.message || String(e);
  if (/[а-яё]/i.test(text)) return t`Не получилось: ${text}`;
  if (saysNotLoaded(text)) return notLoaded().message;
  if (x?.name === 'QuotaExceededError') return t('На диске не хватает места. Освободите его и повторите.');
  if (x?.name === 'NotAllowedError') return t('Браузер не дал доступ. Разрешите его в настройках сайта и повторите.');
  return t`Не получилось. Если файл повреждён, сначала почините его инструментом «Починить». Подробность: ${text}`;
}

export function toastError(e: unknown): void {
  if (!isAbort(e)) toast(explain(e), { kind: 'bad' });
}
