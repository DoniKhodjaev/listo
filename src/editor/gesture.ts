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
    // Кнопку отпустили за окном, и браузер об этом не сказал: жест закончился там, где мы видели его в последний раз
    if (!e.buttons) return up(last ?? e);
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

let tap = { t: 0, x: 0, y: 0, n: 0 };
/** Который это щелчок подряд в одном месте. Нажатия указателя браузеры сами не считают: e.detail у них всегда ноль. Палец дважды в одну точку не попадает. */
export function clicks(e: { clientX: number; clientY: number; timeStamp: number; pointerType: string }): number {
  const again = e.timeStamp - tap.t < 450 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < (e.pointerType === 'touch' ? 24 : 6);
  tap = { t: e.timeStamp, x: e.clientX, y: e.clientY, n: again ? tap.n + 1 : 1 };
  return tap.n;
}
/** Браузер сказал о двойном щелчке, а второго нажатия не было. Так Safari на iPhone поступает с касанием, которое легло, едва поднялось первое. */
export const missed = () => tap.n < 2;
