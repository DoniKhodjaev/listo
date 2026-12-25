import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { PdfFile } from '@/core/env';
import { baseName, humanSize } from '@/core/pages';
import { t } from '@/i18n';
import { areaKey } from '@/tools/registry';
import type { Opts, Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { Segmented } from '@/ui/kit';
import { toPdfFile, type DeskFile } from './desk';
import { AreaPicker, AreasPicker, type Area } from './Frames';
import { explain, isAbort } from './toast';

/** size — сколько весит всё, что получилось; parts — на сколько файлов разошлось */
interface Shown { url: string; width: number; height: number; size: number; parts: number }

const SIDE = 1600;
const link = (bytes: Uint8Array, mime: string) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));

/** Размеры картинки, которую браузер умеет открыть сам */
async function measure(url: string): Promise<{ width: number; height: number }> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return { width: img.naturalWidth, height: img.naturalHeight };
}

/** Картинка до и после. Правки показываем на уменьшенной копии, а сжатие на настоящей: иначе размер файла не узнать. */
export function PicturePreview({ tool, opts, file, first, onOpts }: { tool: Tool; opts: Opts; file: DeskFile; first: boolean; onOpts: (p: Opts) => void }) {
  const real = tool.preview === 'weight';
  const own = useMemo(() => toPdfFile(file), [file.name, file.bytes]); // eslint-disable-line
  const [src, setSrc] = useState<(Shown & { small: PdfFile }) | null>(null);
  const [out, setOut] = useState<Shown | null>(null);
  const [show, setShow] = useState<'after' | 'before'>('after');
  const [state, set] = useState({ busy: true, error: '' });
  const urls = useRef<string[]>([]);
  const keep = (url: string) => { urls.current.push(url); return url; };
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  useEffect(() => {
    let live = true;
    call('viewImage', [own, real ? {} : { side: SIDE }]).then(
      (v) => live && setSrc({ url: keep(link(v.bytes, v.mime)), width: v.width, height: v.height, size: own.bytes.length, parts: 1, small: { name: `${baseName(own.name)}.${v.mime === 'image/png' ? 'png' : 'jpg'}`, bytes: v.bytes } }),
      (e) => live && set({ busy: false, error: explain(e) }),
    );
    return () => { live = false; };
  }, [own]); // eslint-disable-line

  const framing = tool.pick === 'area' && opts.mode === 'area';
  const many = tool.pick === 'areas';
  const areas: Area[] = many ? (opts.areas?.[areaKey(own)] ?? []) : [];
  // Рамка первой картинки общая, у остальных может быть своя
  const frame: Area | undefined = framing ? (opts.areas?.[areaKey(own)]?.[0] ?? opts.area) : undefined;
  const reframe = (a: Area) => onOpts(first ? { area: a } : { areas: { ...opts.areas, [areaKey(own)]: [a] } });
  const idle = framing || (many && !areas.length);
  const key = JSON.stringify([opts, areas], (k, v) => (v instanceof Uint8Array ? `${v.length}:${v[v.length >> 1]}` : k === 'areas' || k === 'area' ? undefined : v)) + JSON.stringify(areas);
  useEffect(() => {
    if (!src) return;
    if (idle) {
      setOut(null);
      return set({ busy: false, error: '' });
    }
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      set((s) => ({ ...s, busy: true }));
      try {
        const input = real ? own : src.small;
        const files = await tool.run!([input], many ? { ...opts, areas: { [areaKey(input)]: areas } } : opts, { signal: stop.signal, progress() {} });
        const [f] = files;
        // TIFF браузер не покажет: просим копию, которую он умеет
        const v = f.mime === 'image/tiff' ? await call('viewImage', [f, {}], { signal: stop.signal }) : null;
        const url = keep(link(v?.bytes ?? f.bytes, v?.mime ?? f.mime));
        const dims = v ?? (await measure(url));
        if (stop.signal.aborted) return;
        setOut({ url, width: dims.width, height: dims.height, size: files.reduce((n, x) => n + x.bytes.length, 0), parts: files.length });
        set({ busy: false, error: '' });
      } catch (e) {
        if (!isAbort(e) && !stop.signal.aborted) set({ busy: false, error: explain(e) });
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [tool.id, key, src, idle]); // eslint-disable-line

  if (!src) return <div className="pv-wait">{state.error ? <p className="note bad">{state.error}</p> : <Icon name="spinner" size={28} className="spin" />}</div>;
  const now = !idle && out && (show === 'after' || many) ? out : src;
  const share = out && real ? Math.round((1 - out.size / src.size) * 100) : 0;
  const facts = frame ? `${Math.round(frame.w * src.width)} × ${Math.round(frame.h * src.height)}`
    : many ? (areas.length ? t`Рамок: ${areas.length}` : t('Обведите то, что нужно скрыть'))
    : now === src ? [`${src.width} × ${src.height}`, real && humanSize(src.size)].filter(Boolean).join(', ')
    : real ? [`${now.width} × ${now.height}`, now.parts > 1 && t`файлов: ${now.parts}`, humanSize(now.size), share > 0 && t`меньше на ${share}%`].filter(Boolean).join(', ') : '';
  const image = <img src={now.url} alt={now === src ? t('Картинка до изменений') : t('Картинка после изменений')} draggable={false} />;
  return (
    <div className="pv pics" style={{ '--ratio': now.width / now.height, '--most': `${Math.max(160, real ? now.width : src.width)}px` } as CSSProperties}>
      <div className="pv-bar">
        {!framing && !many && <Segmented label={t('Что показать')} value={show} onValue={setShow} options={[['before', t('Было')], ['after', t('Станет')]]} />}
        {facts && <span className="num">{facts}</span>}
        {state.busy && !idle && <Icon name="spinner" className="spin" />}
      </div>
      {real ? <Closer width={now.width}>{image}</Closer> : (
        <div className="pv-page">
          <div className="sheet pic">
            {image}
            {framing && <AreaPicker value={frame} ratio={Number(opts.ratio) ? Number(opts.ratio) / (src.width / src.height) : 0} onValue={reframe} />}
            {many && <AreasPicker value={areas} onValue={(list) => onOpts({ areas: { ...opts.areas, [areaKey(own)]: list } })} />}
          </div>
        </div>
      )}
      {state.error && !idle && <p className="pv-note">{state.error}</p>}
    </div>
  );
}

/** Щелчок показывает картинку точка в точку: только так видно, что сжатие сделало с мелочами */
function Closer({ width, children }: { width: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const spot = useRef({ x: 0.5, y: 0.5 });
  const [near, setNear] = useState(false);
  const [can, setCan] = useState(false);
  const own = width / devicePixelRatio;
  const small = () => box.current!.querySelector('img')!.clientWidth < own - 2;
  // Место, на которое смотрят, остаётся посередине и при переключении «Было» и «Станет»
  useLayoutEffect(() => {
    const b = box.current!;
    if (near) b.scrollTo(spot.current.x * b.scrollWidth - b.clientWidth / 2, spot.current.y * b.scrollHeight - b.clientHeight / 2);
  }, [near, width]);
  const flip = (e: MouseEvent) => {
    if (near) return setNear(false);
    if (!small()) return;
    const r = e.currentTarget.getBoundingClientRect();
    // С клавиатуры точки нет: показываем середину
    spot.current = e.detail ? { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height } : { x: 0.5, y: 0.5 };
    setNear(true);
  };
  const seen = () => {
    const b = box.current!;
    if (near) spot.current = { x: (b.scrollLeft + b.clientWidth / 2) / b.scrollWidth, y: (b.scrollTop + b.clientHeight / 2) / b.scrollHeight };
  };
  return (
    <div ref={box} className={near ? 'pv-page near' : 'pv-page'} onScroll={seen} onPointerEnter={() => setCan(small())}>
      <button type="button" className={can || near ? 'sheet pic closer' : 'sheet pic'} style={near ? { width: own } : undefined} aria-pressed={near} aria-label={t('Показать точка в точку')} onClick={flip}>{children}</button>
    </div>
  );
}
