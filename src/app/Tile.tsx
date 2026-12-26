import type { CSSProperties } from 'react';
import { toolById } from '@/tools/registry';
import { Picto } from '@/ui/pictograms';

/** Места программы, у которых нет своей записи в списке инструментов */
const PLACES: Record<string, string> = { view: 'text', editor: 'edit', pages: 'pages', scenario: 'flow', scenarios: 'flow', library: 'image', watch: 'flow' };

/** Белый знак на цветной плитке. Цвет говорит, из какого раздела инструмент. */
export function Tile({ id, size }: { id: string; size?: number }) {
  const group = toolById(id)?.group ?? PLACES[id] ?? 'safe';
  return <span className="tile" style={{ '--tile': `var(--t-${group})`, ...(size && { '--size': `${size}px` }) } as CSSProperties}><Picto id={id} /></span>;
}
