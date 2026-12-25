import type { Blend } from '@/core/light';
import type { Asset } from '@/app/db';
import { useLibrary } from '@/app/library';

/**
 * Картинки и вырезки, лежащие на страницах. Копия своя, а не из библиотеки:
 * удалили печать из библиотеки — в документе она остаётся.
 */
export interface Picture {
  id: string;
  bytes: Uint8Array;
  mime: string;
  /** Как называлась в библиотеке */
  title?: string;
}

const bag = new Map<string, Picture>();

export function keep(p: Picture): Picture {
  bag.set(p.id, p);
  return p;
}

export function pictureOf(id: string): Picture | undefined {
  const own = bag.get(id);
  if (own || !id.startsWith('custom:')) return own;
  const font = useLibrary.getState().list.find((a) => `custom:${a.id}` === id);
  return font && keep({ id, bytes: font.bytes, mime: font.mime });
}

/** То, что прилипло к курсору и ждёт места на странице */
export interface Placing {
  kind: 'image' | 'pdf';
  asset: string;
  w: number;
  h: number;
  name: string;
  blend?: Blend;
  opacity?: number;
}

export function placingOf(a: Asset): Placing {
  // Печать в библиотеке могут перерисовать: уже поставленные не меняются
  const { id } = keep({ id: `${a.id}.${a.added}`, bytes: a.bytes, mime: a.mime, title: a.name });
  const ink = a.type === 'signature' || a.type === 'stamp';
  return { kind: a.mime === 'application/pdf' ? 'pdf' : 'image', asset: id, w: a.width, h: a.height, name: a.name, blend: ink ? 'multiply' : undefined };
}
