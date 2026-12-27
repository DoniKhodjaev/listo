import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { track } from '@/editor/gesture';
import { colon, t } from '@/i18n';
import { filesWord, toolById } from '@/tools/registry';
import { GROUPS, type Opts, type Tool } from '@/tools/types';
import { Icon } from '@/ui/icons';
import { Button, Check, Field, IconButton, Modal, useMenu } from '@/ui/kit';
import { uid } from '../db';
import { chooseFiles, useDesk } from '../desk';
import { desktop } from '../desktop';
import { DropZone, LeftOut } from '../DeskView';
import { Fields } from '../Fields';
import { canPickFolder, choosePlace, placeName, type Place } from '../folders';
import { findEntries } from '../Home';
import { stopJob, useJobs } from '../jobs';
import { Preview } from '../Preview';
import { readFiles } from '../read';
import { go } from '../router';
import { dropRun, startWork, useRuns } from '../runs';
import { saveFile } from '../save';
import { blankScenario, copyOf, gives, isLast, isPreset, makeStep, presets, problems, putScenario, removeScenario, runChain, scenarioById, scenarioFromFile, scenarioToFile, STEP_TOOLS, summary, takesOf, useScenarios, type Scenario, type Step } from '../scenarios';
import { toast, toastError } from '../toast';
import { acceptOf, BenchFiles, Results } from '../ToolPage';
import { forgetWatch, startWatch, stopWatch, useWatch } from '../watch';
import './scenarios.css';
import { Tile } from '../Tile';

export default function Scenarios({ id }: { id?: string; mode?: string }) {
  const ready = useScenarios((s) => s.ready);
  const own = useScenarios((s) => s.list.find((x) => x.id === id));
  const s = own ?? presets().find((p) => p.id === id);
  if (!ready) return <div className="screen-wait"><Icon name="spinner" size={30} className="spin" /></div>;
  return s ? <Route s={s} /> : <Index />;
}

/* ---------- Все сценарии ---------- */

function Index() {
  const own = useScenarios((s) => s.list).filter((s) => s.steps.length);
  useEffect(() => void (document.title = t('Сценарии — Listo')), []);
  const create = () => {
    const s = blankScenario();
    putScenario(s);
    go(`/scenarios/${s.id}`);
  };
  const take = async () => {
    const [f] = await readFiles(await chooseFiles('.json', false));
    if (!f) return;
    const s = scenarioFromFile(f.bytes);
    if (!s) return toast(t`«${f.name}» — не сценарий Listo. Нужен файл, сохранённый через меню сценария.`, { kind: 'bad' });
    putScenario(s);
    go(`/scenarios/${s.id}`);
  };
  return (
    <div className="scn">
      <header className="scn-head">
        <div>
          <h1>{t('Сценарии')}</h1>
          <p>{t('Соберите маршрут один раз, и любая пачка файлов пройдёт все шаги по одной кнопке.')}</p>
        </div>
        <Button icon="upload" onClick={() => void take().catch(toastError)}>{t('Взять из файла')}</Button>
        <Button main icon="plus" onClick={create}>{t('Новый сценарий')}</Button>
      </header>
      {own.length > 0 && <div className="slips">{own.map((s) => <Card key={s.id} s={s} own />)}</div>}
      <h2>{t('Готовые маршруты')}</h2>
      <div className="slips">{presets().map((s) => <Card key={s.id} s={s} />)}</div>
    </div>
  );
}

function Card({ s, own }: { s: Scenario; own?: boolean }) {
  const m = useMenu();
  const w = useWatch((x) => x.map[s.id]);
  const items = own ? cardMenu(s) : [];
  return (
    <article className="slip" onContextMenu={own ? m.open(items) : undefined}>
      <a className="slip-hit" href={`#/scenarios/${s.id}`}>
        <h3>{s.name}</h3>
        <ol>{s.steps.map((x) => <li key={x.id}><Tile id={x.tool} /><span>{toolById(x.tool)?.title}</span></li>)}</ol>
      </a>
      {w?.on && <p className="slip-watch"><Icon name="eye" size={16} />{t`Следит за папкой «${placeName(w.from)}»`}</p>}
      {own && <IconButton small icon="dots" className="slip-menu" label={t`Действия со сценарием ${s.name}`} onClick={m.open(items)} />}
      {m.node}
    </article>
  );
}

const cardMenu = (s: Scenario) => [
  { label: t('Дублировать'), icon: 'copy' as const, run: () => putScenario(copyOf(s, t`${s.name}, копия`)) },
  { label: t('Сохранить в файл'), icon: 'download' as const, run: () => void saveFile({ name: `${s.name}.json`, bytes: scenarioToFile(s), mime: 'application/json' }).catch(toastError) },
  null,
  { label: t('Удалить'), icon: 'trash' as const, bad: true, run: () => {
    removeScenario(s.id);
    forgetWatch(s.id);
    if (location.hash.includes(s.id)) go('/scenarios');
    toast(t`Сценарий «${s.name}» удалён`, { action: { label: t('Вернуть'), run: () => putScenario(s) } });
  } },
];

/* ---------- Один сценарий ---------- */

function Route({ s }: { s: Scenario }) {
  const all = useDesk((d) => d.files);
  const picked = useDesk((d) => d.picked);
  const takes = takesOf(s.steps);
  const files = useMemo(() => all.filter((f) => takes.includes(f.kind) && !f.broken), [all, takes.join()]); // eslint-disable-line
  const chosen = useMemo(() => {
    const p = files.filter((f) => picked.includes(f.id));
    return p.length ? p : files;
  }, [files, picked]);
  const usable = chosen.filter((f) => !f.locked);
  const spoiled = useMemo(() => all.filter((f) => takes.includes(f.kind) && f.broken), [all, takes.join()]); // eslint-disable-line
  const [active, setActive] = useState('');
  const current = chosen.find((f) => f.id === active) ?? chosen[0];
  const [sel, setSel] = useState<string | null>(s.steps[0]?.id ?? null);
  const step = s.steps.find((x) => x.id === sel);
  const tool = toolById(step?.tool);
  const bad = useMemo(() => problems(s.steps), [s.steps]);
  const key = `scenario:${s.id}`;
  const run = useRuns((r) => r.map[key]);
  const job = useJobs((j) => j.list.find((x) => x.id === run?.jobId));
  const busy = job?.state === 'run';
  const watch = useWatch((w) => w.map[s.id]);
  const [folders, setFolders] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => void (document.title = t`${s.name} — Listo`), [s.name]);
  // Пустой сценарий, в который так ничего и не добавили, хранить незачем
  useEffect(() => () => {
    const x = scenarioById(s.id);
    if (x && !x.steps.length) removeScenario(s.id);
  }, [s.id]);

  // Готовый маршрут остаётся как был: первая же правка делает из него ваш собственный
  const change = (p: Partial<Scenario>) => {
    if (!isPreset(s.id)) return putScenario({ ...s, ...p });
    const own = { ...s, ...p, id: uid() };
    putScenario(own);
    location.replace(`#/scenarios/${own.id}`);
  };
  const setOpts = (p: Opts) => step && change({ steps: s.steps.map((x) => (x.id === step.id ? { ...x, opts: { ...x.opts, ...p }, asks: x.asks?.filter((k) => !(k in p)) } : x)) });
  const add = (t: Tool) => {
    const next = makeStep(t.id);
    const at = s.steps.length && isLast(s.steps.at(-1)!.tool) ? s.steps.length - 1 : s.steps.length;
    change({ steps: s.steps.toSpliced(at, 0, next) });
    setSel(next.id);
  };
  const drop = (id: string) => {
    const at = s.steps.findIndex((x) => x.id === id);
    const steps = s.steps.filter((x) => x.id !== id);
    change({ steps });
    if (id === sel) setSel(steps[Math.min(at, steps.length - 1)]?.id ?? null);
  };
  const start = () => {
    const { steps } = s;
    void startWork(key, colon(s.name, usable.length === 1 ? usable[0].name : filesWord(usable.length)), `/scenarios/${s.id}`, usable, (list, c) => runChain(steps, list, c)).then(() => top.current?.scrollIntoView({ block: 'start' }));
  };
  const open = !!s.steps.length && !bad.size;
  const asTool = { id: key, title: s.name, pipe: s.steps.length > 0 && gives(s.steps.at(-1)!) === 'pdf' } as Tool;

  return (
    <div className="bench" ref={top}>
      <DropZone className="bench-mat scn-mat mat">
        {run?.result ? <Results tool={asTool} run={run} result={run.result} onBack={() => dropRun(key)} /> : (
          <>
            <Slip s={s} sel={sel} bad={bad} at={busy ? job.done * s.steps.length : -1} label={job?.label} onSel={setSel} onChange={change} onDrop={drop} />
            <div className="scn-files">
              <BenchFiles files={files} chosen={chosen} current={current} accept={acceptOf({ takes })} onActive={setActive}>
                {tool?.preview && current?.kind === 'pdf' && !current.locked && !busy ? <Preview key={current.id + step!.id} tool={tool} opts={{ ...tool.defaults, ...step!.opts }} file={current} onOpts={setOpts} /> : undefined}
              </BenchFiles>
            </div>
          </>
        )}
      </DropZone>
      <aside className="bench-panel">
        {step && tool ? (
          <>
            <header className="tool-head">
              <Tile id={tool.id} />
              <div><h2>{tool.title}</h2><p>{tool.lead}</p></div>
              <IconButton icon="trash" label={t('Убрать шаг')} onClick={() => drop(step.id)} />
            </header>
            <div className="bench-fields">
              <Fields fields={tool.fields} value={{ ...tool.defaults, ...step.opts }} onChange={setOpts} file={current} />
              {!tool.fields.length && <p className="note">{t('У этого шага нет настроек.')}</p>}
              {tool.fields.some((f) => f.t === 'password') && <p className="note">{t('Пароль помним, пока Listo открыт. На диск он не записывается.')}</p>}
            </div>
          </>
        ) : <Picker steps={s.steps} onPick={add} />}
        <div className="bench-do">
          <LeftOut files={spoiled} />
          {watch?.on && <p className="note watching"><Icon name="eye" />{t`Слежу за папкой «${placeName(watch.from)}».`} {!watch.done ? t('Жду новые файлы.') : watch.last ? t`Готово: ${watch.done}, последний файл «${watch.last}».` : t`Готово: ${watch.done}.`}</p>}
          {busy ? <Button size="big" wide icon="stop" onClick={() => stopJob(job.id)}>{t('Остановить')}</Button>
            : <Button main size="big" wide disabled={!open || !usable.length || !!run?.result} onClick={start}>{t`Запустить${usable.length > 1 ? colon('', filesWord(usable.length)) : ''}`}</Button>}
          {watch?.on ? <Button wide icon="stop" onClick={() => stopWatch(s.id)}>{t('Больше не следить')}</Button> : <Button wide icon="folder" className="to-folder" disabled={!open} onClick={() => setFolders(true)}>{t('Следить за папкой')}</Button>}
        </div>
      </aside>
      {folders && <Folders s={s} onClose={() => setFolders(false)} />}
    </div>
  );
}

/** Маршрутный лист: шаги по порядку, выполненные отмечаются галочкой */
function Slip({ s, sel, bad, at, label, onSel, onChange, onDrop }: { s: Scenario; sel: string | null; bad: Map<string, string>; at: number; label?: string; onSel: (id: string | null) => void; onChange: (p: Partial<Scenario>) => void; onDrop: (id: string) => void }) {
  const [order, setOrder] = useState<Step[] | null>(null);
  const [held, setHeld] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const m = useMenu();
  const steps = order ?? s.steps;
  const busy = at >= 0;

  const grab = (e: React.PointerEvent, id: string) => {
    if (e.button || busy) return;
    e.preventDefault();
    setHeld(id);
    let now = s.steps;
    track(e, {
      move: (p) => {
        const rows = [...list.current!.children] as HTMLElement[];
        const from = now.findIndex((x) => x.id === id);
        const to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return p.clientY < b.top + b.height / 2; });
        const place = (to < 0 ? rows.length : to) - (to < 0 || to > from ? 1 : 0);
        if (place === from) return;
        now = now.toSpliced(from, 1).toSpliced(place, 0, now[from]);
        setOrder(now);
      },
      up: () => { setHeld(''); setOrder(null); if (now !== s.steps) onChange({ steps: now }); },
      cancel: () => { setHeld(''); setOrder(null); },
    });
  };
  const shift = (e: React.KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1;
    if (to < 0 || to >= steps.length) return;
    e.preventDefault();
    const focus = () => (list.current?.children[to]?.querySelector('.leg-grip') as HTMLElement | null)?.focus();
    flushSync(() => onChange({ steps: steps.toSpliced(i, 1).toSpliced(to, 0, steps[i]) }));
    focus();
    // Из готового маршрута получается свой, и лист рисуется заново
    requestAnimationFrame(() => { if (document.activeElement === document.body) focus(); });
  };

  return (
    <section className="slip route" aria-label={t('Маршрут')}>
      <a className="slip-back" href="#/scenarios"><Icon name="caretLeft" size={16} />{t('Все сценарии')}</a>
      <div className="slip-title">
        <input value={s.name} aria-label={t('Название сценария')} onChange={(e) => onChange({ name: e.target.value })} onBlur={() => !s.name.trim() && onChange({ name: t('Сценарий') })} />
        {!isPreset(s.id) && s.steps.length > 0 && <IconButton small icon="dots" label={t('Действия со сценарием')} onClick={m.open(cardMenu(s))} />}
        {m.node}
      </div>
      <ol ref={list}>
        {steps.map((x, i) => {
          const done = at >= i + 1;
          const now = busy && !done && at >= i;
          const wrong = bad.get(x.id);
          const about = summary(x);
          return (
            <li key={x.id} className={['leg', x.id === sel && 'on', x.id === held && 'held', now && 'now'].filter(Boolean).join(' ')}>
              <button type="button" className="leg-grip" aria-label={t`Переставить «${toolById(x.tool)?.title}» стрелками вверх и вниз`} disabled={busy} onPointerDown={(e) => grab(e, x.id)} onKeyDown={(e) => shift(e, i)}><Icon name="dotsSix" size={16} /></button>
              <button type="button" className="leg-hit" aria-pressed={x.id === sel} onClick={() => onSel(x.id)}>
                <Tile id={x.tool} />{done && <i role="img" aria-label={t('Сделано')}><Icon name="checkBold" size={11} /></i>}
                <span>
                  <b>{toolById(x.tool)?.title ?? t('Неизвестный шаг')}</b>
                  {now ? <small className="live">{label?.replace(`${toolById(x.tool)?.title}: `, '') ?? t('Работаю')}</small> : wrong ? <small className="wrong">{wrong}</small> : about && <small>{about}</small>}
                </span>
              </button>
              {!busy && <IconButton small icon="x" className="leg-x" label={t('Убрать шаг')} onClick={() => onDrop(x.id)} />}
              {now && <i className="leg-bar" style={{ scale: `${Math.max(0.02, at - i)} 1` }} />}
            </li>
          );
        })}
      </ol>
      {!busy && (steps.length ? <button type="button" className={sel ? 'leg-add' : 'leg-add on'} onClick={() => onSel(null)}><Icon name="plus" />{t('Добавить шаг')}</button> : <p className="slip-empty">{t('Выберите первый шаг справа. Файлы, которые лежат на столе, пойдут по маршруту сверху вниз.')}</p>)}
    </section>
  );
}

function Picker({ steps, onPick }: { steps: Step[]; onPick: (t: Tool) => void }) {
  const [q, setQ] = useState('');
  const kind = steps.length ? gives(steps.at(-1)!) : null;
  // Последний шаг с паролем или подписью не мешает: новый встанет перед ним
  const before = steps.length > 1 && isLast(steps.at(-1)!.tool) ? gives(steps.at(-2)!) : kind;
  const fits = (t: Tool) => !before || t.takes.includes(before);
  const usable = STEP_TOOLS.filter(fits);
  const found = q.trim() ? findEntries(q).map((e) => e.tool).filter((t): t is Tool => !!t && usable.includes(t)) : null;
  const row = (t: Tool) => <button key={t.id} type="button" className="row" data-tip={t.lead} onClick={() => onPick(t)}><Tile id={t.id} /><span>{t.title}</span></button>;
  return (
    <>
      <header className="picker-head">
        <h2>{steps.length ? t('Какой шаг дальше?') : t('С чего начать?')}</h2>
        <label className="find"><Icon name="magnifier" size={18} /><input autoFocus={matchMedia('(hover: hover)').matches} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Найти действие')} aria-label={t('Найти действие')} onKeyDown={(e) => { if (e.key === 'Enter' && found?.[0]) onPick(found[0]); }} /></label>
      </header>
      <div className="bench-fields picker-list">
        {found ? (
          <section>{found.map(row)}{!found.length && <p className="note">{t('Ничего не нашлось. Попробуйте одно слово: «пароль», «сжать», «печать».')}</p>}</section>
        ) : GROUPS.map(([id, title]) => {
          const list = usable.filter((t) => t.group === id);
          return list.length > 0 && <section key={id}><h3>{title}</h3>{list.map(row)}</section>;
        })}
      </div>
    </>
  );
}

/* ---------- Папка на автомате ---------- */

function Folders({ s, onClose }: { s: Scenario; onClose: () => void }) {
  const known = useWatch.getState().map[s.id];
  const [from, setFrom] = useState<Place | null>(known?.from ?? null);
  const [to, setTo] = useState<Place | null>(known?.to ?? null);
  const [old, setOld] = useState(false);
  const [error, setError] = useState('');
  if (!canPickFolder()) return (
    <Modal title={t('Следить за папкой')} onClose={onClose} foot={<Button main onClick={onClose}>{t('Понятно')}</Button>}>
      <p>{t('Этот браузер не даёт сайтам доступ к папкам. Откройте Listo в Chrome или Edge либо поставьте программу для компьютера.')}</p>
    </Modal>
  );
  const begin = async () => {
    setError('');
    try {
      let { id } = s;
      if (isPreset(id)) {
        id = uid();
        putScenario({ ...s, id });
        location.replace(`#/scenarios/${id}`);
      }
      await startWatch(id, from!, to!, old);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const box = (value: Place | null, set: (p: Place) => void, write: boolean, label: string) => (
    <button type="button" className={value ? 'filebox full' : 'filebox'} aria-label={label} onClick={async () => { const p = await choosePlace(write).catch(toastError); if (p) set(p); }}>
      <Icon name="folder" /><span>{value ? (typeof value === 'string' ? value : value.name) : t('Выбрать папку')}</span>
    </button>
  );
  return (
    <Modal title={t('Следить за папкой')} onClose={onClose} foot={<><Button onClick={onClose}>{t('Отмена')}</Button><Button main disabled={!from || !to} onClick={begin}>{t('Начать следить')}</Button></>}>
      <p>{t`Новый файл из первой папки пройдёт сценарий «${s.name}», готовый ляжет во вторую. Исходный останется на месте.`}</p>
      <Field label={t('Откуда брать файлы')}>{box(from, setFrom, false, t('Папка с новыми файлами'))}</Field>
      <Field label={t('Куда складывать готовые')} error={error}>{box(to, setTo, true, t('Папка для готовых файлов'))}</Field>
      <Check value={old} onValue={setOld}>{t('Обработать и те файлы, что уже лежат в папке')}</Check>
      <p className="note">{desktop ? t('Слежение работает, пока открыт Listo, и само продолжится после перезапуска.') : t('Слежение работает, пока открыта эта вкладка.')}</p>
    </Modal>
  );
}
