/**
 * Картинки холстов Safari держит в отдельном процессе. Если телефону не хватило памяти, процесс перезапускается,
 * листы остаются белыми, а странице об этом никто не говорит. Узнаёт об этом только холст WebGL,
 * поэтому один такой, в одну точку, стоит сторожем.
 */
const heard = new Set<() => void>();
let guard: HTMLCanvasElement | null | undefined;

function stand(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  // Если событие не отменить, браузер решит, что холст больше не нужен, и второе уже не придёт
  c.addEventListener('webglcontextlost', (e) => e.preventDefault());
  c.addEventListener('webglcontextrestored', () => heard.forEach((f) => f()));
  c.getContext('webgl', { antialias: false, depth: false, powerPreference: 'low-power' });
  return c;
}

/** Скажет, когда браузер стёр все холсты и рисовать их нужно заново */
export function onLost(f: () => void): () => void {
  heard.add(f);
  // По этому классу узнаётся Safari на Mac, iPhone и iPad: другие браузеры готовые листы берегут
  if (guard === undefined && 'GestureEvent' in window) {
    guard = null;
    // Сначала документ, а сторож потом: на медленном телефоне он встаёт не сразу
    setTimeout(() => { guard = stand(); }, 1500);
  }
  return () => void heard.delete(f);
}
