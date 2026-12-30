import { useEffect, useLayoutEffect, useMemo } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { Obj } from '@/core/ops/bake';
import type { Ask } from '@/core/scan/retype';
import { viewOf, type DeskFile } from '@/app/desk';
import { useEditor, type Snap } from './state';
import { askOf, inked, keyOf, type Written } from './written';

/**
 * Исправленные слова скана рисует движок, прямо в снимке, и это занимает секунду-другую. Пока он думает,
 * надпись лежит поверх листа. Готовое в историю правок не пишем: по самим надписям его всегда можно повторить.
 */

/** Что вписано в листы, которые сейчас на экране */
const useReady = create<Record<string, Written>>()(() => ({}));

interface Job {
  work: Promise<Written>;
  made?: Written;
}
/** Последние расчёты: отмене, повтору и записи в файл второй раз ждать нечего */
const jobs = new Map<string, Job>();
const KEEP = 60;
/** Какой расчёт нужен листу сейчас */
const wanted = new Map<string, { id: string; timer?: ReturnType<typeof setTimeout> }>();
/** Ползунок двигают, кнопку жмут несколько раз подряд, буквы набирают одну за другой: считаем, когда рука остановилась */
const PAUSE = 150;

const placeOf = (source: DeskFile, page: number) => `${source.id}:${page}`;
const idOf = (source: DeskFile, page: number, { list, gone, busy }: Ask) =>
  JSON.stringify([placeOf(source, page), list.map((e) => [keyOf(e.words), e.words.length, e.was, e.now, e.box]), gone.map((p) => [p.word.x, p.word.y]), busy]);

function jobOf(source: DeskFile, page: number, ask: Ask): Job {
  const id = idOf(source, page, ask);
  const old = jobs.get(id);
  jobs.delete(id);
  const job: Job = old ?? {
    work: viewOf(source).then((v) => v.rewrite(page, ask)).then(({ patches, loose }) => (job.made = { patches, texts: Object.fromEntries(ask.list.flatMap((e, i) => (loose.includes(i) ? [] : [[keyOf(e.words), e.now]]))) })),
  };
  jobs.set(id, job);
  if (!old) job.work.catch(() => jobs.delete(id));
  for (const [k, j] of [...jobs].slice(0, -KEEP)) if (j.made) jobs.delete(k);
  return job;
}

function want(source: DeskFile, page: number, ask: Ask | null): void {
  const place = placeOf(source, page);
  const now = wanted.get(place);
  const id = ask ? idOf(source, page, ask) : '';
  if (now?.id === id) return;
  clearTimeout(now?.timer);
  if (!ask) return void wanted.delete(place);
  const show = (w: Written) => { if (wanted.get(place)?.id === id) useReady.setState({ [place]: w }); };
  const made = jobs.get(id)?.made;
  wanted.set(place, { id, timer: made ? undefined : setTimeout(() => void jobOf(source, page, ask).work.then(show, () => {}), PAUSE) });
  if (made) show(made);
}

const NONE: Obj[] = [];

/** Что стереть с листа и какие надписи на нём уже нарисованы. live — лист перед глазами: что ещё не вписано, начинаем считать. */
export function useInked(doc: string, page: number, live = false): ReturnType<typeof inked> {
  const source = useEditor((s) => s.docs[doc]?.source);
  const objects = useEditor(useShallow((s) => s.docs[doc]?.objects.filter((o) => o.page === page) ?? NONE));
  const erase = useEditor((s) => s.docs[doc]?.erase[page]);
  const editing = useEditor((s) => s.editing);
  const ask = useMemo(() => askOf(objects, erase), [objects, erase]);
  const ready = useReady((s) => (source ? s[placeOf(source, page)] : undefined));
  // До отрисовки: готовое из прошлых расчётов встаёт на место без мигания. Пока набирают, начатое доделываем, а нового не начинаем
  useLayoutEffect(() => { if (live && source && !editing) want(source, page, ask); }, [live, source, page, ask, editing]);
  // и только рассматриваем место, которое меняют: после набора останется вписать в него слова
  useEffect(() => {
    if (!live || !source || !objects.some((o) => o.id === editing)) return;
    const next = askOf(objects, erase, editing);
    const timer = next?.list.length ? setTimeout(() => void viewOf(source).then((v) => v.ready(page, next), () => {}), PAUSE) : undefined;
    return () => clearTimeout(timer);
  }, [live, source, page, objects, erase, editing]);
  const sheet = ask ? ready : undefined;
  return useMemo(() => inked(objects, erase, sheet, editing), [objects, erase, sheet, editing]);
}

/** Правки в том виде, в каком они лягут в файл: надписи, которым нашлось место на снимке, уже вписаны в него */
export async function settled({ source, objects, erase: old }: Pick<Snap, 'source' | 'objects' | 'erase'>, signal?: AbortSignal): Promise<Pick<Snap, 'objects' | 'erase'>> {
  const erase = { ...old };
  const written = new Set<string>();
  for (const page of new Set(objects.flatMap((o) => (o.kind === 'text' && o.scan ? [o.page] : [])))) {
    signal?.throwIfAborted();
    const here = objects.filter((o) => o.page === page);
    const ask = askOf(here, erase[page]);
    // Не вышло вписать — надпись ляжет поверх чистой бумаги, как ложилась бы на экране
    const now = inked(here, erase[page], ask ? await jobOf(source, page, ask).work.catch(() => undefined) : undefined, null);
    if (now.erase) erase[page] = now.erase;
    else delete erase[page];
    now.written.forEach((id) => written.add(id));
  }
  return { objects: objects.filter((o) => !written.has(o.id)), erase };
}
