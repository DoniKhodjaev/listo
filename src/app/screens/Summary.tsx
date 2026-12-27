import { useEffect, useMemo, useRef, useState } from 'react';
import type { Digest, Fact, FactKind, Pick, Spot } from '@/core/ops/digest';
import { baseName, plural } from '@/core/pages';
import { whereSaid } from '@/core/passage';
import { colon, t, texts } from '@/i18n';
import { toolById } from '@/tools/registry';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Button, Progress, Segmented, useMenu } from '@/ui/kit';
import { useView } from '@/ui/PageCanvas';
import { stacked } from '@/ui/system';
import { pickOnly, toPdfFile } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { go } from '../router';
import { runTool } from '../run';
import { saveFile } from '../save';
import { explain, isAbort, toast, toastError } from '../toast';
import { ToolHead } from '../ToolPage';
import { Ask } from './Ask';
import { MarkedPage, PageBar, Strip, usePdfs } from './Stage';

/** Разбор документа: пока файл тот же, второй раз не считаем */
const known = new WeakMap<Uint8Array, Digest>();

type Size = 'short' | 'medium' | 'long';
const SIZES: [Size, string][] = texts([['short', 'Коротко'], ['medium', 'Средне'], ['long', 'Подробно']]);
const KINDS: [FactKind, string][] = texts([['term', 'Сроки'], ['date', 'Даты'], ['money', 'Суммы'], ['percent', 'Проценты']]);
const howMany = (size: Size, words: number) => ({ short: words < 700 ? 3 : 5, medium: words < 700 ? 6 : words < 6000 ? 9 : 12, long: words < 700 ? 12 : words < 6000 ? 18 : 30 })[size];
const refs = (n: number) => `${n} ${plural(n, 'место', 'места', 'мест')}`;

export default function Summary({ tool }: { tool: Tool }) {
  const { files, open, first } = usePdfs();
  const [id, setId] = useState('');
  const file = open.find((f) => f.id === id) ?? first;
  const { view } = useView(file);
  const [d, setD] = useState<Digest | null>(null);
  const [busy, setBusy] = useState<{ done: number; label?: string } | null>(null);
  const [error, setError] = useState<{ text: string; scan: boolean } | null>(null);
  const [tab, setTab] = useState<'main' | 'facts' | 'ask'>('main');
  const [size, setSize] = useState<Size>('medium');
  const [by, setBy] = useState<'whole' | 'sections'>('whole');
  const [now, setNow] = useState<{ key: string; spots: Spot[]; at: number } | null>(null);
  const [page, setPage] = useState(0);
  const menu = useMenu();
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNow(null);
    setPage(0);
    setError(null);
    setBy('whole');
    setD(file ? (known.get(file.bytes) ?? null) : null);
    if (!file || known.has(file.bytes)) return setBusy(null);
    const c = new AbortController();
    setBusy({ done: 0 });
    call('digest', [toPdfFile(file)], { signal: c.signal, onProgress: (done, label) => !c.signal.aborted && setBusy({ done, label }) }).then(
      (r) => {
        known.set(file.bytes, r);
        if (c.signal.aborted) return;
        setD(r);
        setBusy(null);
      },
      (e) => {
        if (c.signal.aborted || isAbort(e)) return;
        setError({ text: explain(e), scan: (e as { code?: string }).code === 'no-text' });
        setBusy(null);
      },
    );
    return () => c.abort();
  }, [file?.id, file?.bytes]); // eslint-disable-line

  const picks = useMemo(() => (d ? d.picks.slice(0, howMany(size, d.words)).sort((a, b) => a.at - b.at) : []), [d, size]);
  const show = (key: string, spots: Spot[], at = 0) => {
    if (!spots.length) return;
    setNow({ key, spots, at });
    setPage(spots[at].page);
    reveal();
  };
  // На телефоне страница стоит над списком и уезжает за край
  const reveal = () => { if (stacked()) sheet.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const toPage = (n: number) => {
    setNow(null);
    setPage(n);
  };
  /** Ссылка из ответа модели: открываем страницу и отмечаем место, откуда взято */
  const toSaid = (n: number, said: string) => {
    toPage(n);
    reveal();
    void view?.blocks(n).then((blocks) => { const spots = whereSaid(blocks, n, said); if (spots.length) setNow({ key: 'said', spots, at: 0 }); });
  };
  /** Повторный щелчок по слову ведёт к следующему месту */
  const next = (key: string, spots: Spot[]) => show(key, spots, now?.key === key ? (now.at + 1) % spots.length : 0);
  const spots = (now?.spots ?? []).map((s, i) => ({ s, i })).filter(({ s }) => s.page === page)
    .map(({ s, i }) => ({ ...s, tone: now!.key.startsWith('word') && i === now!.at ? ('now' as const) : ('marker' as const) }));

  const asText = (md: boolean): string => {
    if (!d || !file) return '';
    const p = (x: { page: number }) => t` (стр. ${x.page + 1})`;
    const h = (s: string, n: number) => (md ? `${'#'.repeat(n)} ${s}` : s);
    const main = by === 'sections' && d.sections.length ? d.sections.map((s) => `${h(s.title, 3)}\n${md ? '\n' : ''}${d.extra[s.pick].text}${p(s)}`).join('\n\n') : picks.map((x) => `- ${x.text}${p(x)}`).join('\n');
    const facts = KINDS.flatMap(([k, title]) => {
      const own = d.facts.filter((f) => f.kind === k);
      return own.length ? [`${h(title, 2)}\n${md ? '\n' : ''}${own.map((f) => `- ${md ? `**${f.text}**` : f.text}${f.before || f.after ? colon('', `${f.before} ${f.text} ${f.after}`.trim()) : ''}${p(f)}`).join('\n')}`] : [];
    });
    return [h(t`Кратко: ${baseName(file.name)}`, 1), h(t('Главное'), 2), main, ...facts, ...(d.terms.length ? [h(t('Ключевые слова'), 2), d.terms.map((x) => x.text).join(', ')] : [])].join('\n\n') + '\n';
  };
  const name = file ? t`${baseName(file.name)} — кратко` : '';
  const save = async (kind: 'pdf' | 'md' | 'txt') => {
    const bytes = new TextEncoder().encode((kind === 'txt' ? '\ufeff' : '') + asText(kind !== 'txt'));
    if (kind !== 'pdf') return saveFile({ name: `${name}.${kind}`, bytes, mime: kind === 'md' ? 'text/markdown' : 'text/plain' });
    const make = toolById('web-to-pdf')!;
    const r = await runTool(make, [{ name: `${name}.md`, bytes }], make.defaults, { progress: () => undefined });
    if (r.errors.length) throw new Error(r.errors[0].text);
    await saveFile(r.files[0]);
  };

  const item = (x: Pick, key: string) => (
    <button key={key} type="button" className="hit" aria-current={now?.key === key} onClick={() => show(key, x.spots)}>
      <span className="num" data-tip={t`Страница ${x.page + 1}`}>{x.page + 1}</span>
      <span>{x.text}</span>
    </button>
  );
  const fact = (f: Fact, key: string) => (
    <button key={key} type="button" className="hit" aria-current={now?.key === key} onClick={() => next(key, f.spots)}>
      <span className="num" data-tip={t`Страница ${f.page + 1}`}>{f.page + 1}</span>
      <span>{f.before}{f.before && ' '}<mark>{f.text}</mark>{f.after && !/^[,.;:)]/.test(f.after) && ' '}{f.after}</span>
    </button>
  );

  return (
    <div className="bench reads">
      <DropZone className="bench-mat mat">
        {!files.length ? <Invite title={t('Положите PDF на стол')} hint={t('Покажу главное и отмечу на страницах, откуда это взято.')} accept=".pdf" /> : (
          <>
            {files.length > 1 && <Strip files={files} active={file?.id} onPick={setId} />}
            {view && file && (
              <div className="pv" ref={sheet}>
                <PageBar page={page} total={view.pages.length} onPage={toPage}>
                  <Button size="small" icon="bookOpen" onClick={() => go(`/view/${file.id}/${page + 1}`)}>{t('Открыть')}</Button>
                </PageBar>
                <div className="pv-page"><MarkedPage view={view} page={page} spots={spots} /></div>
              </div>
            )}
          </>
        )}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        {file && (
          <div className="digest-tabs">
            <Segmented label={t('Что показать')} value={tab} onValue={setTab} options={[['main', t('Главное')], ['facts', t('Даты и суммы')], ['ask', t('Спросить')]]} />
          </div>
        )}
        {busy && <div className="digest-note"><Progress value={busy.done} label={busy.label ?? t('Читаю документ')} /></div>}
        {error && (
          <p className="note warn digest-note">
            {error.text}{' '}
            {error.scan && <button type="button" style={{ textDecoration: 'underline' }} onClick={() => { pickOnly([file!.id]); go('/t/ocr'); }}>{t('Распознать')}</button>}
          </p>
        )}
        {d && tab === 'main' && (
          <>
            <div className="digest-opts">
              {by === 'whole' && <Segmented label={t('Сколько')} value={size} onValue={setSize} options={SIZES} />}
              {d.sections.length > 2 && <Segmented label={t('Как собрать')} value={by} onValue={setBy} options={[['whole', t('Весь текст')], ['sections', t('По разделам')]]} />}
            </div>
            <div className="hits">
              {by === 'sections' ? d.sections.map((s, i) => <section key={i}><h3>{s.title}</h3>{item(d.extra[s.pick], `part-${i}`)}</section>) : picks.map((x) => item(x, `pick-${x.at}`))}
              {!picks.length && <p className="note digest-foot">{t('Связного текста в документе нет: в нём одни таблицы или короткие строки.')}</p>}
              {d.terms.length > 0 && (
                <section className="digest-words">
                  <h3>{t('Ключевые слова')}</h3>
                  <div className="tokens">
                    {d.terms.map((x) => <button key={x.text} type="button" className="token" aria-pressed={now?.key === `word-${x.text}`} data-tip={refs(x.count)} onClick={() => next(`word-${x.text}`, x.spots)}>{x.text}</button>)}
                  </div>
                </section>
              )}
              {d.blank.length > 0 && <p className="note digest-foot">{d.blank.length === 1 ? t`На странице ${d.blank[0] + 1} текста нет, она в разбор не попала.` : t`Страниц без текста: ${d.blank.length}. Они в разбор не попали.`}</p>}
            </div>
          </>
        )}
        {d && tab === 'facts' && (
          <div className="hits">
            {KINDS.map(([k, title]) => {
              const own = d.facts.filter((f) => f.kind === k);
              return own.length > 0 && <section key={k}><h3>{title}<span className="num">{own.length}</span></h3>{own.map((f, i) => fact(f, `fact-${k}-${i}`))}</section>;
            })}
            {!d.facts.length && <p className="note digest-foot">{t('Дат, сумм и сроков в тексте не нашлось.')}</p>}
          </div>
        )}
        {d && file && tab === 'ask' && <Ask key={file.id} d={d} onPage={toSaid} />}
        {d && tab !== 'ask' && (
          <div className="bench-do digest-do">
            <Button icon="copy" onClick={() => void navigator.clipboard.writeText(asText(false)).then(() => toast(t('Текст скопирован'), { kind: 'good' }), toastError)}>{t('Скопировать')}</Button>
            <Button main icon="download" onClick={menu.open([
              { label: 'PDF', icon: 'file', run: () => void save('pdf').catch(toastError) },
              { label: t('Простой текст'), icon: 'textT', run: () => void save('txt').catch(toastError) },
              { label: 'Markdown', icon: 'textT', run: () => void save('md').catch(toastError) },
            ])}>{t('Сохранить')}</Button>
          </div>
        )}
        {menu.node}
      </aside>
    </div>
  );
}
