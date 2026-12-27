// Общее для всех сцен ролика: размер кадра, голос и звуки по времени
import type { Cue, Scene } from '../kit';
import type { Said } from './say';
import type { Size } from './glass';
import type { Voice } from './voice';

export interface Set {
  size: Size;
  /** Телефон: кадр стоит */
  tall: boolean;
  voice: Voice;
  cues: Cue[];
  /** Для широкого кадра одно, для телефона другое */
  by<T>(wide: T, tall: T): T;
}
/** Сцена знает своё начало и конец, а внутри считает время от начала ролика: так проще держаться за голос */
export const scene = (from: number, to: number, make: (root: HTMLElement) => Promise<(t: number) => unknown> | ((t: number) => unknown)): Scene => ({
  from, to,
  async make(root) {
    const show = await make(root);
    return (t) => show(t + from);
  },
});

/** Где на экране середина пустого места в надписи: от середины кадра */
export function spot(said: Said, n: number, x = 0, y = 0): { x: number; y: number; w: number; h: number } {
  const slot = said.slots[n];
  let [left, top] = [slot.offsetWidth / 2, slot.offsetHeight / 2];
  for (let e: HTMLElement | null = slot; e && e !== said.box; e = e.offsetParent as HTMLElement | null) { left += e.offsetLeft; top += e.offsetTop; }
  return { x: x + left - said.box.offsetWidth / 2, y: y + top - said.box.offsetHeight / 2, w: slot.offsetWidth, h: slot.offsetHeight };
}
