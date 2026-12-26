import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { OutFile } from '@/core/env';
import { dateStyle } from '@/core/lexicon';
import { hasRequest } from '@/core/marks';
import { drawn, partyColor, SPOT_TITLES, type Party, type SignRequest, type SignSpot, type SpotKind } from '@/core/signing';
import type { Box } from '@/core/pdfium';
import { lang, t } from '@/i18n';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { Button, Check, Field, IconButton, Input, Select, TextArea } from '@/ui/kit';
import { useView } from '@/ui/PageCanvas';
import { stacked } from '@/ui/system';
import { uid } from '../db';
import { addOutputs, pickOnly, toPdfFile, viewOf } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { appLink, askLetter } from '../letter';
import { ResultSheet } from '../ResultSheet';
import { go } from '../router';
import { saveFile } from '../save';
import { setSettings, useSettings } from '../settings';
import { toast, toastError } from '../toast';
import { ToolHead } from '../ToolPage';
import { Addressee, SPOT_ICONS, SpotLayer } from './Spots';
import { MarkedPage, PageBar, Strip, usePdfs } from './Stage';

type Spot = Omit<SignSpot, 'field'>;
interface Draft {
  people: Party[];
  spots: Spot[];
  note: string;
  due: string;
  queue: boolean;
}

/** Разметка живёт, пока открыта программа: можно уйти на другой экран и вернуться */
const drafts = new Map<string, Draft>();
const blank = (): Draft => ({ people: [{ id: uid(), name: '', email: '' }], spots: [], note: '', due: '', queue: false });

const SIZES: Record<SpotKind, [number, number]> = { sign: [150, 44], initials: [64, 34], stamp: [110, 110], name: [170, 20], date: [90, 20], text: [170, 20], check: [14, 14] };
const KINDS = Object.keys(SIZES) as SpotKind[];
const cross = (a: Box & { page: number }, b: Box & { page: number }) => a.page === b.page && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export default function Request({ tool }: { tool: Tool }) {
  const { files, open, first } = usePdfs();
  const [id, setId] = useState('');
  const file = open.find((f) => f.id === id) ?? first;
  const { view } = useView(file);
  /** Какой документ на экране: пока идёт работа, человек может взять другой или уйти */
  const here = useRef<string>(undefined);
  const [draft, setDraft] = useState(blank);
  const [who, setWho] = useState('');
  const [kind, setKind] = useState<SpotKind | null>(null);
  const [active, setActive] = useState('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<'find' | 'make' | null>(null);
  const [bare, setBare] = useState(false);
  const [done, setDone] = useState<{ file: OutFile; req: SignRequest } | null>(null);
  const names = useRef(new Map<string, HTMLInputElement>());
  const sheet = useRef<HTMLDivElement>(null);
  const old = !!file && hasRequest(file.bytes);
  const author = useSettings((s) => s.author);
  const email = useSettings((s) => s.email ?? '');

  useEffect(() => {
    here.current = file?.id;
    const kept = file && drafts.get(file.id);
    setDraft(kept ?? blank());
    setDone(null);
    setActive('');
    setKind(null);
    // Вернулись к размеченному документу: открываем его там, где отмечено
    setPage(Math.min(kept?.spots[0]?.page ?? 0, (file?.pages ?? 1) - 1));
    setBare(false);
    return () => { here.current = undefined; };
  }, [file?.id]); // eslint-disable-line

  const save = (fn: (d: Draft) => Partial<Draft>) => setDraft((d) => {
    const next = { ...d, ...fn(d) };
    if (file) drafts.set(file.id, next);
    return next;
  });
  const { people, spots } = draft;
  const now = people.find((p) => p.id === who) ?? people[0];
  const colorOf = (pid: string) => partyColor(people.findIndex((p) => p.id === pid));
  const called = (p: Party) => p.name.trim() || t`Подписант ${people.indexOf(p) + 1}`;
  const titleOf = (s: Spot) => `${s.label || SPOT_TITLES[s.kind]}, ${called(people.find((p) => p.id === s.who) ?? people[0])}`;
  const chosen = spots.find((s) => s.id === active);
  const size = view?.pages[page];

  const setPerson = (pid: string, p: Partial<Party>) => save((d) => ({ people: d.people.map((x) => (x.id === pid ? { ...x, ...p } : x)) }));
  const setSpot = (sid: string, p: Partial<Spot>) => save((d) => ({ spots: d.spots.map((x) => (x.id === sid ? { ...x, ...p } : x)) }));
  const removeSpot = (sid: string) => { save((d) => ({ spots: d.spots.filter((x) => x.id !== sid) })); setActive(''); };
  const addPerson = () => {
    const p = { id: uid(), name: '', email: '' };
    save((d) => ({ people: [...d.people, p] }));
    setWho(p.id);
    setTimeout(() => names.current.get(p.id)?.focus());
  };
  const removePerson = (pid: string) => save((d) => ({ people: d.people.filter((x) => x.id !== pid), spots: d.spots.filter((x) => x.who !== pid) }));

  const add = (at: [number, number], more: boolean) => {
    if (!kind || !size) return;
    const [w, h] = [Math.min(SIZES[kind][0], size.width), Math.min(SIZES[kind][1], size.height)];
    const s: Spot = { id: uid(), who: now.id, kind, page, w, h, x: Math.min(Math.max(0, at[0] - w / 2), size.width - w), y: Math.min(Math.max(0, at[1] - h / 2), size.height - h), must: kind !== 'check' };
    save((d) => ({ spots: [...d.spots, s] }));
    setActive(s.id);
    if (!more) setKind(null);
  };
  /** На телефоне лист стоит над полями и уезжает за край */
  const lookUp = () => { if (stacked()) sheet.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const take = (k: SpotKind) => {
    setKind(kind === k ? null : k);
    setActive('');
    if (kind !== k) lookUp();
  };
  const everywhere = (s: Spot) => {
    if (!view) return;
    const more = view.pages.flatMap((p, i): Spot[] => (i === s.page || s.x + s.w > p.width || s.y + s.h > p.height || spots.some((x) => x.page === i && x.kind === s.kind && x.who === s.who && cross({ ...s, page: i }, x)) ? [] : [{ ...s, id: uid(), page: i }]));
    save((d) => ({ spots: [...d.spots, ...more] }));
    toast(more.length ? t`Добавлено страниц: ${more.length}` : t('На остальных страницах такое место уже есть'), { kind: 'good' });
  };
  const find = async () => {
    if (!file) return;
    setBusy('find');
    try {
      // Документ может ещё открываться: дожидаемся его, чтобы нажатие не пропало
      const [{ pages }, got] = await Promise.all([viewOf(file), call('findSpots', [toPdfFile(file), people])]);
      const inside = (s: Spot) => { const p = pages[s.page]; return { ...s, x: Math.min(Math.max(0, s.x), p.width - s.w), y: Math.min(s.y, p.height - s.h) }; };
      const more = got.spots.filter((s) => !spots.some((x) => cross(x, s))).map((s) => inside({ ...s, id: uid() }));
      const put = (d: Draft) => ({ people: got.people, spots: [...d.spots, ...more] });
      if (here.current !== file.id) {
        // Чужое на листы не ставим: найденное ждёт возвращения к своему документу
        const d = drafts.get(file.id) ?? blank();
        if (more.length) drafts.set(file.id, { ...d, ...put(d) });
        return;
      }
      if (more.length) {
        save(put);
        setPage(more[0].page);
        setActive('');
        lookUp();
        toast(t`Нашлось мест: ${more.length}. Проверьте, кому какое досталось.`, { kind: 'good' });
      } else if (got.spots.length) toast(t('Все найденные места уже отмечены.'));
      else if (got.scans) toast(t('Это скан без текста. Распознайте его или отметьте места сами.'), { action: { label: t('Распознать'), run: () => { pickOnly([file.id]); go('/t/ocr'); } } });
      else toast(t('Строк для подписи не нашлось. Отметьте места сами: выберите, что поставить, и нажмите на лист.'));
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };
  const make = async () => {
    if (!file) return;
    const nameless = people.find((p) => !p.name.trim());
    if (nameless) {
      setBare(true);
      setWho(nameless.id);
      return names.current.get(nameless.id)?.focus();
    }
    setBusy('make');
    try {
      const clean = people.map((p) => ({ id: p.id, name: p.name.trim(), email: p.email?.trim() || undefined }));
      const words = await viewOf(file).then((v) => v.lines(0)).then((l) => l.map((x) => x.text).join(' '), () => '');
      const [out] = await call('makeRequest', [toPdfFile(file), { from: { name: author, email }, note: draft.note, due: draft.due || undefined, queue: draft.queue, dates: dateStyle(words, lang()), people: clean, spots }]);
      const req = await call('readRequest', [{ name: out.name, bytes: out.bytes }]);
      if (here.current !== file.id) return;
      if (req) setDone({ file: out, req });
      setActive('');
      setKind(null);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };

  const shown = spots.filter((s) => s.page === page).map((s) => ({ ...s, color: colorOf(s.who), title: titleOf(s) }));
  return (
    <div className="bench">
      <DropZone className="bench-mat mat">
        {!files.length ? <Invite title={t('Положите документ на стол')} hint={t('Отметьте, где кому подписать, и отправьте файл письмом.')} accept=".pdf" /> : (
          <>
            {files.length > 1 && <Strip files={files} active={file?.id} onPick={setId} />}
            {view && size && (
              <div className="pv" ref={sheet}>
                <PageBar page={page} total={view.pages.length} onPage={setPage} />
                <div className="pv-page">
                  <MarkedPage view={view} page={page}>
                    <SpotLayer
                      size={size} spots={shown} active={active} onPick={(x) => { if (done) return; setActive(x); setKind(null); }}
                      onMove={done ? undefined : (x, b) => setSpot(x, b)} onRemove={removeSpot}
                      ghost={kind && !done ? { w: SIZES[kind][0], h: SIZES[kind][1], color: colorOf(now.id), title: SPOT_TITLES[kind] } : undefined} onAdd={add}
                    />
                  </MarkedPage>
                </div>
              </div>
            )}
          </>
        )}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        {file && old && !done && (
          <div className="bench-fields">
            <p className="note">{t`В «${file.name}» места для подписи уже отмечены. Откройте запрос: там видно, кто подписал, и можно подписать самому.`}</p>
            <Button icon="signature" onClick={() => { pickOnly([file.id]); go('/t/sign-request'); }}>{t('Открыть запрос')}</Button>
          </div>
        )}
        {file && !old && !done && (
          <>
            <div className="bench-fields">
              <section className="parties">
                <h2 className="lab">{t('Кто подписывает')}</h2>
                {people.map((p, i) => (
                  <div key={p.id} className="party" aria-current={p.id === now.id} style={{ '--who': partyColor(i) } as CSSProperties} onFocus={() => setWho(p.id)}>
                    <i />
                    <Input ref={(el) => { if (el) names.current.set(p.id, el); else names.current.delete(p.id); }} value={p.name} onValue={(name) => setPerson(p.id, { name })} placeholder={t('Имя и фамилия')} aria-label={t`Имя, подписант ${i + 1}`} aria-invalid={bare && !p.name.trim()} />
                    <Input type="email" value={p.email ?? ''} onValue={(v) => setPerson(p.id, { email: v })} placeholder={t('Почта, если нужна')} aria-label={t`Почта, подписант ${i + 1}`} />
                    {people.length > 1 && <IconButton small icon="x" label={t`Убрать: ${called(p)}`} onClick={() => removePerson(p.id)} />}
                  </div>
                ))}
                {bare && people.some((p) => !p.name.trim()) && <p className="hint bad">{t('Впишите имя: оно будет в письме и на листе подписания.')}</p>}
                <Button size="small" icon="plus" onClick={addPerson}>{t('Добавить подписанта')}</Button>
              </section>
              <section className="kinds">
                <h2 className="lab">{people.length > 1 ? t`Что поставит ${called(now)}` : t('Что поставить')}</h2>
                <div>
                  {KINDS.map((k) => (
                    <button key={k} type="button" className="kind" aria-pressed={kind === k} style={{ '--who': colorOf(now.id) } as CSSProperties} onClick={() => take(k)}>
                      <Icon name={SPOT_ICONS[k]} size={20} />{SPOT_TITLES[k]}
                    </button>
                  ))}
                  <button type="button" className="kind find" disabled={!!busy} onClick={() => void find()}><Icon name={busy === 'find' ? 'spinner' : 'magnifier'} size={20} className={busy === 'find' ? 'spin' : undefined} />{t('Найти места')}</button>
                </div>
                <p className="hint">{kind ? t('Теперь нажмите на лист.') : t('Выберите и нажмите на лист. «Найти места» отметит строки для подписи сама.')}</p>
              </section>
              {chosen && (
                <section className="spot-set">
                  <h2 className="lab">{t`Выбрано: ${SPOT_TITLES[chosen.kind]}`}</h2>
                  {people.length > 1 && <Field label={t('Кто заполняет')}><Select label={t('Кто заполняет')} value={chosen.who} onValue={(v) => setSpot(chosen.id, { who: v })} options={people.map((p) => [p.id, called(p)] as const)} /></Field>}
                  {!drawn(chosen.kind) && chosen.kind !== 'name' && chosen.kind !== 'date' && <Field label={chosen.kind === 'check' ? t('Рядом с чем галочка') : t('Что вписать')}><Input value={chosen.label ?? ''} onValue={(v) => setSpot(chosen.id, { label: v.slice(0, 60) || undefined })} placeholder={chosen.kind === 'check' ? t('Согласен с условиями') : t('Должность')} /></Field>}
                  <Check value={chosen.must} onValue={(v) => setSpot(chosen.id, { must: v })}>{t('Обязательно заполнить')}</Check>
                  <div className="screen-do">
                    {view && view.pages.length > 1 && <Button size="small" icon="files" onClick={() => everywhere(chosen)}>{t('На каждую страницу')}</Button>}
                    <Button size="small" icon="trash" onClick={() => removeSpot(chosen.id)}>{t('Удалить')}</Button>
                  </div>
                </section>
              )}
              <details className="more">
                <summary>{t('Сообщение, срок и порядок')}</summary>
                <div>
                  <Field label={t('Сообщение')}><TextArea rows={3} value={draft.note} onValue={(note) => save(() => ({ note }))} placeholder={t('Что важно знать перед подписью')} /></Field>
                  <Field label={t('Подписать до')}><Input type="date" value={draft.due} onValue={(due) => save(() => ({ due }))} /></Field>
                  <div className="two">
                    <Field label={t('Ваше имя')}><Input value={author} onValue={(v) => setSettings({ author: v })} autoComplete="name" /></Field>
                    <Field label={t('Ваша почта')}><Input type="email" value={email} onValue={(v) => setSettings({ email: v })} autoComplete="email" /></Field>
                  </div>
                  {people.length > 1 && <Check value={draft.queue} onValue={(queue) => save(() => ({ queue }))} hint={t('Файл переходит от одного к другому в порядке списка. Иначе все подписывают свои копии одновременно, а вы собираете их в один файл.')}>{t('Подписывать по очереди')}</Check>}
                </div>
              </details>
            </div>
            <div className="bench-do">
              <Button main busy={busy === 'make'} disabled={!spots.length || !!busy} onClick={() => void make()}>{t('Подготовить файл')}</Button>
              {!spots.length && <p className="hint">{t('Сначала отметьте места на листах.')}</p>}
            </div>
          </>
        )}
        {done && (
          <>
            <div className="bench-fields">
              <p className="note good">{t('Файл готов. Осталось отправить его тем, кто подписывает.')}</p>
              {done.file.warn && <p className="note warn">{done.file.warn[0].toUpperCase() + done.file.warn.slice(1)}</p>}
              <div className="one-result"><ResultSheet file={done.file} /></div>
              <section className="addressees">
                <h2 className="lab">{t('Кому отправить')}</h2>
                {done.req.people.map((p, i) => {
                  const later = done.req.queue && i > 0;
                  return <Addressee key={p.id} name={p.name} email={p.email} color={partyColor(i)} hint={later ? t`Получит файл после подписи: ${done.req.people[i - 1].name}` : undefined} letter={later ? undefined : () => askLetter(done.req, p, done.file)} />;
                })}
                <p className="hint">{[
                  appLink() ? t('В письме есть файл, ссылка и порядок действий.') : t('В письме есть файл и порядок действий. Чтобы подписать, получателю тоже понадобится Listo.'),
                  !done.req.queue && done.req.people.length > 1 && t('Каждый вернёт свою копию: положите их на стол и соберите в один файл инструментом «Собрать подписи».'),
                ].filter(Boolean).join(' ')}</p>
                <Button size="small" icon="signature" onClick={() => { pickOnly([addOutputs([done.file])[0].id]); go('/t/sign-request'); }}>{t('Подписать на этом устройстве')}</Button>
              </section>
            </div>
            <div className="bench-do">
              <Button main icon="download" onClick={() => void saveFile(done.file).catch(toastError)}>{t('Сохранить файл')}</Button>
              <Button icon="pencil" onClick={() => setDone(null)}>{t('Изменить места')}</Button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
