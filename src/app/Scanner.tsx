import { useEffect, useRef, useState } from 'react';
import { dayStamp, t, texts } from '@/i18n';
import { Icon } from '@/ui/icons';
import { Button, Field, IconButton, Input, Modal, Segmented, Select } from '@/ui/kit';
import { system } from '@/ui/system';
import { call } from '@/worker/client';
import { uid } from './db';
import { desktop, type Scanner, type ScanSource } from './desktop';
import { setSettings, useSettings } from './settings';
import { explain, toastError } from './toast';

/** Листы прямо со сканера. Есть только в программе: сайту до сканера не дотянуться. */

type Given = { name: string; bytes: Uint8Array };
interface Sheet {
  id: string;
  bytes: Uint8Array;
  url: string;
  bw: boolean;
}
interface Want {
  /** Сканер, которым пользовались в прошлый раз */
  id: string;
  /** Адрес, который назвал человек: такой сканер поиск сам не найдёт */
  address: string;
  source: ScanSource['id'];
  color: 'color' | 'gray' | 'bw';
  dpi: number;
  size: string;
}

/** Миллиметры. Нули: всё, что видит сканер */
const SIZES: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], A3: [297, 420], Letter: [215.9, 279.4], Legal: [215.9, 355.6], all: [0, 0] };
const SOURCES = texts({ glass: 'Со стекла', tray: 'Из лотка', both: 'Из лотка, с двух сторон' });
const COLORS = texts([['color', 'Цветной'], ['gray', 'Серый'], ['bw', 'Ч/б']] as const);
const DPI: Record<number, string> = texts({ 150: '150 dpi, черновик', 200: '200 dpi, файл поменьше', 300: '300 dpi, обычное', 600: '600 dpi, мелкий текст' });

/** Чего может не хватать, чтобы сканер нашёлся */
const WHERE = texts({
  windows: 'Сканер с проводом появится здесь, когда Windows поставит его драйвер.',
  mac: 'Если macOS спрашивала про доступ к локальной сети, разрешите его программе Listo. Сканер с проводом открывается в программе «Захват изображений»: сохраните скан и перетащите его сюда.',
  linux: 'Для сканера с проводом нужен пакет sane-utils.',
  other: '',
});

/** О сканере программа сама говорит понятно и что делать дальше: «Не получилось» перед этим лишнее */
const tell = (e: unknown) => ((e as { told?: boolean })?.told ? (e as Error).message : explain(e));

/** raw: отдать сами листы, а не готовый PDF. Их вид там выберут отдельно */
export default function ScannerDialog({ raw, onDone, onClose }: { raw?: boolean; onDone: (list: Given[]) => void; onClose: () => void }) {
  const [want, setWant] = useState<Want>(() => ({ id: '', address: '', source: 'glass', color: 'color', dpi: 300, size: 'A4', ...useSettings.getState().options.scanner }));
  const [list, setList] = useState<Scanner[]>([]);
  const [finding, setFinding] = useState(true);
  const [asking, setAsking] = useState(false);
  const [about, setAbout] = useState<ScanSource[] | null>(null);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [work, setWork] = useState<'' | 'scan' | 'make'>('');
  const [problem, setProblem] = useState('');
  const change = (p: Partial<Want>) => {
    const next = { ...want, ...p };
    setWant(next);
    setSettings({ options: { ...useSettings.getState().options, scanner: { ...next } } });
  };
  const enter = () => {
    setProblem('');
    setAsking(true);
  };
  const add = (d: Scanner) => setList((l) => (l.some((x) => x.id === d.id) ? l : [...l, d]));

  const find = async () => {
    setFinding(true);
    setProblem('');
    if (want.address) void desktop!.scannerAt(want.address).then(add, () => {});
    try {
      for (const d of await desktop!.scanners((l) => l.forEach(add))) add(d);
    } catch (e) {
      setProblem(tell(e));
    } finally {
      setFinding(false);
    }
  };
  useEffect(() => {
    void find();
    return () => void desktop!.stopScan();
  }, []); // eslint-disable-line

  // Прежнего сканера ждём до конца поиска, а без него берём первый найденный
  const chosen = list.find((d) => d.id === want.id) ?? (finding && want.id ? undefined : list[0]);
  useEffect(() => {
    if (!chosen) return;
    let live = true;
    setAbout(null);
    setProblem('');
    desktop!.scannerLook(chosen.id).then((r) => live && setAbout(r.sources), (e) => live && setProblem(tell(e)));
    return () => { live = false; };
  }, [chosen?.id]); // eslint-disable-line

  const from = about?.find((s) => s.id === want.source) ?? about?.[0];
  const dpi = from && (from.dpi.includes(want.dpi) ? want.dpi : from.dpi.includes(300) ? 300 : from.dpi.at(-1)!);
  const sizes = Object.keys(SIZES).filter((id) => from && SIZES[id][0] <= from.width + 2 && SIZES[id][1] <= from.height + 2);
  const size = sizes.includes(want.size) ? want.size : 'all';
  const color = raw && want.color === 'bw' ? 'gray' : want.color;

  const urls = useRef<string[]>([]);
  urls.current = sheets.map((s) => s.url);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);
  const strip = useRef<HTMLUListElement>(null);
  // void: в новых версиях Chromium прокрутка возвращает обещание, а React принял бы его за уборку после эффекта
  useEffect(() => void strip.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }), [sheets.length]);

  const scan = async () => {
    if (!chosen || !from || work) return;
    change({ id: chosen.id });
    setProblem('');
    setWork('scan');
    try {
      const [width, height] = SIZES[size];
      await desktop!.scan(chosen.id, { source: from.id, color: color === 'color' ? 'color' : 'gray', dpi: dpi!, width, height });
      for (let page; (page = await desktop!.nextPage());) {
        const bytes = new Uint8Array(page);
        const sheet = { id: uid(), bytes, url: URL.createObjectURL(new Blob([bytes])), bw: color === 'bw' };
        setSheets((l) => [...l, sheet]);
      }
    } catch (e) {
      setProblem(tell(e));
    } finally {
      setWork('');
    }
  };
  const drop = (s: Sheet) => {
    URL.revokeObjectURL(s.url);
    setSheets((l) => l.filter((x) => x !== s));
  };

  /** Окно можно закрыть как угодно: снятые листы не пропадут */
  const done = async () => {
    if (work === 'make') return;
    void desktop!.stopScan();
    if (sheets.length) {
      const pages = sheets.map((s, i) => ({ name: t`Лист ${i + 1}.${'jpg'}`, bytes: s.bytes, look: s.bw ? 'bw' as const : undefined }));
      if (raw) onDone(pages);
      else {
        setWork('make');
        const name = t`Скан ${dayStamp()}.pdf`;
        try {
          const [pdf] = await call('imagesToPdf', [pages, { paper: 'fit', orientation: 'auto', margin: 0, fit: 'contain', look: 'none', perPage: 1, separate: false, name }]);
          onDone([{ name, bytes: pdf.bytes }]);
        } catch (e) {
          // PDF не собрался, но листы-то есть
          toastError(e);
          onDone(pages);
        }
      }
    }
    onClose();
  };

  return (
    <Modal
      title={t('Со сканера')} onClose={() => void done()}
      foot={work === 'scan' ? <Button icon="stop" onClick={() => void desktop!.stopScan()}>{t('Остановить')}</Button> : (
        <>
          {sheets.length > 0 ? <Button disabled={!from || !!work || asking} onClick={() => void scan()}>{t('Сканировать ещё')}</Button> : <Button onClick={onClose}>{t('Отмена')}</Button>}
          {sheets.length > 0 ? <Button main busy={work === 'make'} onClick={() => void done()}>{t('Готово')}</Button> : <Button main disabled={!from || asking} onClick={() => void scan()}>{t('Сканировать')}</Button>}
        </>
      )}
    >
      {asking ? <Address value={want.address} onBack={() => setAsking(false)} onFound={(d, address) => { add(d); change({ id: d.id, address }); setAsking(false); }} /> : chosen ? (
        <>
          <div className="scan-who">
            <Field label={t('Сканер')}>
              <Select value={chosen.id} onValue={(id) => (id ? change({ id }) : enter())} options={[...list.map((d) => [d.id, [d.name, d.note].filter(Boolean).join(', ')] as const), ['', t('Ввести адрес')]]} />
            </Field>
            <IconButton icon="arrowClockwise" label={t('Искать снова')} disabled={finding || !!work} onClick={() => void find()} />
          </div>
          {from && (
            <fieldset className="scan-how" disabled={!!work}>
              {about!.length > 1 && <Field label={t('Откуда брать листы')}><Select value={from.id} onValue={(source) => change({ source })} options={about!.map((s) => [s.id, SOURCES[s.id]] as const)} /></Field>}
              <Field label={t('Размер листа')}><Select value={size} onValue={(size) => change({ size })} options={sizes.map((id) => [id, id === 'all' ? t('Всё, что видит сканер') : id] as const)} /></Field>
              <Field label={t('Качество')}><Select value={String(dpi)} onValue={(n) => change({ dpi: +n })} options={from.dpi.map((n) => [String(n), DPI[n] ?? t`${n} dpi`] as const)} /></Field>
              <Field label={t('Цвет')}><Segmented label={t('Цвет')} value={color} onValue={(color) => change({ color })} options={raw ? COLORS.slice(0, 2) : COLORS} /></Field>
            </fieldset>
          )}
        </>
      ) : !finding && (
        <div className="scan-none">
          <p role="status">{t('Сканер не нашёлся. Включите его и подключите к той же сети, что и этот компьютер.')}</p>
          {WHERE[system] && <p className="hint">{WHERE[system]}</p>}
          <div><Button icon="arrowClockwise" onClick={() => void find()}>{t('Искать снова')}</Button><Button onClick={enter}>{t('Ввести адрес')}</Button></div>
        </div>
      )}
      {sheets.length > 0 && (
        <ul ref={strip} className="phone-got scan-got">
          {sheets.map((s, i) => (
            <li key={s.id} className={s.bw ? 'bw' : undefined}>
              <img src={s.url} alt={t`Лист ${i + 1}`} />
              <span>{i + 1}</span>
              <IconButton small icon="x" label={t`Убрать лист ${i + 1}`} disabled={!!work} onClick={() => drop(s)} />
            </li>
          ))}
        </ul>
      )}
      {problem ? <p className="note bad" role="alert">{problem}</p> : !asking && (chosen || finding) && (
        <p className="phone-state" role="status">
          {work || !from ? <Icon name="spinner" size={19} className="spin" /> : null}
          {!chosen ? t('Ищу сканеры') : !from ? t('Узнаю, что умеет сканер') : work === 'make' ? t('Собираю PDF') : work ? t`Сканирую лист ${sheets.length + 1}` : !sheets.length ? '' : from.id === 'glass' ? t`Отсканировано листов: ${sheets.length}. Положите следующий и нажмите «Сканировать ещё».` : t`Отсканировано листов: ${sheets.length}`}
        </p>
      )}
    </Modal>
  );
}

/** Поиск не проходит через некоторые роутеры и гостевые сети, а прямой адрес работает и там */
function Address({ value, onFound, onBack }: { value: string; onFound: (d: Scanner, address: string) => void; onBack: () => void }) {
  const [address, setAddress] = useState(value);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    if (!address.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      onFound(await desktop!.scannerAt(address), address.trim());
    } catch (e) {
      setError(tell(e));
      setBusy(false);
    }
  };
  return (
    <form className="scan-none" noValidate onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      <Field label={t('Адрес сканера')} error={error} hint={t('Например, 192.168.1.20. Сканер показывает его на своём экране, в настройках сети.')}>
        <Input autoFocus value={address} onValue={(v) => { setAddress(v); setError(''); }} placeholder="192.168.1.20" spellCheck={false} autoCapitalize="off" />
      </Field>
      <div><Button type="submit" busy={busy} disabled={!address.trim()}>{t('Подключить')}</Button><Button quiet onClick={onBack}>{t('Назад')}</Button></div>
    </form>
  );
}
