import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { OutFile } from '@/core/env';
import type { DateStyle } from '@/core/lexicon';
import { hasRequest } from '@/core/marks';
import { drawn, moment, nextUp, partyColor, SPOT_TITLES, waiting, type SignRequest, type SignSpot } from '@/core/signing';
import { t } from '@/i18n';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { Button, Check, IconButton, Input, TextArea } from '@/ui/kit';
import { useView } from '@/ui/PageCanvas';
import { stacked } from '@/ui/system';
import { AssetField, AssetImage } from '../AssetField';
import type { Asset } from '../db';
import { addOutputs, dropView, pickOnly, toPdfFile, useDesk, type DeskFile } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { askLetter, backLetter, dayOf } from '../letter';
import { useLibrary } from '../library';
import { ResultSheet } from '../ResultSheet';
import { go } from '../router';
import { saveFile } from '../save';
import { explain, toastError } from '../toast';
import { ToolHead } from '../ToolPage';
import { Addressee, SPOT_ICONS, SpotLayer, SpotText } from './Spots';
import { MarkedPage, PageBar, Strip, usePdfs } from './Stage';

interface Value {
  text?: string;
  on?: boolean;
  asset?: Asset;
}

const two = (n: number) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** ГГГГ-ММ-ДД из поля даты в ту запись, что принята в документе */
const written = (iso: string, style: DateStyle) => { const [y, m, d] = iso.split('-'); return y && m && d ? style.replace('yyyy', y).replace('mm', m).replace('dd', d) : ''; };
const full = (v?: Value) => !!(v?.asset || v?.on || v?.text?.trim());
const TYPES: Partial<Record<SignSpot['kind'], Asset['type'][]>> = { sign: ['signature'], initials: ['signature'], stamp: ['stamp'] };

export default function SignRequestScreen({ tool }: { tool: Tool }) {
  const { files, open, first } = usePdfs();
  const [id, setId] = useState('');
  // Что выбрано на столе, то и открываем, иначе берём присланное последним
  const picked = useDesk((s) => s.picked);
  const asked = useMemo(() => [...open.filter((f) => picked.includes(f.id)), ...open.toReversed()].find((f) => hasRequest(f.bytes)), [open, picked]);
  const file = open.find((f) => f.id === id) ?? asked ?? first;
  const [req, setReq] = useState<SignRequest | null | undefined>();
  const [error, setError] = useState('');
  const [who, setWho] = useState('');
  const [values, setValues] = useState<Record<string, Value>>({});
  const [days, setDays] = useState<Record<string, string>>({});
  const [at, setAt] = useState(0);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ file: OutFile; req: SignRequest } | null>(null);
  const [nag, setNag] = useState('');
  const form = useRef<HTMLElement>(null);
  /** Какой документ на экране: пока ставится подпись, человек может взять другой */
  const here = useRef<string>(undefined);
  // Подписали — на листе сразу то, что лежит в готовом файле
  const signed = useMemo((): DeskFile | null => done && { id: 'signed', name: done.file.name, bytes: done.file.bytes, kind: 'pdf', added: 0 }, [done]);
  const { view } = useView(signed ?? file);
  useEffect(() => () => dropView('signed'), [signed]);
  const library = useLibrary((s) => s.list);

  useEffect(() => {
    here.current = file?.id;
    setReq(undefined);
    setError('');
    setWho('');
    setDone(null);
    setPage(0);
    if (!file) return;
    let live = true;
    call('readRequest', [toPdfFile(file)]).then((r) => live && setReq(r), (e) => live && setError(explain(e)));
    return () => { live = false; };
  }, [file?.id, file?.bytes]); // eslint-disable-line

  const fields = useMemo(() => (done ? undefined : req?.spots.map((s) => s.field)), [req, done]);
  const turn = req ? nextUp(req) : [];
  const me = turn.find((p) => p.id === who) ?? (turn.length === 1 ? turn[0] : undefined);
  const mine = useMemo(() => (req && me ? req.spots.filter((s) => s.who === me.id) : []), [req, me]);

  // Имя и сегодняшнюю дату вписываем сразу: остаётся проверить
  useEffect(() => {
    if (!req || !me) return;
    const day = today();
    setValues(Object.fromEntries(mine.map((s): [string, Value] => [s.id, s.kind === 'name' ? { text: me.name } : s.kind === 'date' ? { text: written(day, req.dates) } : {}])));
    setDays(Object.fromEntries(mine.filter((s) => s.kind === 'date').map((s) => [s.id, day])));
    setAt(0);
    setPage(mine[0]?.page ?? 0);
  }, [mine]); // eslint-disable-line

  const spot = mine[at];
  const need = mine.filter((s) => s.must && !full(values[s.id]));
  const ready = mine.filter((s) => full(values[s.id])).length;
  const spare = mine.length - ready - need.length;
  const show = (i: number) => {
    if (!mine[i]) return;
    setAt(i);
    setPage(mine[i].page);
    // На телефоне лист стоит над полями: подвигаем их под палец
    if (stacked()) setTimeout(() => form.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };
  const put = (s: SignSpot, v: Value) => setValues((all) => {
    const next = { ...all, [s.id]: v };
    // Подпись выбирают один раз: в остальные пустые места того же вида она ложится сама
    if (v.asset) for (const x of mine) if (x.kind === s.kind && !full(all[x.id])) next[x.id] = v;
    return next;
  });
  const step = () => {
    const i = mine.findIndex((s, k) => k > at && s.must && !full(values[s.id]));
    const next = i >= 0 ? i : mine.indexOf(need[0]);
    // Идти некуда: объясняем, чего не хватает здесь
    setNag(next === at ? spot.id : '');
    show(next);
  };
  const sign = async () => {
    if (!file || !me) return;
    setBusy(true);
    try {
      const now = new Date();
      const [out] = await call('answerRequest', [toPdfFile(file), {
        who: me.id, at: now.toISOString(), zone: -now.getTimezoneOffset(),
        values: Object.fromEntries(mine.map((s) => { const v = values[s.id] ?? {}; return [s.id, v.asset ? { picture: v.asset.bytes } : { text: v.text, on: v.on }]; })),
      }]);
      const next = await call('readRequest', [{ name: out.name, bytes: out.bytes }]);
      if (next && here.current === file.id) setDone({ file: out, req: next });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  const size = view?.pages[page];
  const shown = (done ? [] : (req?.spots ?? [])).filter((s) => s.page === page && !req!.answers.some((a) => a.who === s.who)).map((s) => {
    const v = me?.id === s.who ? values[s.id] : undefined;
    const person = req!.people.findIndex((p) => p.id === s.who);
    const name = s.label || SPOT_TITLES[s.kind];
    return {
      ...s, color: partyColor(person), off: me?.id !== s.who, mid: s.kind === 'stamp', title: me?.id === s.who ? name : `${name}, ${req!.people[person].name}`,
      node: v?.asset ? <AssetImage asset={v.asset} /> : v?.on ? <Icon name="check" size={16} className="spot-tick" /> : v?.text?.trim() && size ? <SpotText text={v.text.trim()} box={s} page={size.width} /> : undefined,
    };
  });
  const left = done ? waiting(done.req) : [];
  const late = !!req?.due && req.due < today();
  const already = (r: SignRequest) => r.answers.length > 0 && (
    <section className="addressees">
      <h2 className="lab">{t('Уже подписали')}</h2>
      {r.answers.map((a) => { const i = r.people.findIndex((p) => p.id === a.who); return <Addressee key={a.who} name={r.people[i].name} color={partyColor(i)} hint={moment(a.at, a.zone)} />; })}
    </section>
  );

  return (
    <div className="bench">
      <DropZone className="bench-mat mat">
        {!files.length ? <Invite title={t('Положите файл, который прислали на подпись')} hint={t('Покажу, где подписать, и проведу по всем местам.')} accept=".pdf" /> : (
          <>
            {files.length > 1 && <Strip files={files} active={file?.id} onPick={setId} />}
            {view && size && (
              <div className="pv">
                <PageBar page={page} total={view.pages.length} onPage={setPage} />
                <div className="pv-page">
                  <MarkedPage view={view} page={page} hide={fields}>
                    <SpotLayer size={size} spots={shown} active={spot?.id} onPick={(x) => show(mine.findIndex((s) => s.id === x))} />
                  </MarkedPage>
                </div>
              </div>
            )}
          </>
        )}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        {error && <div className="bench-fields"><p className="note bad">{error}</p></div>}
        {file && req === null && (
          <div className="bench-fields">
            <p className="note">{t`В «${file.name}» нет запроса на подпись. Обычный документ можно подписать в редакторе: подпись, печать и дата лежат на его панели.`}</p>
            <Button icon="signature" onClick={() => go(`/editor/${file.id}`)}>{t('Открыть в редакторе')}</Button>
          </div>
        )}
        {req && !done && !turn.length && <div className="bench-fields"><p className="note good">{t`«${req.title}»: подписали все. На последнем листе файла записано, кто и когда подписал.`}</p>{already(req)}</div>}
        {req && !done && turn.length > 0 && (
          <>
            <div className="bench-fields">
              <div className="asked">
                <p>{req.from.name ? t`${req.from.name} просит подписать «${req.title}».` : t`Вас просят подписать «${req.title}».`} {req.due && !late && t`Срок до ${dayOf(req.due)}.`}</p>
                {late && <p className="note warn">{t`Срок подписи прошёл ${dayOf(req.due!)}. Подписать всё равно можно, но сначала уточните у отправителя.`}</p>}
                {req.note && <blockquote>{req.note}</blockquote>}
              </div>
              {turn.length > 1 && (
                <section className="whoami" role="radiogroup" aria-label={t('Кто вы?')}>
                  <h2 className="lab">{t('Кто вы?')}</h2>
                  {turn.map((p) => <button key={p.id} type="button" role="radio" aria-checked={p.id === me?.id} className="addressee" style={{ '--who': partyColor(req.people.indexOf(p)) } as CSSProperties} onClick={() => setWho(p.id)}><i /><span><b>{p.name}</b>{p.email && <small>{p.email}</small>}</span>{p.id === me?.id && <Icon name="checkBold" size={16} />}</button>)}
                </section>
              )}
              {spot && me && (
                <section className="spot-set" key={spot.id} ref={form}>
                  <div className="step">
                    <h2><Icon name={SPOT_ICONS[spot.kind]} size={20} />{spot.label || SPOT_TITLES[spot.kind]}</h2>
                    <IconButton small icon="caretLeft" label={t('Предыдущее место')} disabled={at < 1} onClick={() => show(at - 1)} />
                    <span className="num">{t`${at + 1} из ${mine.length}`}</span>
                    <IconButton small icon="caretRight" label={t('Следующее место')} disabled={at >= mine.length - 1} onClick={() => show(at + 1)} />
                  </div>
                  {drawn(spot.kind) ? <AssetField value={values[spot.id]?.asset} onValue={(v) => put(spot, v ? { asset: library.find((a) => a.id === v.id) ?? useLibrary.getState().list.find((a) => a.id === v.id) } : {})} types={TYPES[spot.kind]!} />
                    : spot.kind === 'check' ? <Check value={!!values[spot.id]?.on} onValue={(on) => put(spot, { on })}>{spot.label || t('Поставить галочку')}</Check>
                    : spot.kind === 'date' ? <Input type="date" aria-label={t('Дата')} value={days[spot.id] ?? ''} onValue={(v) => { setDays((d) => ({ ...d, [spot.id]: v })); put(spot, { text: written(v, req.dates) }); }} />
                    : spot.h > 34 ? <TextArea rows={3} aria-label={spot.label || t('Текст')} value={values[spot.id]?.text ?? ''} onValue={(text) => put(spot, { text })} />
                    : <Input aria-label={spot.label || SPOT_TITLES[spot.kind]} value={values[spot.id]?.text ?? ''} onValue={(text) => put(spot, { text })} />}
                  {!spot.must && <p className="hint">{t('Это место можно оставить пустым.')}</p>}
                  {nag === spot.id && !full(values[spot.id]) && <p className="hint bad" role="alert">{drawn(spot.kind) ? t('Выберите картинку или создайте её здесь же.') : t('Заполните это место, без него подписать нельзя.')}</p>}
                </section>
              )}
              {already(req)}
            </div>
            <div className="bench-do">
              {!me ? <p className="hint">{t('Выберите себя в списке, чтобы увидеть свои места.')}</p> : (
                <>
                  {need.length ? <Button main onClick={step}>{t('Дальше')}</Button> : <Button main icon="signature" busy={busy} onClick={() => void sign()}>{t('Подписать')}</Button>}
                  <p className="hint">{need.length ? t`Заполнено ${ready} из ${mine.length}.` : [spare > 0 && t`Необязательных мест останется пустыми: ${spare}.`, t('После подписи всё это станет частью страниц, поправить будет нельзя.')].filter(Boolean).join(' ')}</p>
                </>
              )}
            </div>
          </>
        )}
        {done && (
          <>
            <div className="bench-fields">
              <p className="note good">{left.length ? t('Подписано. Теперь передайте файл дальше.') : t('Подписали все. В конец файла добавлен лист подписания.')}</p>
              <div className="one-result"><ResultSheet file={done.file} /></div>
              <section className="addressees">
                <h2 className="lab">{done.req.queue && left.length ? t('Следующий подписант') : t('Верните файл отправителю')}</h2>
                {done.req.queue && left.length
                  ? <Addressee name={left[0].name} email={left[0].email} color={partyColor(done.req.people.indexOf(left[0]))} letter={() => askLetter(done.req, left[0], done.file)} />
                  : <Addressee name={done.req.from.name || t('Отправитель')} email={done.req.from.email} letter={() => backLetter(done.req, done.file)} />}
                {left.length > 0 && <Button size="small" icon="signature" onClick={() => { setId(addOutputs([done.file])[0].id); }}>{t('Следующий подпишет на этом устройстве')}</Button>}
                {!left.length && <Button size="small" icon="lock" onClick={() => { pickOnly([addOutputs([done.file])[0].id]); go('/t/sign'); }}>{t('Закрепить сертификатом')}</Button>}
                {!left.length && <p className="hint">{t('После подписи сертификатом любая правка файла будет заметна.')}</p>}
              </section>
            </div>
            <div className="bench-do"><Button main icon="download" onClick={() => void saveFile(done.file).catch(toastError)}>{t('Сохранить файл')}</Button></div>
          </>
        )}
      </aside>
    </div>
  );
}
