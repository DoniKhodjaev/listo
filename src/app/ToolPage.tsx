import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { OutFile } from '@/core/env';
import type { FileKind } from '@/core/kinds';
import { humanSize } from '@/core/pages';
import { colon, onLang, t } from '@/i18n';
import { filesWord, TOOLS } from '@/tools/registry';
import type { Opts, Tool } from '@/tools/types';
import { inCompany, inLine, useFit } from '@/ui/fit';
import { Icon } from '@/ui/icons';
import { Button, IconButton, Progress, useMenu } from '@/ui/kit';
import { calm, onStacked, stacked, touch } from '@/ui/system';
import { addOutputs, fileById, openDialog, pickOnly, removeFiles, updateFile, useDesk, type DeskFile } from './desk';
import { desktop } from './desktop';
import { DropZone, FileSheet, Invite, LeftOut } from './DeskView';
import { isUnsaved } from './disk';
import { Fields } from './Fields';
import { stopJob, useJobs, type Job } from './jobs';
import { PicturePreview } from './Picture';
import { Preview } from './Preview';
import { ResultSheet } from './ResultSheet';
import { go } from './router';
import type { RunResult } from './run';
import { dropRun, startRun, useRuns, type Run } from './runs';
import { canPickFolder, canShare, saveAll, saveOver, saveToFolder, shareFiles } from './save';
import { rememberTool, setSettings, toggleFavorite, useSettings } from './settings';
import { MoreSources, openPhone, SortFiles } from './Sources';
import { Tile } from './Tile';
import { toast, toastError } from './toast';

const SCREENS: Record<string, React.LazyExoticComponent<(p: { tool: Tool }) => React.ReactNode>> = {
  search: lazy(() => import('./screens/Search')),
  summary: lazy(() => import('./screens/Summary')),
  compare: lazy(() => import('./screens/Compare')),
  stats: lazy(() => import('./screens/Stats')),
  verify: lazy(() => import('./screens/Verify')),
  checksum: lazy(() => import('./screens/Checksum')),
  archive: lazy(() => import('./screens/Archive')),
  scan: lazy(() => import('./screens/Scan')),
  'read-aloud': lazy(() => import('./screens/ReadAloud')),
  fill: lazy(() => import('./screens/Fill')),
  request: lazy(() => import('./screens/Request')),
  'sign-request': lazy(() => import('./screens/SignRequest')),
};

const ACCEPT: Record<FileKind, string> = {
  pdf: '.pdf', image: 'image/*,.heic,.heif,.tif,.tiff,.avif,.cbz', office: '.doc,.docx,.docm,.rtf,.odt,.xls,.xlsx,.xlsm,.ods,.ppt,.pptx,.pps,.ppsx,.odp',
  text: '.html,.htm,.md,.markdown,.txt,.eml,.epub,.fb2,.fb2.zip,.log', data: '.csv,.tsv,.json,.xml', other: '',
};
export const acceptOf = (t: { takes: FileKind[] }) => (t.takes.includes('other') ? '' : t.takes.map((k) => ACCEPT[k]).join(','));

/** В браузерное хранилище пароли и файлы не пишем */
const memo = (tool: Tool, o: Opts): Opts => {
  const secret = new Set(tool.fields.filter((f) => ['password', 'file', 'files', 'asset', 'layers'].includes(f.t)).map((f) => f.k));
  // Настройки по умолчанию не запоминаем: на другом языке в полях остался бы прежний образец текста
  const own = (k: string, v: unknown) => JSON.stringify(v) !== JSON.stringify(tool.defaults[k]);
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => !secret.has(k) && !['area', 'areas', 'spot'].includes(k) && own(k, v)));
};
const live = new Map<string, Opts>();
onLang(() => live.clear());

/** Открыть инструмент сразу с нужными настройками */
export function presetTool(tool: Tool, o: Opts): Opts {
  const opts = { ...tool.defaults, ...useSettings.getState().options[tool.id], ...o };
  live.set(tool.id, opts);
  return opts;
}

export function ToolPage({ tool }: { tool: Tool }) {
  useEffect(() => {
    rememberTool(tool.id);
    document.title = t`${tool.title} — Listo`;
  }, [tool.id, tool.title]);
  const Screen = tool.screen ? SCREENS[tool.screen] : undefined;
  if (Screen) return <Suspense fallback={<div className="screen-wait"><Icon name="spinner" size={30} className="spin" /></div>}><Screen tool={tool} /></Suspense>;
  return <Bench key={tool.id} tool={tool} />;
}

/** Поля ставим в редакторе живыми: их можно подвинуть, переименовать или удалить до сохранения */
async function byHand(id: string, o: Opts): Promise<void> {
  const [{ openDoc }, { setTool }, { placeFields }] = await Promise.all([import('@/editor/files'), import('@/editor/state'), import('@/editor/actions')]);
  if (!(await openDoc(id))) return;
  go(`/editor/${id}`);
  setTool('field');
  await placeFields(id, o.pages, { lines: o.lines, cells: o.cells, checks: o.checks });
}

export function ToolHead({ tool }: { tool: Tool }) {
  const fav = useSettings((s) => s.favorites.includes(tool.id));
  return (
    <header className="tool-head">
      <Tile id={tool.id} />
      <div>
        <h1>{tool.title}</h1>
        <p>{tool.lead}</p>
      </div>
      <IconButton icon={fav ? 'starFill' : 'star'} label={fav ? t('Убрать из избранного') : t('В избранное')} pressed={fav} onClick={() => toggleFavorite(tool.id)} />
    </header>
  );
}

/** На телефоне настройки стоят под образцом, и с первого взгляда их не видно: кнопка ведёт к ним и обратно */
function Between({ bench, fields, sample }: { bench: RefObject<HTMLElement | null>; fields: RefObject<HTMLElement | null>; sample: boolean }) {
  const under = useSyncExternalStore(onStacked, stacked);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!under) return;
    // Настройки уже перед глазами, если начинаются выше нижней трети экрана
    const eye = new IntersectionObserver(([e]) => setSeen(e.isIntersecting || e.boundingClientRect.top < 0), { rootMargin: '0px 0px -35% 0px' });
    eye.observe(fields.current!);
    return () => eye.disconnect();
  }, [under, fields]);
  if (!under || (seen && !sample)) return null;
  const move = () => (seen ? bench.current!.querySelector('.pv') ?? bench.current! : fields.current!)
    .scrollIntoView({ block: 'start', behavior: calm() ? 'instant' : 'smooth' });
  return <Button icon={seen ? 'eye' : 'sliders'} onClick={move}>{seen ? t('Образец') : t('Настройки')}</Button>;
}

function Bench({ tool }: { tool: Tool }) {
  const all = useDesk((s) => s.files);
  const picked = useDesk((s) => s.picked);
  const files = useMemo(() => all.filter((f) => tool.takes.includes(f.kind) && !f.broken || (tool.id === 'repair' && f.kind === 'pdf')), [all, tool]);
  const spoiled = useMemo(() => (tool.id === 'repair' ? [] : all.filter((f) => tool.takes.includes(f.kind) && f.broken)), [all, tool]);
  const chosen = useMemo(() => {
    const p = files.filter((f) => picked.includes(f.id));
    return p.length ? p : files;
  }, [files, picked]);
  const [opts, setOpts] = useState<Opts>(() => live.get(tool.id) ?? { ...tool.defaults, ...useSettings.getState().options[tool.id] });
  const [active, setActive] = useState('');
  const last = useRuns((s) => s.map[tool.id]);
  const result = last?.result;
  const top = useRef<HTMLDivElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const job = useJobs((s) => s.list.find((j) => j.id === last?.jobId));
  const busy = job?.state === 'run';
  const none = tool.mode === 'none';
  const need = tool.min ?? 1;
  const locked = chosen.filter((f) => f.locked);
  const usable = chosen.filter((f) => !f.locked);
  const enough = none || usable.length >= need;
  const current = chosen.find((f) => f.id === active) ?? chosen[0];
  const onlyApp = tool.desktop && !desktop;

  const change = (p: Opts) => setOpts((o) => {
    const next = { ...o, ...p };
    live.set(tool.id, next);
    return next;
  });

  const run = () => {
    setSettings({ options: { ...useSettings.getState().options, [tool.id]: memo(tool, opts) } });
    void startRun(tool, usable, opts).then(() => top.current?.scrollIntoView({ block: 'start' }));
  };

  return (
    <div className="bench" ref={top}>
      <DropZone className="bench-mat mat">
        {result ? (
          <Results tool={tool} run={last!} result={result} onBack={() => dropRun(tool.id)} />
        ) : none ? (
          onlyApp ? <div className="invite"><h2>{t('Нужна программа для компьютера')}</h2><p>{tool.lead}</p></div> : tool.preview ? <Preview tool={tool} opts={opts} onOpts={change} /> : <div className="invite quiet"><Tile id={tool.id} /></div>
        ) : (
          <BenchFiles files={files} chosen={chosen} current={current} accept={acceptOf(tool)} pdf={tool.takes.includes('pdf')} onActive={setActive}>
            {tool.preview && (current && !current.locked && !busy ? (
              tool.preview === 'picture' || tool.preview === 'weight'
                ? <PicturePreview key={current.id} tool={tool} opts={opts} file={current} first={current === chosen[0]} onOpts={change} />
                : <Preview key={current.id} tool={tool} opts={opts} file={current} onOpts={change} />
            ) : <></>)}
          </BenchFiles>
        )}
        {busy && <Working job={job} title={tool.title} />}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        <div className="bench-fields" ref={fields}>
          <Fields fields={tool.fields} value={opts} onChange={change} file={current} />
          {!tool.fields.length && <p className="note">{t('Настроек нет: нажмите кнопку.')}</p>}
        </div>
        <div className="bench-do">
          <LeftOut files={spoiled} />
          {locked.length > 0 && <p className="note warn">{locked.length === 1 ? t`«${locked[0].name}» закрыт паролем: нажмите на его лист и введите пароль.` : t`Закрыты паролем: ${locked.length}. Нажмите на лист, чтобы ввести пароль.`}</p>}
          {tool.id === 'make-form' && current && !current.locked && !busy && !result && <Button wide onClick={() => void byHand(current.id, opts).catch(toastError)}>{t('Проверить и поправить в редакторе')}</Button>}
          {!none && !enough && files.length > 0 && <p className="note">{t`Нужно хотя бы ${filesWord(need)}.`}</p>}
          <div className="bench-go">
            {tool.fields.length > 0 && !result && <Between bench={top} fields={fields} sample={!!tool.preview} />}
            <Button main size="big" wide busy={busy} disabled={!enough || busy || onlyApp} onClick={run}>
              {tool.action}{!none && usable.length > 1 ? colon('', filesWord(usable.length)) : ''}
            </Button>
          </div>
        </div>
      </aside>
    </div>
  );
}

const barRoom = (bar: HTMLElement, step: number) => (step < 2 ? inLine(bar) : inCompany(bar));

/** Файлы, с которыми работает инструмент или сценарий. С превью файлы ужимаются в полоску сверху. */
export function BenchFiles({ files, chosen, current, accept, pdf, onActive, children }: { files: DeskFile[]; chosen: DeskFile[]; current?: DeskFile; accept: string; pdf?: boolean; onActive: (id: string) => void; children?: React.ReactNode }) {
  const picked = useDesk((s) => s.picked);
  const [all, setAll] = useState(false);
  const bar = useFit(2, barRoom);
  if (!files.length) return <Invite title={pdf ? t('Положите PDF на стол') : accept === ACCEPT.image ? t('Положите картинки на стол') : t('Положите файлы на стол')} hint={touch ? t('Выберите их на этом устройстве. Никуда не отправляются: работа идёт прямо у вас.') : t('Перетащите их сюда, вставьте из буфера или выберите на компьютере. Никуда не отправляются: работа идёт прямо у вас.')} accept={accept} />;
  const strip = !!children;
  return (
    <>
      <div ref={bar} className="bench-bar">
        <span>{chosen.length === files.length ? t`В работе: ${filesWord(chosen.length)}` : t`В работе ${chosen.length} из ${files.length}`}</span>
        {picked.some((id) => files.some((f) => f.id === id)) && <Button size="small" onClick={() => pickOnly([])}>{t('Взять все')}</Button>}
        {files.length > 12 && strip && <Button size="small" onClick={() => setAll(!all)}>{all ? t('Свернуть') : t('Показать все')}</Button>}
        <span className="grow" />
        {files.length > 1 && <SortFiles />}
        <span className="last-two">
          <MoreSources><Button size="small" icon="plus" aria-label={t('Добавить')} onClick={() => void openDialog(accept)}><span className="long">{t('Добавить')}</span></Button></MoreSources>
          <IconButton icon="trash" label={t('Убрать взятые файлы со стола')} onClick={() => removeFiles(chosen.map((f) => f.id))} />
        </span>
      </div>
      {(!strip || files.length > 1 || files[0].locked) && (
        <div className={strip ? (all ? 'sheets strip all' : 'sheets strip') : 'sheets'}>
          {files.map((f) => (
            <FileSheet
              key={f.id} file={f} small={strip} among={files} picked={picked.includes(f.id)} active={strip && files.length > 1 && f.id === current?.id}
              onPick={(e) => {
                if (strip && !e.ctrlKey && !e.metaKey) return onActive(f.id);
                const now = useDesk.getState().picked;
                pickOnly(now.includes(f.id) ? now.filter((x) => x !== f.id) : [...now, f.id]);
              }}
            />
          ))}
        </div>
      )}
      {children}
    </>
  );
}

export function Working({ job, title }: { job: Job; title: string }) {
  return (
    <div className="working" role="status">
      <div>
        <h2>{job.label ?? t('Работаю')}</h2>
        <Progress value={job.done} label={title} />
        <p>{t('Можно перейти в другой раздел: работа продолжится, результат будет в «Заданиях».')}</p>
        <Button icon="stop" onClick={() => stopJob(job.id)}>{t('Остановить')}</Button>
      </div>
    </div>
  );
}

/** На столе уже новое, а на диске прежнее. За каждый файл браузер спрашивает отдельно, поэтому пачкой пишет только программа. */
function updated(ids: string[]): void {
  const late = ids.filter((id) => isUnsaved(fileById(id)));
  const write = async () => { for (const id of late) await saveOver(id); };
  const own = late.length > 0 && (desktop || late.length === 1);
  toast(t('Файлы на столе обновлены'), { kind: 'good', action: own ? { label: late.length > 1 ? t('Сохранить в исходные файлы') : t('Сохранить в исходный файл'), run: () => void write().catch(toastError) } : undefined });
}

export function Results({ tool, run, result, onBack }: { tool: Tool; run: Run; result: RunResult; onBack: () => void }) {
  const { files } = result;
  const size = files.reduce((s, f) => s + f.bytes.length, 0);
  const next = useMenu();
  const { sources } = run;
  const isPdf = (f: OutFile) => f.mime === 'application/pdf';
  const more = <><span className="long">{t('Продолжить в другом инструменте')}</span><span className="short">{t('Продолжить')}</span></>;
  const pdfs = files.filter(isPdf);
  const put = (then?: (list: DeskFile[]) => void) => {
    const list = addOutputs(files);
    pickOnly(list.map((f) => f.id));
    if (then) then(list);
    else {
      toast(files.length === 1 ? t('Файл лежит на столе') : t('Файлы лежат на столе'), { kind: 'good' });
      go('/');
    }
  };
  // Один файл вошёл, один вышел: можно заменить исходный, не плодя копии
  const pictures = tool.group === 'image';
  const swap = (pictures || (tool.pipe && pdfs.length === files.length)) && files.length === sources.length && result.from.every((n, i) => n === sources[i]?.name) && sources.every((x) => fileById(x.id)?.kind === (pictures ? 'image' : 'pdf'));
  return (
    <div className="results">
      <div className="bench-bar">
        <h2>{t`Готово: ${filesWord(files.length)}, ${humanSize(size)}`}</h2>
        <span className="grow" />
        <Button size="small" icon="undo" aria-label={t('Изменить настройки')} onClick={onBack}><span className="long">{t('Изменить настройки')}</span><span className="short">{t('Настройки')}</span></Button>
      </div>
      <div className="results-do">
        <Button main size="big" icon="download" onClick={() => void saveAll(files, `${tool.title}.zip`).catch(toastError)}>{desktop ? t('Сохранить') : files.length > 1 ? t('Скачать архивом') : t('Скачать')}</Button>
        {canShare(files) && <Button size="big" icon="share" onClick={() => void shareFiles(files).catch(toastError)}>{t('Поделиться')}</Button>}
        {files.length > 1 && canPickFolder() && !desktop && <Button size="big" icon="folder" onClick={() => void saveToFolder(files).catch(toastError)}>{t('В папку')}</Button>}
        {swap && <Button size="big" className="later" icon="check" onClick={() => { files.forEach((f, i) => updateFile(sources[i].id, pictures ? { bytes: f.bytes, name: f.name } : { bytes: f.bytes, password: '' })); updated(sources.map((x) => x.id)); onBack(); }}>{t('Заменить исходные')}</Button>}
        <Button size="big" icon="plus" onClick={() => put()}>{t('На стол')}</Button>
        {pdfs.length > 0 && <Button size="big" className="later" icon="caretDown" aria-label={t('Продолжить в другом инструменте')} onClick={next.open([
          { label: t('Открыть'), icon: 'bookOpen', run: () => put((l) => go(`/view/${l[0].id}`)) },
          { label: t('Открыть в редакторе'), icon: 'pencil', run: () => put((l) => go(`/editor/${l[0].id}`)) },
          { label: t('Разложить страницы'), icon: 'selection', run: () => put(() => go('/pages')) }, null,
          ...TOOLS.filter((t) => ['compress', 'ocr', 'merge', 'stamp', 'protect', 'watermark', 'page-numbers', 'sign'].includes(t.id) && t.id !== tool.id).map((t) => ({ label: t.title, run: () => put(() => go(`/t/${t.id}`)) })),
        ])}>{more}</Button>}
        {pictures && <Button size="big" className="later" icon="caretDown" aria-label={t('Продолжить в другом инструменте')} onClick={next.open(TOOLS.filter((x) => (x.group === 'image' || x.id === 'images-to-pdf') && x.id !== tool.id).map((x) => ({ label: x.title, run: () => put(() => go(`/t/${x.id}`)) })))}>{more}</Button>}
        {desktop && <Button size="big" icon="phone" onClick={() => openPhone({ files })}>{t('На телефон')}</Button>}
        {next.node}
      </div>
      {result.errors.map((e, i) => <p key={i} className="note bad">{e.text.includes(e.name) ? e.text : colon(e.name, e.text)}</p>)}
      <div className="sheets">
        {files.map((f, i) => <ResultSheet key={i} file={f} />)}
      </div>
    </div>
  );
}
