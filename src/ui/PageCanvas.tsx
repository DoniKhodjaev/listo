import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Erase } from '@/core/pdfium';
import type { View } from '@/worker/views';
import { viewOf, type DeskFile } from '@/app/desk';
import { onLost } from './lost';

export function useView(file: DeskFile | undefined): { view: View | null; error: Error | null } {
  const [state, set] = useState<{ view: View | null; error: Error | null }>({ view: null, error: null });
  useEffect(() => {
    let live = true;
    set((s) => (file ? s : { view: null, error: null }));
    if (file) viewOf(file).then((view) => live && set({ view, error: null }), (error) => live && set({ view: null, error }));
    return () => {
      live = false;
    };
  }, [file?.id, file?.bytes, file?.password]); // eslint-disable-line
  return state;
}

/** Страница на экране. Рисуется, когда попала в поле зрения; старая картинка держится, пока не готова новая. */
export function PageCanvas({ view, page, width, erase, hide, transparent, rank = 1, style, className, onReady }: { view: View; page: number; width: number; erase?: Erase; /** Поля формы, которые не рисуем: их место занято на экране */ hide?: string[]; transparent?: boolean; rank?: number; style?: CSSProperties; className?: string; onReady?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const info = view.pages[page];
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '500px', scrollMargin: '500px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  /** Сколько раз браузер стирал готовые листы */
  const [lost, setLost] = useState(0);
  useEffect(() => onLost(() => setLost((n) => n + 1)), []);
  const eraseKey = erase || hide ? JSON.stringify([erase, hide]) : '';
  useEffect(() => {
    if (!near || !info || width < 2) return;
    const stop = new AbortController();
    // Очень большие холсты браузер не создаёт, поэтому ограничиваем площадь
    const ratio = Math.min(devicePixelRatio || 1, 3);
    let scale = (width / info.width) * ratio;
    const area = info.width * info.height * scale * scale;
    if (area > 28e6) scale *= Math.sqrt(28e6 / area);
    const timer = setTimeout(() => {
      view.render(page, scale, { erase, hide, transparent }, rank, stop.signal).then(
        (bmp) => {
          const c = ref.current;
          if (!c || stop.signal.aborted) return bmp.close();
          [c.width, c.height] = [bmp.width, bmp.height];
          c.getContext('bitmaprenderer')!.transferFromImageBitmap(bmp);
          c.dataset.ready = '1';
          onReady?.();
        },
        () => {},
      );
    }, 30);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [view, page, width, near, eraseKey, transparent, lost]); // eslint-disable-line
  return <canvas ref={ref} className={className} style={{ width: '100%', aspectRatio: info ? `${info.width} / ${info.height}` : undefined, ...style }} />;
}
