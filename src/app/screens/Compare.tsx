import { useEffect, useMemo, useRef, useState } from 'react';
import { pagesWord, plural } from '@/core/pages';
import type { CompareResult } from '@/core/ops/text';
import { t } from '@/i18n';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { Button, Check, Field, Progress, Segmented, Select } from '@/ui/kit';
import { useView } from '@/ui/PageCanvas';
import { toPdfFile, useDesk } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { saveFile } from '../save';
import { explain, isAbort, toastError } from '../toast';
import { ToolHead } from '../ToolPage';
import { MarkedPage, usePdfs, type Spot } from './Stage';

export default function Compare({ tool }: { tool: Tool }) {
  const { files, open } = usePdfs();
  const picked = useDesk((s) => s.picked);
  const first = useMemo(() => {
    const p = open.filter((f) => picked.includes(f.id));
    return p.length === 2 ? p : open;
  }, []); // eslint-disable-line
  const [ids, setIds] = useState<[string, string]>([first[0]?.id ?? '', first[1]?.id ?? '']);
  const [visual, setVisual] = useState(false);
  const [show, setShow] = useState<'pair' | 'stack'>('pair');
  const [res, setRes] = useState<CompareResult | null>(null);
  const [at, setAt] = useState(-1);
  const [pages, setPages] = useState<[number, number]>([0, 0]);
  const [step, setStep] = useState<{ done: number; label?: string } | null>(null);
  const [error, setError] = useState('');
  const stop = useRef<AbortController>(null);
  const a = open.find((f) => f.id === ids[0]) ?? open[0];
  const b = open.find((f) => f.id === ids[1] && f !== a) ?? open.find((f) => f !== a);
  const { view: va } = useView(a);
  const { view: vb } = useView(b);

  useEffect(() => {
    setRes(null);
    setAt(-1);
    setPages([0, 0]);
    setError('');
    if (!a || !b) return;
    const c = (stop.current = new AbortController());
    setStep({ done: 0 });
    call('compare', [toPdfFile(a), toPdfFile(b), { visual }], { signal: c.signal, onProgress: (done, label) => setStep({ done, label }) }).then(
      (r) => {
        setRes(r);
        setStep(null);
        if (r.changes.length) go(0, r);
      },
      (e) => {
        if (isAbort(e)) return;
        setStep(null);
        setError(explain(e));
      },
    );
    return () => c.abort();
  }, [a?.id, a?.bytes, b?.id, b?.bytes, visual]); // eslint-disable-line

  const go = (i: number, r = res) => {
    const c = r?.changes[i];
    if (!c) return;
    setAt(i);
    setPages([c.pageA, c.pageB]);
  };
  const spots = (side: 'A' | 'B', page: number): Spot[] =>
    (res?.changes ?? []).flatMap((c, i) => (c[`page${side}`] === page ? c[`boxes${side}`].map((x) => ({ ...x, tone: i === at ? ('now' as const) : side === 'A' ? ('bad' as const) : ('good' as const) })) : []));
  const turn = (d: number) => setPages(([x, y]) => [clamp(x + d, va?.pages.length), clamp(y + d, vb?.pages.length)]);
  const choose = (side: 0 | 1) => (id: string) => {
    const next: [string, string] = [a?.id ?? '', b?.id ?? ''];
    if (next[1 - side] === id) next[1 - side] = next[side];
    next[side] = id;
    setIds(next);
  };
  const names = open.map((f) => [f.id, f.name] as const);
  const same = res && !res.changes.length;

  return (
    <div className="bench">
      <DropZone className="bench-mat mat">
        {!a || !b ? (
          <Invite title={files.length ? t('Нужен второй файл') : t('Положите на стол две версии документа')} hint={files.length ? t`«${files[0].name}» уже лежит. Добавьте версию, с которой его сравнить.` : t('Например, договор, который отправили вы, и тот, что вернули на подпись.')} accept=".pdf" />
        ) : (
          <div className="pv">
            <div className="pv-bar">
              <Button size="small" icon="caretLeft" disabled={pages[0] < 1 && pages[1] < 1} onClick={() => turn(-1)}>{t('Назад')}</Button>
              <span className="num">{t`${pages[0] + 1} и ${pages[1] + 1}`}</span>
              <Button size="small" onClick={() => turn(1)} disabled={pages[0] + 1 >= (va?.pages.length ?? 1) && pages[1] + 1 >= (vb?.pages.length ?? 1)}>{t('Вперёд')}<Icon name="caretRight" /></Button>
              <Segmented label={t('Как показать')} value={show} onValue={setShow} options={[['pair', t('Рядом')], ['stack', t('Наложить')]]} />
            </div>
            <div className="pair-names"><span>{a.name}</span><span>{b.name}</span></div>
            {va && vb && (show === 'pair' ? (
              <div className="pair">
                <div><MarkedPage view={va} page={pages[0]} spots={spots('A', pages[0])} /></div>
                <div><MarkedPage view={vb} page={pages[1]} spots={spots('B', pages[1])} /></div>
              </div>
            ) : (
              <div className="overlap">
                <MarkedPage view={va} page={pages[0]} />
                <MarkedPage view={vb} page={pages[1]} />
              </div>
            ))}
            {show === 'stack' && <p className="pv-note">{t('Чёрное совпадает, светлое отличается')}</p>}
          </div>
        )}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        {a && b && (
          <div className="search-form">
            <Field label={t('Было')}><Select label={t('Первая версия')} value={a.id} onValue={choose(0)} options={names} /></Field>
            <Field label={t('Стало')}><Select label={t('Вторая версия')} value={b.id} onValue={choose(1)} options={names} /></Field>
            <Check value={visual} onValue={setVisual} hint={t('Медленнее, зато видны изменения в картинках, печатях и подписях')}>{t('Сравнить и по виду')}</Check>
            {step && <><p className="hint" role="status">{step.label ?? t('Сравниваю')}</p><Progress value={step.done} label={t('Сравнение')} /></>}
            {error && <p className="note bad">{error}</p>}
            {same && <p className="note good">{res.visualOnly ? t('На вид файлы одинаковые.') : t('Текст в файлах одинаковый.')}{!visual && !res.visualOnly ? t(' Чтобы проверить картинки и печати, включите сравнение по виду.') : ''}</p>}
            {res && !same && (
              <div className="bench-bar">
                <span role="status">{t`${res.changes.length} ${plural(res.changes.length, 'отличие', 'отличия', 'отличий')}, совпадает ${Math.floor(res.similarity * 100)}%`}</span>
                <span className="grow" />
                <Button size="small" icon="download" onClick={() => void call('compareReport', [toPdfFile(a), toPdfFile(b), res]).then(saveFile).catch(toastError)}>{t('Отчёт в PDF')}</Button>
              </div>
            )}
            {res && res.pagesA !== res.pagesB && <p className="note">{t`Страниц стало ${res.pagesB > res.pagesA ? t('больше') : t('меньше')}: было ${pagesWord(res.pagesA)}, теперь ${res.pagesB}.`}</p>}
            {res?.visualOnly && !same && <p className="note">{t('В одном из файлов нет текста, поэтому сравнение идёт по картинке. Чтобы сравнить слова, сначала распознайте скан.')}</p>}
          </div>
        )}
        <div className="hits">
          {res?.changes.slice(0, 500).map((c, i) => (
            <button key={i} type="button" className="change" aria-current={i === at} onClick={() => go(i)}>
              <span className="num">{c.pageB + 1}</span>
              <span>
                {c.kind === 'visual' ? t('Изменилась картинка') : <>{c.before && <del>{cut(c.before)}</del>}{c.after && <ins>{cut(c.after)}</ins>}</>}
              </span>
            </button>
          ))}
        </div>
      </aside>
    </div>
  );
}

const clamp = (v: number, n = 1) => Math.min(n - 1, Math.max(0, v));
const cut = (s: string) => (s.length > 260 ? `${s.slice(0, 180)} … ${s.slice(-60)}` : s);
