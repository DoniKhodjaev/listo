import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PdfFile } from '@/core/env';
import { pageSet } from '@/core/pages';
import { t } from '@/i18n';
import type { Mark, Opts, Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { View } from '@/worker/views';
import { Icon } from '@/ui/icons';
import { IconButton, Segmented } from '@/ui/kit';
import { PageCanvas, useView } from '@/ui/PageCanvas';
import { toPdfFile, type DeskFile } from './desk';
import { AreaPicker } from './Frames';
import { explain, isAbort } from './toast';

const SHEETS = 12;
const samples = new WeakMap<Uint8Array, Map<string, Promise<PdfFile>>>();

/** Вырезаем из файла только нужные страницы, чтобы превью было быстрым и на книге в тысячу страниц */
function sample(f: DeskFile, pages: string): Promise<PdfFile> {
  let m = samples.get(f.bytes);
  if (!m) samples.set(f.bytes, (m = new Map()));
  let p = m.get(pages);
  if (!p) {
    p = call('extractPages', [toPdfFile(f), { pages }]).then(([r]) => ({ name: f.name, bytes: r.bytes }));
    m.set(pages, p);
    p.catch(() => m!.delete(pages));
    if (m.size > 12) m.delete(m.keys().next().value!);
  }
  return p;
}

interface Props {
  tool: Tool;
  opts: Opts;
  file?: DeskFile;
  onOpts: (p: Opts) => void;
}

export function Preview({ tool, opts, file, onOpts }: Props) {
  const { view } = useView(file);
  const [page, setPage] = useState(0);
  const [show, setShow] = useState<'after' | 'before'>('after');
  const [state, set] = useState<{ view: View | null; error: string; busy: boolean; same: boolean }>({ view: null, error: '', busy: false, same: false });
  const [marks, setMarks] = useState<Mark[] | null>(null);
  const last = useRef<View | null>(null);
  const total = view?.pages.length ?? 0;
  const at = Math.min(page, Math.max(0, total - 1));
  const area = tool.pick === 'area' && opts.mode === 'area';
  useEffect(() => setMarks(null), [at, file?.bytes]);
  const spot = tool.pick === 'spot' && opts.where === 'spot';
  const single = tool.preview === 'page';

  // Печать по умолчанию ставится на последнюю страницу: её и показываем
  useEffect(() => {
    if (!total) return;
    try {
      const s = [...pageSet(opts.pages, total)];
      setPage((p) => (opts.pages && s.length && !s.includes(p) ? s[0] : Math.min(p, total - 1)));
    } catch { /* человек ещё печатает номера */ }
  }, [total, opts.pages, file?.id]);

  const key = JSON.stringify(opts, (k, v) => (v instanceof Uint8Array ? `${v.length}:${v[v.length >> 1]}` : k === 'spot' && !spot ? undefined : v));
  useEffect(() => {
    if (area || (file && !view)) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      set((s) => ({ ...s, busy: true }));
      try {
        let out: Uint8Array | null = null;
        let same = false;
        if (single && file) {
          if (!pageSet(opts.pages, total).has(at)) same = true;
          else if (tool.marks) {
            const list = await tool.marks(await sample(file, String(at + 1)), { ...opts, pages: '' }, { signal: stop.signal, progress() {} });
            if (stop.signal.aborted) return;
            setMarks(list);
          } else {
            const src = await sample(file, String(at + 1));
            // Страница в пробе одна, но номера и «всего» должны быть настоящими
            const o = { ...opts, pages: '', page: undefined, offset: at, total, area: opts.area };
            out = (await tool.run!([src], o, { signal: stop.signal, progress() {} }))[0]?.bytes ?? null;
          }
        } else {
          const src = file ? [await sample(file, `1-${Math.min(SHEETS, total)}`)] : [];
          out = (await tool.run!(src, opts, { signal: stop.signal, progress() {} }))[0]?.bytes ?? null;
        }
        if (stop.signal.aborted) return;
        const v = out ? await View.open({ name: t('превью.pdf'), bytes: out }) : null;
        if (stop.signal.aborted) return v?.close();
        const old = last.current;
        last.current = v;
        set({ view: v, error: '', busy: false, same });
        if (old) setTimeout(() => old.close(), 800);
      } catch (e) {
        if (isAbort(e) || stop.signal.aborted) return;
        setMarks(null);
        set((s) => ({ ...s, error: explain(e), busy: false, same: false }));
      }
    }, 260);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [tool.id, key, file?.bytes, view, at, area]); // eslint-disable-line
  useEffect(() => () => last.current?.close(), []);

  const after = single ? (state.same || area ? null : state.view) : state.view;
  const shown = show === 'before' || !after ? view : after;
  if (file && !view) return <div className="pv-wait"><Icon name="spinner" size={28} className="spin" /></div>;

  if (!single) {
    return (
      <div className="pv">
        <div className="pv-bar">
          <span>{state.error || (state.view ? total > SHEETS ? t`Так лягут первые ${SHEETS} страниц` : t('Так лягут страницы') : t('Раскладываю листы'))}</span>
          {state.busy && <Icon name="spinner" className="spin" />}
        </div>
        <div className="pv-sheets">
          {state.view?.pages.map((p, i) => (
            <figure key={i} style={{ '--ratio': p.width / p.height } as CSSProperties}>
              <div className="sheet"><PageCanvas view={state.view!} page={i} width={p.width > p.height * 1.2 ? 340 : 230} /></div>
              <figcaption className="num">{i + 1}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    );
  }

  const info = shown?.pages[shown === view ? at : 0];
  return (
    <div className="pv">
      <div className="pv-bar">
        <IconButton icon="caretLeft" label={t('Предыдущая страница')} disabled={at < 1} onClick={() => setPage(at - 1)} />
        <span className="num">{t`${at + 1} из ${total}`}</span>
        <IconButton icon="caretRight" label={t('Следующая страница')} disabled={at >= total - 1} onClick={() => setPage(at + 1)} />
        {!area && !tool.marks && <Segmented label={t('Что показать')} value={show} onValue={setShow} options={[['before', t('Было')], ['after', t('Станет')]]} />}
        {tool.marks && marks && !state.same && !state.error && <span>{marks.length ? t`Найдено на странице: ${marks.length}` : t('На этой странице ничего не нашлось')}</span>}
        {state.busy && !area && <Icon name="spinner" className="spin" />}
      </div>
      <div className="pv-page">
        {shown && info && (
          <div className="sheet" style={{ aspectRatio: `${info.width} / ${info.height}`, '--ratio': info.width / info.height } as CSSProperties}>
            <PageCanvas key={shown.key} view={shown} page={shown === view ? at : 0} width={760} />
            {!state.same && marks?.map((m, i) => <i key={i} className="place" data-tip={m.title} style={{ left: `${(m.x / info.width) * 100}%`, top: `${(m.y / info.height) * 100}%`, width: `${(m.w / info.width) * 100}%`, height: `${(m.h / info.height) * 100}%` }} />)}
            {area && <AreaPicker value={opts.area} onValue={(a) => onOpts({ area: a })} />}
            {spot && <button type="button" className="spot" aria-label={t('Указать место печати')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onOpts({ spot: { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height } }); }} />}
          </div>
        )}
      </div>
      {state.error && !area && <p className="pv-note">{state.error}</p>}
      {state.same && !area && <p className="pv-note">{t('Эта страница не изменится')}</p>}
    </div>
  );
}

/** Нужен ли файлу пароль: сообщение одно и то же на всех экранах */
