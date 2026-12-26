import { quietly } from '@/app/db';
import { useSettings } from '@/app/settings';
import { places, type Place } from './Stage';
import { docOf, useEditor } from './state';

/**
 * Где остановились в каждом документе. Помним по отпечатку содержимого, а не по имени:
 * тот же файл, открытый через неделю из другой папки, откроется там же.
 */

interface Stop extends Place { when: number }

const KEY = 'places';
const MANY = 300;

/** Отпечаток файла: длина и сумма по выборке байтов. Хватает, чтобы не перепутать версии. */
export function markOf(b: Uint8Array): string {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(b.length / 8192));
  for (let i = 0; i < b.length; i += step) h = Math.imul(h ^ b[i], 16777619);
  return `${b.length}.${h >>> 0}`;
}

let known: Promise<Record<string, Stop>> | null = null;
const stops = () => (known ??= quietly((d) => d.get('kv', KEY)).then((x) => (x ?? {}) as Record<string, Stop>));

/** Встать туда, где читали в прошлый раз */
export async function resume(id: string, bytes: Uint8Array): Promise<void> {
  if (places.has(id) || !useSettings.getState().remember) return;
  const stop = (await stops())[markOf(bytes)];
  if (stop && !places.has(id)) places.set(id, { page: stop.page, dy: stop.dy });
}

const moved = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function note(): Promise<void> {
  clearTimeout(timer);
  const ids = [...moved];
  moved.clear();
  if (!ids.length || !useSettings.getState().remember) return;
  const all = await stops();
  for (const id of ids) {
    const [d, place] = [docOf(id), places.get(id)];
    if (!d || !place) continue;
    const key = markOf(d.shown);
    // Стоят на первом листе: запоминать нечего
    if (!place.page && place.dy < 60) delete all[key];
    else all[key] = { ...place, when: Date.now() };
  }
  const keys = Object.keys(all);
  if (keys.length > MANY) keys.sort((a, b) => all[a].when - all[b].when).slice(0, keys.length - MANY).forEach((k) => delete all[k]);
  await quietly((d) => d.put('kv', all, KEY));
}

/** Листают: запишем, когда остановятся */
export function reading(id: string): void {
  moved.add(id);
  clearTimeout(timer);
  timer = setTimeout(() => void note(), 900);
}
addEventListener('visibilitychange', () => { if (document.hidden) void note(); });
// Документ сохранили, и содержимое стало другим: место записываем и под новым отпечатком
useEditor.subscribe((s, old) => { for (const id of Object.keys(s.docs)) if (old.docs[id] && s.docs[id].shown !== old.docs[id].shown) reading(id); });

// Запоминать запретили: прочитанное раньше забываем и здесь
useSettings.subscribe((s) => { if (!s.remember) known = null; });
