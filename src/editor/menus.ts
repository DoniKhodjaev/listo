import type { MenuItem } from '@/ui/kit';
import { toast, toastError } from '@/app/toast';
import { t } from '@/i18n';
import { pageOp, type PageOp } from './actions';
import { around, shift, type Point } from './geometry';
import { add, change, clone, copy, docOf, edit, remove, reorder, useEditor } from './state';

/** Последнее, что мы сами положили в буфер компьютера: по нему видно, чья вставка свежее */
let marked = '';

/** Скопировать выбранное. Возвращает подпись для буфера обмена или null, если копировать нечего. */
export function copyObjects(doc: string): string | null {
  const n = copy(doc);
  if (!n) return null;
  const list = useEditor.getState().clipboard;
  const words = list.map((o) => (o.kind === 'text' ? o.text : '')).filter(Boolean).join('\n');
  return (marked = words || t`Объектов из Оттиска: ${n}`);
}
export const isOurs = (text: string) => text === marked && useEditor.getState().clipboard.length > 0;

export function copyByMenu(doc: string): void {
  const text = copyObjects(doc);
  if (text) void navigator.clipboard?.writeText(text).catch(() => {});
}

/** Вставить скопированное: в точку под курсором или на то же место другой страницы */
export function pasteObjects(doc: string, page: number, at?: Point): void {
  const list = useEditor.getState().clipboard;
  if (!list.length) return;
  const box = around(list);
  const here = docOf(doc)?.objects.some((o) => o.page === page && list.some((c) => c.id === o.id || (c.kind === o.kind && Math.abs(c.x - o.x) < 1 && Math.abs(c.y - o.y) < 1)));
  const [dx, dy] = at ? [at[0] - box.x - box.w / 2, at[1] - box.y - box.h / 2] : here ? [14, 14] : [0, 0];
  const next = list.map((o) => clone(shift(o, dx, dy), { page }));
  add(doc, next);
  // Повторная вставка ложится лесенкой, а не стопкой
  if (!at) useEditor.setState({ clipboard: next });
}

export function objectMenu(doc: string): (MenuItem | null)[] {
  const d = docOf(doc);
  const ids = d?.selected ?? [];
  const locked = d?.objects.some((o) => ids.includes(o.id) && o.locked);
  return [
    { label: t('Вырезать'), icon: 'scissors', keys: 'Ctrl X', run: () => { copyByMenu(doc); remove(doc, ids); } },
    { label: t('Скопировать'), icon: 'copy', keys: 'Ctrl C', run: () => copyByMenu(doc) },
    { label: t('Дублировать'), icon: 'stack', keys: 'Ctrl D', run: () => duplicate(doc) },
    null,
    { label: t('На самый верх'), icon: 'stackFront', keys: 'Shift ]', run: () => reorder(doc, ids, 'front') },
    { label: t('Выше'), icon: 'arrowUp', keys: ']', run: () => reorder(doc, ids, 'up') },
    { label: t('Ниже'), icon: 'arrowDown', keys: '[', run: () => reorder(doc, ids, 'down') },
    { label: t('В самый низ'), icon: 'stackBack', keys: 'Shift [', run: () => reorder(doc, ids, 'back') },
    null,
    { label: locked ? t('Снять закрепление') : t('Закрепить'), icon: locked ? 'lockOpen' : 'lock', run: () => edit(doc, ids, (o) => ({ ...o, locked: !locked })) },
    { label: t('Удалить'), icon: 'trash', bad: true, keys: 'Delete', run: () => remove(doc, ids) },
  ];
}

export function duplicate(doc: string): void {
  const d = docOf(doc);
  const mine = d?.objects.filter((o) => d.selected.includes(o.id)) ?? [];
  if (mine.length) add(doc, mine.map((o) => clone(shift(o, 14, 14))));
}

const run = (doc: string, op: PageOp, page: number) => () => void pageOp(doc, op, page).catch(toastError);

export function pageMenu(doc: string, page: number, count: number): (MenuItem | null)[] {
  return [
    { label: t('Повернуть вправо'), icon: 'arrowClockwise', run: run(doc, 'right', page) },
    { label: t('Повернуть влево'), icon: 'arrowCounter', run: run(doc, 'left', page) },
    null,
    { label: t('Дублировать лист'), icon: 'copy', run: run(doc, 'copy', page) },
    { label: t('Пустой лист после этого'), icon: 'filePlus', run: run(doc, 'blank', page) },
    { label: t('Поднять'), icon: 'arrowUp', off: page === 0, run: run(doc, 'up', page) },
    { label: t('Опустить'), icon: 'arrowDown', off: page >= count - 1, run: run(doc, 'down', page) },
    null,
    { label: t('Убрать правки с листа'), icon: 'eraser', off: !docOf(doc)?.objects.some((o) => o.page === page) && !docOf(doc)?.erase[page], run: () => {
      change(doc, (d) => {
        const { [page]: _, ...erase } = d.erase;
        return { objects: d.objects.filter((o) => o.page !== page), erase, selected: [] };
      });
      toast(t`Правки с листа ${page + 1} убраны`);
    } },
    { label: t('Удалить лист'), icon: 'trash', bad: true, off: count < 2, run: run(doc, 'remove', page) },
  ];
}
