import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { extOf } from '@/core/kinds';
import { t, texts } from '@/i18n';
import { fromLink } from '@/services/links';
import { Icon } from '@/ui/icons';
import { Button, Field, IconButton, Input, Modal, Progress, Select, useMenu, type MenuItem } from '@/ui/kit';
import { system, touch } from '@/ui/system';
import { call } from '@/worker/client';
import { addBytes, sortFiles, type DeskFile } from './desk';
import { desktop } from './desktop';
import { appLink } from './letter';
import { addSample } from './sample';
import { explain, isAbort, toastError } from './toast';

/** Откуда ещё берутся файлы, кроме этого компьютера: со сканера, с телефона и по ссылке. */

type Given = { name: string; bytes: Uint8Array };
interface Ask {
  way: 'scanner' | 'phone' | 'link';
  /** Что делать с полученным. По умолчанию кладём на стол. */
  take?: (list: Given[]) => void;
  /** Эти файлы телефон сможет забрать */
  files?: Given[];
  url?: string;
  /** Со сканера нужны сами листы, а не готовый PDF */
  raw?: boolean;
  Scanner?: typeof import('./Scanner').default;
}
const useAsk = create<{ ask: Ask | null }>()(() => ({ ask: null }));
const open = (ask: Ask) => useAsk.setState({ ask });
/** Сканер бывает только у программы, поэтому его окно лежит отдельно: сайту оно ни к чему */
export const openScanner = (o: Pick<Ask, 'take' | 'raw'> = {}) => void import('./Scanner').then((m) => open({ way: 'scanner', Scanner: m.default, ...o })).catch(toastError);
export const openPhone = (o: Omit<Ask, 'way'> = {}) => open({ way: 'phone', ...o });
export const openLink = (url = '', take?: Ask['take']) => open({ way: 'link', url, take });

/** Сам телефон в телефоне не нуждается. На сайте код ведёт к сканеру, а если адреса у программы нет, показывать нечего. */
export const phoneScans = () => !touch && (!!desktop || !!appLink());

/** Что на этом компьютере могло не пустить к себе телефон */
const WALL = texts({
  windows: 'Если Windows спрашивала про доступ к сети, разрешите Listo частные сети.',
  mac: 'Если macOS спрашивала про входящие подключения, разрешите их программе Listo.',
  linux: 'Если на компьютере включён брандмауэр, он мог не пустить телефон.',
  other: '',
});

export function SourceDialogs() {
  const ask = useAsk((s) => s.ask);
  const close = () => useAsk.setState({ ask: null });
  if (!ask) return null;
  if (ask.Scanner) return <ask.Scanner raw={ask.raw} onDone={ask.take ?? addBytes} onClose={close} />;
  return ask.way === 'link' ? <LinkDialog ask={ask} onClose={close} /> : <PhoneDialog ask={ask} onClose={close} />;
}

export const otherWays = (onFiles?: (f: DeskFile[]) => void): MenuItem[] => {
  const take = onFiles && ((l: Given[]) => onFiles(addBytes(l)));
  return [
    ...(desktop ? [{ label: t('Со сканера'), icon: 'scan' as const, run: () => openScanner({ take }) }, { label: t('С телефона'), icon: 'phone' as const, run: () => openPhone({ take }) }] : []),
    { label: t('По ссылке'), icon: 'link', run: () => openLink('', take) },
  ];
};

/** Тихие кнопки под приглашением положить файл */
export function Sources({ onFiles }: { onFiles?: (f: DeskFile[]) => void }) {
  return <div className="sources">{otherWays(onFiles).map((x) => <button key={x.label} type="button" onClick={x.run}><Icon name={x.icon!} size={18} />{x.label}</button>)}</div>;
}

/** Кнопка «Добавить» и рядом с ней стрелка с остальными способами */
export function MoreSources({ sample, main, children }: { sample?: boolean; main?: boolean; children: ReactNode }) {
  const menu = useMenu();
  return (
    <span className="split">
      {children}
      <Button size="small" main={main} icon="caretDown" aria-label={t('Добавить другим способом')} data-tip={desktop ? t('Со сканера, с телефона, по ссылке') : t('По ссылке')} onClick={menu.open([...otherWays(), ...(sample ? [null, { label: t('Взять образец'), icon: 'file' as const, run: () => void addSample() }] : [])])} />
      {menu.node}
    </span>
  );
}

/** Порядок листов: сотню сканов мышью не разложить */
export function SortFiles() {
  const menu = useMenu();
  return (
    <>
      <IconButton icon="arrowsDownUp" label={t('Порядок файлов')} onClick={menu.open([
        { label: t('По имени'), run: () => sortFiles('name') },
        { label: t('По имени, с конца'), run: () => sortFiles('back') },
        { label: t('Как добавлены'), run: () => sortFiles('added') },
      ])} />
      {menu.node}
    </>
  );
}

/* ---------- По ссылке ---------- */

function LinkDialog({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const [url, setUrl] = useState(ask.url ?? '');
  const [error, setError] = useState<{ text: string; open?: boolean } | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);
  const get = async () => {
    if (!url.trim() || share !== null) return;
    setError(null);
    setShare(0);
    const own = (work.current = new AbortController());
    try {
      const f = await fromLink(url, setShare, own.signal);
      (ask.take ?? addBytes)([f]);
      onClose();
    } catch (e) {
      if (isAbort(e)) return;
      setError({ text: explain(e), open: ['closed', 'page'].includes((e as { code?: string }).code ?? '') });
      setShare(null);
    }
  };
  return (
    <Modal title={t('Открыть по ссылке')} onClose={onClose} foot={<><Button onClick={onClose}>{t('Отмена')}</Button><Button main disabled={!url.trim()} busy={share !== null} onClick={() => void get()}>{t('Открыть')}</Button></>}>
      <form noValidate onSubmit={(e) => { e.preventDefault(); void get(); }}>
        <Field label={t('Адрес файла')} error={error?.text} hint={t('Подойдут прямые ссылки и файлы, открытые всем по ссылке: Google Диск и Документы, Dropbox, Яндекс Диск, SharePoint, GitHub.')}>
          <Input type="url" autoFocus value={url} onValue={(v) => { setUrl(v); setError(null); }} placeholder="https://" spellCheck={false} />
        </Field>
      </form>
      {error?.open && /^https?:/i.test(url.trim()) && <a className="btn" href={url.trim()} target="_blank" rel="noreferrer">{t('Открыть ссылку в браузере')}</a>}
      {share !== null && <Progress value={share || undefined} label={t('Скачиваю файл')} />}
    </Modal>
  );
}

/* ---------- Телефон ---------- */

function Code({ text }: { text: string }) {
  const [qr, setQr] = useState<{ size: number; path: string } | null>(null);
  useEffect(() => {
    let live = true;
    void call('barcodeRects', ['qrcode', text]).then((r) => live && setQr({ size: r.width, path: r.rects.map((b) => `M${b.x} ${b.y}h${b.w}v${b.h}h-${b.w}z`).join('') }));
    return () => { live = false; };
  }, [text]);
  // Белое поле вокруг кода нужно камере, поэтому подложка белая и в тёмной теме
  return <div className="qr" role="img" aria-label={t('QR-код для телефона')} data-url={text}>{qr ? <svg viewBox={`-3 -3 ${qr.size + 6} ${qr.size + 6}`} shapeRendering="crispEdges"><path d={qr.path} /></svg> : <Icon name="spinner" size={28} className="spin" />}</div>;
}

function PhoneDialog({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  if (desktop) return <Exchange ask={ask} onClose={onClose} />;
  return (
    <Modal title={t('Снять телефоном')} onClose={onClose} foot={<Button main onClick={onClose}>{t('Готово')}</Button>}>
      <div className="phone-box">
        <Code text={appLink('t/scan')} />
        <div>
          <p>{t('Наведите камеру телефона на код: на нём откроется этот же сканер.')}</p>
          <p className="hint">{t('Снимите листы, соберите PDF и отправьте его себе кнопкой «Поделиться». Сайт сам файлы между устройствами не передаёт, это умеет программа для компьютера.')}</p>
        </div>
      </div>
    </Modal>
  );
}

/** Прямой обмен по домашней сети. Сервер в desktop/phone.mjs живёт, пока открыто это окно. */
function Exchange({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const [link, setLink] = useState<Awaited<ReturnType<NonNullable<typeof desktop>['phoneOpen']>> | null>(null);
  const [address, setAddress] = useState<string>();
  const [error, setError] = useState('');
  const [seen, setSeen] = useState(false);
  const [slow, setSlow] = useState(false);
  const [share, setShare] = useState(1);
  const [got, setGot] = useState<{ name: string; url: string }[]>([]);
  const [sent, setSent] = useState<string[]>([]);
  const take = useRef(ask.take ?? addBytes);
  useEffect(() => {
    let live = true;
    setLink(null);
    setError('');
    setSeen(false);
    setSlow(false);
    const off = desktop!.onPhone((e) => {
      if (e.kind === 'seen') setSeen(true);
      if (e.kind === 'load') setShare(e.share);
      if (e.kind === 'sent') setSent((l) => [...new Set([...l, e.name])]);
      if (e.kind === 'file') {
        const bytes = new Uint8Array(e.bytes);
        setShare(1);
        setGot((l) => [...l, { name: e.name, url: /^(jpe?g|png|webp|gif)$/.test(extOf(e.name)) ? URL.createObjectURL(new Blob([bytes])) : '' }]);
        take.current([{ name: e.name, bytes }]);
      }
    });
    desktop!.phoneOpen({ address, files: ask.files }).then((x) => live && setLink(x), (e) => live && setError(explain(e)));
    const late = setTimeout(() => setSlow(true), 20_000);
    return () => {
      live = false;
      off();
      clearTimeout(late);
      void desktop!.phoneClose();
    };
  }, [address]); // eslint-disable-line
  const urls = useRef<string[]>([]);
  urls.current = got.map((g) => g.url);
  useEffect(() => () => urls.current.forEach((u) => u && URL.revokeObjectURL(u)), []);
  const many = useMemo(() => link?.networks ?? [], [link]);
  const sending = !!ask.files?.length;

  return (
    <Modal title={sending ? t('Отправить на телефон') : t('С телефона')} onClose={onClose} foot={<Button main onClick={onClose}>{t('Готово')}</Button>}>
      {error ? <p className="note bad">{error}</p> : (
        <div className="phone-box">
          {link ? <Code text={link.url} /> : <div className="qr"><Icon name="spinner" size={28} className="spin" /></div>}
          <div>
            <p>{t('Подключите телефон к той же сети Wi-Fi и наведите камеру на код.')}</p>
            <p className={seen ? 'phone-state on' : 'phone-state'} role="status">
              <Icon name={seen ? 'checkCircle' : 'spinner'} size={19} className={seen ? undefined : 'spin'} />
              {seen ? (sending ? (sent.length ? t`Забрали файлов: ${sent.length} из ${ask.files!.length}` : t('Телефон на связи. Файлы скачивают на его экране.')) : got.length ? t`Получено файлов: ${got.length}` : t('Телефон на связи. Снимайте, файлы придут сюда.')) : t('Жду телефон')}
            </p>
            {share < 1 && <Progress value={share} label={t('Файл идёт с телефона')} />}
            {many.length > 1 && !seen && <Field label={t('Сеть')}><Select value={link!.address} onValue={setAddress} options={many.map((n) => [n.address, `${n.name}, ${n.address}`] as const)} /></Field>}
          </div>
        </div>
      )}
      {got.length > 0 && <ul className="phone-got">{got.map((g, i) => <li key={i} data-tip={g.name}>{g.url ? <img src={g.url} alt={g.name} /> : <b>{extOf(g.name).toUpperCase().slice(0, 4)}</b>}</li>)}</ul>}
      {!seen && slow && !error && <p className="note">{t('Страница на телефоне не открывается?')} {WALL[system]} {t('Гостевой Wi-Fi часто не пускает устройства друг к другу.')}</p>}
      {!error && <p className="hint">{t('Файлы идут напрямую по вашей сети, без интернета, и шифруются ключом из кода. Когда окно закроется, связь прервётся.')}</p>}
    </Modal>
  );
}
