import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { UserError } from '@/core/env';
import type { Digest } from '@/core/ops/digest';
import { t, texts } from '@/i18n';
import { answer, findModels, MARK, retell, type Model, type RetellSize, type Turn } from '@/services/ollama';
import { Icon } from '@/ui/icons';
import { Button, IconButton, Segmented, Select, TextArea } from '@/ui/kit';
import { system, type System } from '@/ui/system';
import { desktop } from '../desktop';
import { setSettings, useSettings } from '../settings';
import { explain, isAbort, toast, toastError } from '../toast';

interface Said extends Turn {
  id: number;
  step?: string;
  live?: boolean;
  bad?: string;
  note?: string;
}

/** Разговор о документе живёт, пока открыта программа */
const talks = new WeakMap<Digest, Said[]>();
const SIZES: [RetellSize, string][] = texts([['short', 'Абзац'], ['medium', 'Тезисы'], ['long', 'Подробно']]);

/** Как разрешить сайту обращаться к Ollama. В Linux она работает службой, и настройки берёт у systemd. */
const ALLOW: Record<System, (site: string) => string> = {
  windows: (site) => `setx OLLAMA_ORIGINS ${site}`,
  mac: (site) => `launchctl setenv OLLAMA_ORIGINS ${site}`,
  linux: (site) => `sudo mkdir -p /etc/systemd/system/ollama.service.d && printf '[Service]\\nEnvironment=OLLAMA_ORIGINS=${site}\\n' | sudo tee /etc/systemd/system/ollama.service.d/listo.conf && sudo systemctl daemon-reload && sudo systemctl restart ollama`,
  other: (site) => `OLLAMA_ORIGINS=${site} ollama serve`,
};

/** Пересказ и вопросы: отвечает языковая модель, которая стоит на компьютере человека */
export function Ask({ d, onPage }: { d: Digest; onPage: (page: number, said: string) => void }) {
  const saved = useSettings((s) => s.model);
  const [models, setModels] = useState<Model[] | null>(null);
  const [state, setState] = useState<'idle' | 'wait' | 'off'>('idle');
  const [size, setSize] = useState<RetellSize>('medium');
  const [talk, setTalk] = useState<Said[]>(() => talks.get(d) ?? []);
  const [q, setQ] = useState('');
  const stop = useRef<AbortController>(null);
  const end = useRef<HTMLDivElement>(null);
  const model = models?.find((m) => m.name === saved)?.name ?? models?.[0]?.name ?? '';
  const busy = talk.some((x) => x.live);

  const connect = () => {
    setState('wait');
    findModels().then((list) => { setModels(list); setState('idle'); }, () => { setModels(null); setState('off'); });
  };
  // На сайте программа ничего не ищет на компьютере, пока человек сам не попросит: браузер спросит разрешения
  useEffect(() => {
    if (desktop || saved || location.hostname === 'localhost') connect();
    return () => stop.current?.abort();
  }, []); // eslint-disable-line
  useEffect(() => void talks.set(d, talk.filter((x) => !x.live)), [d, talk]);
  useEffect(() => void end.current?.scrollIntoView({ block: 'nearest' }), [talk.length, talk.at(-1)?.a.length]);

  const say = (one: Said, work: (c: { model: string; signal: AbortSignal; onText: (a: string) => void; onStep: (step: string) => void }) => Promise<{ text: string; note?: string }>) => {
    const c = (stop.current = new AbortController());
    const patch = (p: Partial<Said>) => setTalk((all) => all.map((x) => (x.id === one.id ? { ...x, ...p } : x)));
    setTalk((all) => [...all, { ...one, live: true, step: t('Запускаю модель') }]);
    work({ model, signal: c.signal, onText: (a) => patch({ a, step: undefined }), onStep: (step) => patch({ step }) }).then(
      (r) => patch({ a: r.text, note: r.note, live: false, step: undefined }),
      (e) => {
        if (isAbort(e) || c.signal.aborted) return setTalk((all) => all.flatMap((x) => (x.id !== one.id ? [x] : x.a ? [{ ...x, live: false, step: undefined }] : [])));
        patch({ live: false, step: undefined, bad: explain(e) });
        if (e instanceof UserError && e.code === 'no-ollama') connect();
      },
    );
  };
  const tell = () => say({ id: Date.now(), q: t('Перескажи документ'), a: '' }, async (c) => {
    const r = await retell(d, size, c);
    return { text: r.text, note: r.partial ? t('Документ очень большой: модель прочитала его главные места, а не весь текст.') : undefined };
  });
  const send = () => {
    const text = q.trim();
    if (!text || busy || !model) return;
    setQ('');
    say({ id: Date.now(), q: text, a: '' }, async (c) => ({ text: await answer(d, text, talk.filter((x) => x.a && !x.bad), c) }));
  };

  if (!models?.length) return (
    <div className="bench-fields ask-off">
      <p className="note">{t('Пересказ своими словами и ответы на вопросы пишет языковая модель. Она работает на вашем компьютере через бесплатную программу Ollama, документ никуда не отправляется.')}</p>
      {models ? <p className="note warn">{t('Ollama запущена, но моделей в ней нет.')}</p> : state === 'off' && <p className="note warn">{desktop ? t('Ollama не отвечает: она не установлена или не запущена.') : t('Ollama не отвечает. Она не запущена, или ей не разрешено отвечать этому сайту.')}</p>}
      <ol className="steps">
        <li>{t('Установите Ollama с сайта')} <a href="https://ollama.com/download" target="_blank" rel="noreferrer">ollama.com</a>.</li>
        <li>{t('Скачайте модель. Эта занимает 5 ГБ и понимает русский и английский:')} <Command text="ollama pull qwen2.5:7b" /></li>
        {!desktop && location.hostname !== 'localhost' && <li>{t('Разрешите этому сайту обращаться к Ollama и перезапустите её:')} <Command text={ALLOW[system](location.origin)} /> {t('Программе для компьютера разрешение не нужно.')}</li>}
      </ol>
      <Button main busy={state === 'wait'} onClick={connect}>{state === 'off' || models ? t('Проверить ещё раз') : t('Подключить Ollama')}</Button>
    </div>
  );

  return (
    <>
      <div className="ask-top">
        <div className="ask-tell">
          <Select label={t('Модель')} value={model} onValue={(name) => setSettings({ model: name })} options={models.map((m) => [m.name, m.name] as const)} />
          <Button disabled={busy} onClick={tell}>{t('Пересказать')}</Button>
        </div>
        <Segmented label={t('Какой пересказ')} value={size} onValue={setSize} options={SIZES} />
      </div>
      <div className="talk" aria-live="polite">
        {!talk.length && <p className="note">{t('Спросите о чём угодно в документе, например: «Какие здесь сроки оплаты?» Рядом с ответом будет номер страницы, нажмите на него и сверьте.')}</p>}
        {talk.map((x) => (
          <article key={x.id}>
            <p className="talk-q">{x.q}</p>
            {x.a && <div className="talk-a">{rich(x.a, onPage)}{x.live && <i className="caret" />}</div>}
            {x.step && !x.a && <p className="note" role="status"><Icon name="spinner" className="spin" /> {x.step}</p>}
            {x.note && <p className="note">{x.note}</p>}
            {x.bad && <p className="note warn">{x.bad}</p>}
            {x.a && !x.live && <IconButton small icon="copy" label={t('Скопировать')} onClick={() => void navigator.clipboard.writeText(x.a.replace(MARK, (_, n) => t` (стр. ${n})`)).then(() => toast(t('Текст скопирован'), { kind: 'good' }), toastError)} />}
          </article>
        ))}
        <div ref={end} />
      </div>
      <form className="ask-form bench-do" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <TextArea aria-label={t('Вопрос о документе')} placeholder={t('Вопрос о документе')} rows={2} value={q} onValue={setQ} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        {busy ? <Button onClick={() => stop.current?.abort()}>{t('Остановить')}</Button> : <Button main type="submit" disabled={!q.trim()}>{t('Спросить')}</Button>}
        <p className="hint">{t('Модель может ошибиться. Важное проверяйте на странице.')}</p>
      </form>
    </>
  );
}

function Command({ text }: { text: string }) {
  return <button type="button" className="command" data-tip={t('Скопировать')} onClick={() => void navigator.clipboard.writeText(text).then(() => toast(t('Команда скопирована'), { kind: 'good' }), toastError)}><code>{text}</code></button>;
}

/** Ответ модели: абзацы, списки, жирный шрифт и ссылки на страницы. Разметку HTML не разбираем, она останется текстом. */
function rich(text: string, onPage: (page: number, said: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  let items: ReactNode[] = [];
  const flush = () => {
    if (items.length) out.push(<ul key={out.length}>{items}</ul>);
    items = [];
  };
  const line = (s: string) => {
    const parts: ReactNode[] = [];
    let from = 0;
    const plain = (x: string) => x.split(/(\*\*[^*]+\*\*)/).forEach((y) => parts.push(/^\*\*.+\*\*$/.test(y) ? <b key={parts.length}>{y.slice(2, -2)}</b> : <Fragment key={parts.length}>{y}</Fragment>));
    for (const m of s.matchAll(MARK)) {
      const said = s.slice(from, m.index);
      plain(said);
      from = m.index + m[0].length;
      parts.push(<button key={parts.length} type="button" className="pg num" data-tip={t('Показать на странице')} onClick={() => onPage(+m[1] - 1, said)}>{t`стр. ${m[1]}`}</button>);
    }
    plain(s.slice(from));
    return parts;
  };
  for (const raw of text.split('\n')) {
    const s = raw.trim();
    if (!s) continue;
    const bullet = /^(?:[-*•]\s+)+(.*)$/.exec(s);
    if (bullet) items.push(<li key={items.length}>{line(bullet[1])}</li>);
    else {
      flush();
      const head = /^#{1,4}\s+(.*)$/.exec(s);
      out.push(head ? <h4 key={out.length}>{line(head[1].replace(/\*\*/g, ''))}</h4> : <p key={out.length}>{line(s)}</p>);
    }
  }
  flush();
  return out;
}
