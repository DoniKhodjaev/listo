import { useEffect, useState } from 'react';
import type { Extras } from '@/core/ops/reading';
import { toPdfFile, type DeskFile } from '@/app/desk';
import { call } from '@/worker/client';

export const NOTHING: Extras = { outline: [], links: [], notes: [], scales: [], dots: {} };

const known = new WeakMap<DeskFile, Extras>();
const asked = new WeakMap<DeskFile, Promise<Extras>>();

/** Оглавление, ссылки и пометки документа. Не прочитались — смотреть сам документ это не мешает. */
export const extrasNow = (source: DeskFile | undefined): Extras => (source && known.get(source)) ?? NOTHING;

export function useExtras(source: DeskFile | undefined): Extras {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!source || known.has(source)) return;
    let live = true;
    const p = asked.get(source) ?? call('readExtras', [toPdfFile(source)]).catch(() => NOTHING);
    asked.set(source, p);
    void p.then((x) => {
      known.set(source, x);
      if (live) redraw((n) => n + 1);
    });
    return () => { live = false; };
  }, [source]);
  return extrasNow(source);
}
