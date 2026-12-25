import { useEffect, useMemo, useRef, useState } from 'react';
import { humanSize, plural } from '@/core/pages';
import { toCsv } from '@/core/table';
import type { SearchHit } from '@/core/ops/text';
import { quoted, t } from '@/i18n';
import { filesWord } from '@/tools/registry';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Button, Check, Field, Input } from '@/ui/kit';
import { useView } from '@/ui/PageCanvas';
import { pickOnly, toPdfFile } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { go } from '../router';
import { saveFile } from '../save';
import { explain, isAbort, toastError } from '../toast';
import { ToolHead } from '../ToolPage';
import { MarkedPage, PageBar, usePdfs } from './Stage';

const SHOW = 400;
const found = (n: number) => t`Нашлось ${`${n} ${plural(n, 'место', 'места', 'мест')}`}`;

export default function Search({ tool }: { tool: Tool }) {
  const { files, open } = usePdfs();
  const [q, setQ] = useState('');
  const [o, setO] = useState({ matchCase: false, wholeWord: false, regex: false });
  const [res, setRes] = useState<{ hits: SearchHit[]; ids: string[]; empty: string[] } | null>(null);
  const [at, setAt] = useState(0);
  const [page, setPage] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef<AbortController>(null);
  const list = useRef<HTMLDivElement>(null);
  const weight = open.reduce((s, f) => s + f.bytes.length, 0);

  const run = () => {
    stop.current?.abort();
    if (!q.trim() || !open.length) {
      setRes(null);
      setBusy(false);
      return;
    }
    const c = (stop.current = new AbortController());
    const ids = open.map((f) => f.id);
    setBusy(true);
    setError('');
    call('searchFiles', [open.map(toPdfFile), { query: q, ...o }], { signal: c.signal }).then(
      (r) => {
        setRes({ hits: r.hits, ids, empty: r.empty.map((i) => ids[i]) });
        setAt(0);
        setPage(null);
        setBusy(false);
      },
      (e) => {
        if (isAbort(e)) return;
        setError(explain(e));
        setRes(null);
        setBusy(false);
      },
    );
  };
  // Небольшие файлы ищем прямо во время набора, тяжёлые — по кнопке
  const live = weight < 40e6;
  useEffect(() => {
    if (!live) return;
    const t = setTimeout(run, 350);
    return () => clearTimeout(t);
  }, [q, o, open.map((f) => f.id + f.bytes.length).join()]); // eslint-disable-line
  useEffect(() => () => stop.current?.abort(), []);

  const hit = res?.hits[at];
  const file = files.find((f) => f.id === (hit ? res!.ids[hit.file] : ''));
  const { view } = useView(file);
  const shown = page ?? hit?.page ?? 0;
  const spots = useMemo(() => (res?.hits ?? []).flatMap((h, i) => (h.file === hit?.file && h.page === shown ? h.boxes.map((b) => ({ ...b, tone: i === at ? ('now' as const) : ('marker' as const) })) : [])), [res, at, shown]); // eslint-disable-line
  const pick = (i: number) => {
    setAt(i);
    setPage(null);
  };
  useEffect(() => void list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }), [at]);
  const groups = useMemo(() => {
    const m = new Map<number, number[]>();
    res?.hits.slice(0, SHOW).forEach((h, i) => m.set(h.file, [...(m.get(h.file) ?? []), i]));
    return [...m];
  }, [res]);
  const scans = res?.empty.map((id) => files.find((f) => f.id === id)).filter((f) => !!f) ?? [];

  return (
    <div className="bench">
      <DropZone className="bench-mat mat">
        {!files.length ? (
          <Invite title={t('Положите PDF на стол')} hint={t('Можно сразу папку договоров или книг: слово ищется во всех файлах.')} accept=".pdf" />
        ) : hit && file && view ? (
          <div className="pv">
            <PageBar page={shown} total={view.pages.length} onPage={setPage}>
              <Button size="small" icon="pencil" onClick={() => go(`/editor/${file.id}/${shown + 1}`)}>{t('Открыть в редакторе')}</Button>
            </PageBar>
            <div className="pv-page"><MarkedPage view={view} page={shown} spots={spots} /></div>
          </div>
        ) : (
          <div className="invite">
            <h2>{q.trim() && res && !busy ? t('Ничего не нашлось') : open.length === 1 ? t('Поиск идёт по одному файлу') : t`Поиск идёт по файлам: ${open.length}`}</h2>
            <p>{q.trim() && res && !busy ? t('Попробуйте часть слова: «договор» найдёт и «договора», и «договором».') : open.length === 1 ? `${quoted(open[0].name)}, ${humanSize(weight)}` : t`${filesWord(open.length)}, ${humanSize(weight)}. Напишите, что в них найти.`}</p>
          </div>
        )}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        <form className="search-form" onSubmit={(e) => { e.preventDefault(); if (live && res && !busy) pick(at + 1 < res.hits.length ? at + 1 : 0); else run(); }}>
          <Field label={t('Что найти')} error={error} hint={o.regex ? t('Например: \\d{2}\\.\\d{2}\\.\\d{4} найдёт даты') : undefined}>
            <Input type="search" autoFocus value={q} onValue={setQ} aria-label={t('Что найти')} placeholder={o.regex ? t('Выражение') : t('Слово или фраза')} />
          </Field>
          <div>
            <Check value={o.wholeWord} onValue={(wholeWord) => setO({ ...o, wholeWord })}>{t('Только целое слово')}</Check>
            <Check value={o.matchCase} onValue={(matchCase) => setO({ ...o, matchCase })}>{t('Различать большие и маленькие буквы')}</Check>
            <Check value={o.regex} onValue={(regex) => setO({ ...o, regex })}>{t('Регулярное выражение')}</Check>
          </div>
          {!live && <Button main busy={busy} disabled={!q.trim()} onClick={run}>{t('Найти')}</Button>}
          {res && res.hits.length > 0 && (
            <div className="bench-bar">
              <span role="status">{found(res.hits.length)}</span>
              <span className="grow" />
              <Button size="small" icon="download" onClick={() => void saveFile({ name: t`Поиск «${q.trim().replace(/[\\/:*?"<>|]/g, ' ')}».csv`, mime: 'text/csv', bytes: new TextEncoder().encode('\ufeff' + toCsv([[t('Файл'), t('Страница'), t('До'), t('Найдено'), t('После')], ...res.hits.map((h) => [files.find((f) => f.id === res.ids[h.file])?.name ?? '', h.page + 1, h.before, h.match, h.after])])) }).catch(toastError)}>{t('Таблицей')}</Button>
            </div>
          )}
          {scans.length > 0 && !busy && (
            <p className="note warn">
              {scans.length === 1 ? t`В файле «${scans[0].name}» нет текста: это скан.` : t`Без текста, одни сканы: ${filesWord(scans.length)}.`}{' '}{t('Распознайте, и поиск заработает.')}{' '}
              <button type="button" style={{ textDecoration: 'underline' }} onClick={() => { pickOnly(scans.map((f) => f.id)); go('/t/ocr'); }}>{t('Распознать')}</button>
            </p>
          )}
        </form>
        <div className="hits" ref={list}>
          {groups.map(([fi, items]) => (
            <section key={fi}>
              <h3>{files.find((f) => f.id === res!.ids[fi])?.name}<span className="num">{res!.hits.filter((h) => h.file === fi).length}</span></h3>
              {items.map((i) => {
                const h = res!.hits[i];
                return (
                  <button key={i} type="button" className="hit" aria-current={i === at} onClick={() => pick(i)}>
                    <span className="num" data-tip={t`Страница ${h.page + 1}`}>{h.page + 1}</span>
                    <span>{h.before}<mark>{h.match}</mark>{h.after}</span>
                  </button>
                );
              })}
            </section>
          ))}
          {res && res.hits.length > SHOW && <p className="note">{t`Показаны первые ${SHOW}. Остальные есть в таблице.`}</p>}
        </div>
      </aside>
    </div>
  );
}
