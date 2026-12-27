import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { toolById } from '@/tools/registry';
import { useFit } from '@/ui/fit';
import { Icon } from '@/ui/icons';
import { keyName } from '@/ui/keys';
import { Button, IconButton, Modal, Progress, Tips, Toasts, useMenu } from '@/ui/kit';
import { Picto } from '@/ui/pictograms';
import { system } from '@/ui/system';
import { dayStamp, lang, LANGS, t, texts, timeStamp } from '@/i18n';
import { addDropped, addFiles, whenBack } from './desk';
import { Guard } from './Guard';
import { findEntries, Home } from './Home';
import { clearJobs, stopJob, useJobs } from './jobs';
import { Logo } from './Logo';
import { useNews } from './news';
import { go, scrollTop, useRoute } from './router';
import { addSample } from './sample';
import { setSettings, useSettings } from './settings';
import { openLink, SourceDialogs } from './Sources';
import { Tile } from './Tile';
import { ToolPage } from './ToolPage';
import { Updating } from './Updating';

const Viewer = lazy(() => import('@/viewer/Viewer'));
const Editor = lazy(() => import('@/editor/Editor'));
const Pages = lazy(() => import('./screens/Pages'));
const Scenarios = lazy(() => import('./screens/Scenarios'));
const Library = lazy(() => import('./screens/Library'));
const Settings = lazy(() => import('./screens/Settings'));

const NAV = texts([
  ['', 'Инструменты', 'stats'], ['view', 'Просмотр', 'view'], ['editor', 'Редактор', 'editor'], ['pages', 'Страницы', 'pages'], ['scenarios', 'Сценарии', 'scenario'], ['library', 'Библиотека', 'library'],
] as const);

/** Логотип и кнопки не теснят меню. Пока места вдоволь, оно стоит ровно посередине. На телефоне меню внизу, и шапке хватает места всегда. */
const headRoom = (top: HTMLElement, step: number) => {
  const nav = top.querySelector('.nav')!, side = top.querySelector('.top-side')!.getBoundingClientRect(), own = getComputedStyle(top);
  if (getComputedStyle(nav).position === 'fixed') return true;
  const box = top.getBoundingClientRect(), at = nav.getBoundingClientRect();
  const from = box.left + parseFloat(own.paddingLeft), to = box.right - parseFloat(own.paddingRight);
  return side.right < to + 0.5 && (step > 0 || Math.abs(at.left - from - (to - at.right)) < 1);
};

export function App() {
  const [place = '', arg, more] = useRoute();
  const [find, setFind] = useState(false);
  const tool = place === 't' ? toolById(arg) : undefined;
  const news = useNews();
  const head = useFit(3, headRoom);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Клавиши прокрутки действуют там, где фокус. Если его нет ни у чего, они относятся к странице
      if (document.activeElement === document.body) document.body.focus({ preventScroll: true });
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') {
        e.preventDefault();
        setFind(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'Comma') {
        e.preventDefault();
        go('/settings');
      }
    };
    const typing = () => !!document.activeElement?.closest('input, textarea, select, [contenteditable="true"]');
    const paste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      const files = [...(data?.files ?? [])];
      if (typing() || document.querySelector('dialog[open]')) return;
      const text = data?.getData('text/plain').trim() ?? '';
      if (!files.length && /^https?:\/\/\S+$/i.test(text)) return openLink(text);
      if (!files.length) return;
      e.preventDefault();
      // Снимок экрана из буфера приходит безымянным, а файлы и папки такие же, как если их бросить в окно
      const bare = (f: File) => /^image\.(png|jpe?g)$/i.test(f.name);
      if (!files.some(bare)) return void addDropped(data!);
      void addFiles(files.map((f) => (bare(f) ? new File([f], t`Вставка ${`${dayStamp()} ${timeStamp()}`}.${f.name.split('.').pop()}`, { type: f.type }) : f)));
    };
    // Файл, брошенный мимо стола, не должен открыть себя вместо приложения
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.files.length) return;
      e.preventDefault();
      if (!document.querySelector('dialog[open]')) void addDropped(e.dataTransfer);
    };
    // В Linux щелчок колёсиком вставляет выделенное, даже если это слова из другой программы. Полю ввода они нужны, документу нет.
    // Chrome не вставит, если отменить отпускание кнопки, Firefox ждёт отмены самого щелчка
    const wheel = (e: MouseEvent) => { if (e.button === 1 && !(e.target as Element).closest?.('input, textarea, a[href], [contenteditable="true"]')) e.preventDefault(); };
    const clicks = system === 'linux' ? (['pointerup', 'auxclick'] as const) : [];
    for (const x of clicks) addEventListener(x, wheel);
    addEventListener('keydown', key);
    addEventListener('paste', paste);
    addEventListener('dragover', over);
    addEventListener('drop', drop);
    return () => {
      for (const x of clicks) removeEventListener(x, wheel);
      removeEventListener('keydown', key);
      removeEventListener('paste', paste);
      removeEventListener('dragover', over);
      removeEventListener('drop', drop);
    };
  }, []);

  useEffect(scrollTop, [place, arg]);
  // Ссылка «Открыть пример» с сайта. Сначала на стол вернутся файлы с прошлого раза: образец может быть уже там
  useEffect(() => { if (place === 'sample') void addSample(whenBack()).then(() => { if (/^#\/?sample/.test(location.hash)) go('/'); }); }, [place]);

  let screen;
  if (place === 't' && tool) screen = <ToolPage tool={tool} />;
  else if (place === 'view') screen = <Viewer fileId={arg} page={more} />;
  else if (place === 'editor') screen = <Editor fileId={arg} page={more} />;
  else if (place === 'pages') screen = <Pages fileId={arg} />;
  else if (place === 'scenarios') screen = <Scenarios id={arg} mode={more} />;
  else if (place === 'library') screen = <Library />;
  else if (place === 'settings') screen = <Settings />;
  else screen = <Home />;

  return (
    <div className="shell">
      <header ref={head} className="top">
        <a className="logo" href="#/"><Logo />Listo</a>
        <nav className="nav" aria-label={t('Разделы')}>
          {NAV.map(([id, title, pic]) => (
            <a key={id} href={`#/${id}`} className={id === 'editor' ? 'wide' : id === 'view' && place === 'editor' ? 'near' : undefined} aria-current={(id ? place === id : !place || place === 't') ? 'page' : undefined}><Picto id={pic} size={22} />{title}</a>
          ))}
        </nav>
        <div className="top-side">
          <button type="button" className="top-find" aria-label={t('Найти инструмент')} onClick={() => setFind(true)}><Icon name="magnifier" size={17} /><span>{t('Найти')}</span><kbd>{keyName('Ctrl K')}</kbd></button>
          <Jobs />
          <Look />
          <IconButton icon="gear" className={news ? 'news' : undefined} label={news ? t`Настройки. Вышла версия ${news.version}` : t('Настройки')} keys="Ctrl ," pressed={place === 'settings' || undefined} onClick={() => go('/settings')} />
        </div>
      </header>
      <main>
        <Guard place={`${place}/${arg ?? ''}`}>
          <Suspense fallback={<div className="screen-wait"><Icon name="spinner" size={30} className="spin" /></div>}>{screen}</Suspense>
        </Guard>
      </main>
      {find && <Finder onClose={() => setFind(false)} />}
      <SourceDialogs />
      <Updating />
      <Tips />
      <Toasts />
    </div>
  );
}

function Finder({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useMemo(() => findEntries(q).slice(0, 40), [q]);
  const box = useRef<HTMLDivElement>(null);
  const open = (href: string) => {
    onClose();
    location.hash = href;
  };
  useEffect(() => void box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }), [at]);
  return (
    <Modal title={t('Что нужно сделать?')} onClose={onClose}>
      <label className="find">
        <Icon name="magnifier" size={20} />
        <input
          autoFocus data-focus value={q} placeholder={t('Склеить, сжать, поставить печать')} aria-label={t('Поиск инструмента')}
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(list.length - 1, n + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, n - 1)); }
            if (e.key === 'Enter' && list[at]) open(list[at].href);
          }}
        />
      </label>
      <div ref={box} className="finder" role="listbox" aria-label={t('Инструменты')}>
        {list.map((e, i) => (
          <button key={e.id} type="button" role="option" aria-selected={i === at} className="row lead" onClick={() => open(e.href)} onPointerMove={() => setAt(i)}>
            <Tile id={e.id} />
            <span>{e.title}<small>{e.lead}</small></span>
          </button>
        ))}
        {!list.length && <p className="note">{t('Ничего не нашлось. Попробуйте одно слово: «повернуть», «таблица», «пароль».')}</p>}
      </div>
    </Modal>
  );
}

/** Тема и язык: одна кнопка на оба вопроса о том, как программа выглядит */
function Look() {
  const theme = useSettings((s) => s.theme);
  const menu = useMenu();
  const look = (v: typeof theme, label: string) => ({ label, on: theme === v, run: () => setSettings({ theme: v }) });
  return (
    <>
      <IconButton
        icon={theme === 'light' ? 'sun' : theme === 'dark' ? 'moon' : 'contrast'} label={t('Вид и язык')}
        onClick={menu.open([look('system', t('Как в системе')), look('light', t('Светлая тема')), look('dark', t('Тёмная тема')), null, ...LANGS.map(([v, label]) => ({ label, on: lang() === v, run: () => setSettings({ lang: v }) }))])}
      />
      {menu.node}
    </>
  );
}

const STATE = texts({ run: '', done: 'Готово', fail: 'Не получилось', stop: 'Остановлено' });

function Jobs() {
  const list = useJobs((s) => s.list);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const active = list.filter((j) => j.state === 'run').length;
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('pointerdown', out, true);
    addEventListener('keydown', key);
    return () => {
      removeEventListener('pointerdown', out, true);
      removeEventListener('keydown', key);
    };
  }, [open]);
  // Пока ничего не запускали, показывать нечего
  if (!list.length && !open) return null;
  return (
    <div ref={ref}>
      <span className="jobs-btn">
        <IconButton icon={active ? 'spinner' : 'list'} className={active ? 'busy-job' : undefined} label={t('Задания')} pressed={open || undefined} onClick={() => setOpen(!open)} />
        {active > 0 && <b>{active}</b>}
      </span>
      {open && (
        <div className="jobs" role="dialog" aria-label={t('Задания')}>
          <header><h2>{t('Задания')}</h2>{list.some((j) => j.state !== 'run') && <Button quiet size="small" onClick={clearJobs}>{t('Очистить')}</Button>}</header>
          {!list.length && <p className="jobs-none">{t('Здесь появится всё, что вы запустите. Можно запускать несколько дел сразу.')}</p>}
          {list.map((j) => (
            <div key={j.id} className="job">
              <div>
                <p>{j.title}</p>
                <small>{j.error ?? j.label ?? STATE[j.state]}</small>
              </div>
              {j.state === 'run' ? <IconButton small icon="stop" label={t('Остановить')} onClick={() => stopJob(j.id)} /> : j.state === 'done' && j.href ? <Button size="small" onClick={() => { setOpen(false); go(j.href!); }}>{t('Открыть')}</Button> : <span />}
              {j.state === 'run' && <Progress value={j.done} label={j.title} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
