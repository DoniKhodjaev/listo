/** Один жест: нажали, повели, отпустили. Esc отменяет, у края окна страница едет сама. */
export interface Gesture {
  move?: (e: PointerEvent) => void;
  up?: (e: PointerEvent, moved: boolean) => void;
  cancel?: () => void;
}

let drop: (() => void) | null = null;
/** Лёг второй палец: это уже масштаб, а не рисование */
export const dropGesture = () => drop?.();

export function track(start: { pointerId: number; clientX: number; clientY: number }, on: Gesture, { slack = 3, scroller }: { slack?: number; scroller?: HTMLElement | null } = {}): void {
  let moved = false;
  let last: PointerEvent | null = null;
  let frame = 0;
  const edge = () => {
    if (scroller && last && moved) {
      const r = scroller.getBoundingClientRect();
      const push = (v: number, a: number, b: number) => (v < a + 36 ? (v - a - 36) / 3 : v > b - 36 ? (v - b + 36) / 3 : 0);
      const [dx, dy] = [push(last.clientX, r.left, r.right), push(last.clientY, r.top, r.bottom)];
      if (dx || dy) {
        const was = [scroller.scrollLeft, scroller.scrollTop];
        scroller.scrollBy(Math.max(-24, Math.min(24, dx)), Math.max(-24, Math.min(24, dy)));
        if (was[0] !== scroller.scrollLeft || was[1] !== scroller.scrollTop) on.move?.(last);
      }
    }
    frame = requestAnimationFrame(edge);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    last = e;
    moved ||= Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > slack;
    if (moved) on.move?.(e);
  };
  const stop = () => {
    drop = null;
    cancelAnimationFrame(frame);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', cancel);
    removeEventListener('keydown', key, true);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return;
    stop();
    on.up?.(e, moved);
  };
  const cancel = () => {
    stop();
    on.cancel?.();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    cancel();
  };
  drop = cancel;
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', cancel);
  addEventListener('keydown', key, true);
  if (scroller) frame = requestAnimationFrame(edge);
}
