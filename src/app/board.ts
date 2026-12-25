import { create } from 'zustand';
import { baseName } from '@/core/pages';
import type { PlanPage } from '@/core/ops/compose';
import { t } from '@/i18n';
import { call } from '@/worker/client';
import { uid } from './db';
import { addBytes, dropView, fileById, toPdfFile, updateFile, useDesk, type DeskFile } from './desk';

/**
 * Доска страниц: документы лежат стопками, листы можно перекладывать между ними.
 * Исходники неизменны. Когда файл на столе обновился, появляется новый исходник,
 * а страницы, уже унесённые в другие стопки, продолжают смотреть на старый.
 */
export interface Leaf {
  id: string;
  /** Ключ исходника; пусто — чистый лист */
  source: string;
  page: number;
  turn: number;
  size?: [number, number];
}

export interface Stack {
  id: string;
  name: string;
  /** Файл на столе, который эта стопка представляет */
  file?: string;
  leaves: Leaf[];
  /** Как лежало сразу после открытия: по нему видно, есть ли что сохранять */
  first: string;
}

interface Board {
  stacks: Stack[];
  sources: Record<string, DeskFile>;
  /** Файлы, которые убрали с доски: сами обратно не вернутся */
  away: string[];
  past: Stack[][];
  future: Stack[][];
}

export const useBoard = create<Board>()(() => ({ stacks: [], sources: {}, away: [], past: [], future: [] }));

const print = (leaves: Leaf[]) => leaves.map((l) => `${l.source}:${l.page}:${l.turn}`).join();
export const isChanged = (s: Stack) => print(s.leaves) !== s.first;

let seq = 0;
function open(f: DeskFile): { key: string; source: DeskFile; leaves: Leaf[] } {
  const key = `${f.id}@${++seq}`;
  return { key, source: { ...f, id: key }, leaves: Array.from({ length: f.pages ?? 0 }, (_, page) => ({ id: uid(), source: key, page, turn: 0 })) };
}

/** Свежие файлы со стола ложатся на доску сами */
export function syncBoard(files: DeskFile[]): void {
  const s = useBoard.getState();
  let stacks = s.stacks;
  const sources = { ...s.sources };
  let touched = false;
  for (const f of files) {
    if (f.kind !== 'pdf' || f.locked || f.broken || !f.pages || s.away.includes(f.id)) continue;
    const old = stacks.find((x) => x.file === f.id);
    const now = old && sources[old.first.split(':')[0]];
    if (old && (isChanged(old) || now?.bytes === f.bytes)) {
      if (old.name !== f.name && !isChanged(old)) {
        stacks = stacks.map((x) => (x === old ? { ...x, name: f.name } : x));
        touched = true;
      }
      continue;
    }
    const o = open(f);
    sources[o.key] = o.source;
    const fresh: Stack = { id: old?.id ?? uid(), name: f.name, file: f.id, leaves: o.leaves, first: print(o.leaves) };
    stacks = old ? stacks.map((x) => (x === old ? fresh : x)) : [...stacks, fresh];
    touched = true;
  }
  // Нетронутую стопку файла, который убрали со стола, тоже убираем
  const alive = stacks.filter((x) => !x.file || isChanged(x) || files.some((f) => f.id === x.file));
  if (alive.length !== stacks.length) touched = true;
  if (touched) useBoard.setState({ stacks: alive, sources });
}

function commit(stacks: Stack[]): void {
  useBoard.setState((s) => ({ stacks, past: [...s.past, s.stacks].slice(-100), future: [] }));
}

export function undoBoard(): void {
  useBoard.setState((s) => (s.past.length ? { stacks: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.stacks, ...s.future] } : s));
}
export function redoBoard(): void {
  useBoard.setState((s) => (s.future.length ? { stacks: s.future[0], future: s.future.slice(1), past: [...s.past, s.stacks] } : s));
}

const map = (fn: (l: Leaf) => Leaf | Leaf[] | null) =>
  commit(useBoard.getState().stacks.map((s) => ({ ...s, leaves: s.leaves.flatMap((l) => fn(l) ?? []) })));

export const turnLeaves = (ids: Set<string>, by: number) => map((l) => (ids.has(l.id) ? { ...l, turn: (l.turn + by + 360) % 360 } : l));
export const dropLeaves = (ids: Set<string>) => map((l) => (ids.has(l.id) ? null : l));
export const copyLeaves = (ids: Set<string>) => map((l) => (ids.has(l.id) ? [l, { ...l, id: uid() }] : l));

/** Перенести или скопировать листы в стопку на место at. Нет стопки — сложить в новую. */
export function moveLeaves(ids: Set<string>, to: string | null, at: number, copy = false): string[] {
  const { stacks } = useBoard.getState();
  const taken = stacks.flatMap((s) => s.leaves.filter((l) => ids.has(l.id))).map((l) => (copy ? { ...l, id: uid() } : l));
  if (!taken.length) return [];
  if (!to) {
    const from = stacks.find((s) => s.leaves.some((l) => ids.has(l.id)))!;
    const rest = copy ? stacks : stacks.map((s) => ({ ...s, leaves: s.leaves.filter((l) => !ids.has(l.id)) }));
    commit([...rest, { id: uid(), name: t`${baseName(from.name)}, часть.pdf`, leaves: taken, first: '' }]);
    return taken.map((l) => l.id);
  }
  commit(stacks.map((s) => {
    if (s.id !== to) return copy ? s : { ...s, leaves: s.leaves.filter((l) => !ids.has(l.id)) };
    const before = s.leaves.slice(0, at).filter((l) => copy || !ids.has(l.id));
    const after = s.leaves.slice(at).filter((l) => copy || !ids.has(l.id));
    return { ...s, leaves: [...before, ...taken, ...after] };
  }));
  return taken.map((l) => l.id);
}

export function pasteLeaves(list: Leaf[], stack: string, at: number): string[] {
  const fresh = list.map((l) => ({ ...l, id: uid() }));
  commit(useBoard.getState().stacks.map((s) => (s.id === stack ? { ...s, leaves: [...s.leaves.slice(0, at), ...fresh, ...s.leaves.slice(at)] } : s)));
  return fresh.map((l) => l.id);
}

export function editStack(id: string, fn: (s: Stack) => Stack): void {
  commit(useBoard.getState().stacks.map((s) => (s.id === id ? fn(s) : s)));
}

export function moveStack(id: string, by: number): void {
  const list = [...useBoard.getState().stacks];
  const i = list.findIndex((s) => s.id === id);
  const j = Math.min(list.length - 1, Math.max(0, i + by));
  if (i === j) return;
  list.splice(j, 0, ...list.splice(i, 1));
  commit(list);
}

/** Сложить все стопки в одну по порядку */
export function joinStacks(): void {
  const { stacks } = useBoard.getState();
  const [first, ...rest] = stacks;
  if (!rest.length) return;
  commit([{ ...first, leaves: stacks.flatMap((s) => s.leaves) }]);
  // Файлы остаются на столе, а на доске их листы уже внутри первой стопки
  useBoard.setState((s) => ({ away: [...s.away, ...rest.flatMap((x) => x.file ?? [])] }));
}

export function closeStack(id: string): void {
  const s = useBoard.getState().stacks.find((x) => x.id === id);
  if (!s) return;
  commit(useBoard.getState().stacks.filter((x) => x.id !== id));
  if (s.file) useBoard.setState((b) => ({ away: [...b.away, s.file!] }));
}

/** Вернуть на доску файлы, которые с неё убирали */
export function bringBack(ids: string[]): void {
  useBoard.setState((s) => ({ away: s.away.filter((x) => !ids.includes(x)) }));
  syncBoard(useDesk.getState().files);
}

export async function buildStack(s: Stack, signal?: AbortSignal): Promise<Uint8Array> {
  const { sources } = useBoard.getState();
  const keys = [...new Set(s.leaves.map((l) => l.source).filter(Boolean))];
  const pages = s.leaves.map((l): PlanPage => (l.source ? { file: keys.indexOf(l.source), page: l.page, turn: l.turn } : { size: l.size }));
  const [out] = await call('compose', [keys.map((k) => toPdfFile(sources[k])), { name: s.name, pages, fresh: !s.file }], { signal });
  return out.bytes;
}

/** Положить стопку на стол: обновить её файл или завести новый */
export async function stackToDesk(s: Stack): Promise<{ file: DeskFile; fresh: boolean }> {
  const bytes = await buildStack(s);
  const known = s.file ? fileById(s.file) : undefined;
  if (known) updateFile(known.id, { bytes, name: s.name, password: '' });
  const file = known ? { ...known, name: s.name, bytes, password: undefined, pages: s.leaves.length } : { ...addBytes([{ name: s.name, bytes }])[0], pages: s.leaves.length };
  const o = open(file);
  useBoard.setState((b) => ({
    sources: { ...b.sources, [o.key]: o.source },
    stacks: b.stacks.map((x) => (x.id === s.id ? { ...x, file: file.id, leaves: o.leaves, first: print(o.leaves) } : x)),
    // Прежние шаги говорят о старых страницах этого файла, отменять их уже нельзя
    past: [], future: [],
  }));
  return { file, fresh: !known };
}

/** Закрыть просмотр исходников, на которые никто не смотрит */
export function restBoard(): void {
  const { stacks, sources, past, future } = useBoard.getState();
  const used = new Set([stacks, ...past, ...future].flatMap((b) => b.flatMap((s) => [...s.leaves.map((l) => l.source), s.first.split(':')[0]])));
  for (const k of Object.keys(sources)) dropView(k);
  useBoard.setState({ sources: Object.fromEntries(Object.entries(sources).filter(([k]) => used.has(k))) });
}
