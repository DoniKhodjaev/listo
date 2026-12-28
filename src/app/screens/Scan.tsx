import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Quad } from '@/core/ops/scan';
import { plural } from '@/core/pages';
import { jpegInfo } from '@/core/picture';
import { dayStamp, t, texts, timeStamp } from '@/i18n';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { Button, Check, Field, IconButton, Segmented, Select } from '@/ui/kit';
import { system } from '@/ui/system';
import { uid } from '../db';
import { addBytes, chooseFiles, kindOf, useDesk, type DeskFile } from '../desk';
import { desktop } from '../desktop';
import { DropZone } from '../DeskView';
import { brought } from '../drop';
import { useJobs } from '../jobs';
import { readFiles } from '../read';
import { dropRun, startRun, useRuns } from '../runs';
import { ocrLangs, setSettings, useSettings } from '../settings';
import { openPhone, openScanner, phoneScans } from '../Sources';
import { explain, toast, toastError } from '../toast';
import { Results, ToolHead, Working } from '../ToolPage';
import './screens.css';

interface Shot {
  id: string;
  name: string;
  bytes: Uint8Array;
  url: string;
  width: number;
  height: number;
  quad: Quad;
  sure: boolean;
  turn: number;
  /** Лист со сканера: он уже ровный и точного размера */
  dpi?: number;
}

type Look = 'none' | 'clean' | 'gray' | 'bw';
const LOOKS = texts([['clean', 'Чистый'], ['gray', 'Серый'], ['bw', 'Ч/б'], ['none', 'Как есть']] as const);

/** Кто не пустил к камере: в браузере он сам, в программе система */
const BLOCKED = texts({
  browser: 'Браузер не дал доступ к камере. Разрешите его в строке адреса и попробуйте снова.',
  windows: 'Windows не дала доступ к камере. Разрешите его в Параметрах, раздел «Конфиденциальность», «Камера», и попробуйте снова.',
  mac: 'macOS не дала доступ к камере. Разрешите его программе Listo в Системных настройках, раздел «Конфиденциальность и безопасность», «Камера», и попробуйте снова.',
  linux: 'Система не дала доступ к камере. Проверьте, не занята ли она другой программой.',
  other: 'Система не дала доступ к камере. Проверьте, не занята ли она другой программой.',
});

/** Снимки переживают уход с экрана */
let kept: Shot[] = [];

export default function Scan({ tool }: { tool: Tool }) {
  const [shots, setShots] = useState<Shot[]>(kept);
  const [active, setActive] = useState(kept[0]?.id ?? '');
  const [camera, setCamera] = useState(false);
  const [o, setO] = useState<{ look: Look; paper: string; ocr: boolean }>(() => ({ look: 'clean', paper: 'A4', ocr: true, ...useSettings.getState().options.scan }));
  const [busy, setBusy] = useState(0);
  const all = useDesk((s) => s.files);
  const photos = useMemo(() => all.filter((f) => f.kind === 'image' && !/\.(svg|cbz)$/i.test(f.name) && !shots.some((x) => x.name === f.name)), [all, shots]);
  const run = useRuns((s) => s.map[tool.id]);
  const job = useJobs((s) => s.list.find((j) => j.id === run?.jobId));
  const working = job?.state === 'run';
  useEffect(() => void (kept = shots), [shots]);
  const shot = shots.find((s) => s.id === active) ?? shots[0];
  const patch = (id: string, p: Partial<Shot>) => setShots((l) => l.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const change = (p: Partial<typeof o>) => {
    setO({ ...o, ...p });
    setSettings({ options: { ...useSettings.getState().options, scan: { ...o, ...p } } });
  };

  const add = async (list: { name: string; bytes: Uint8Array }[]) => {
    setBusy((n) => n + list.length);
    for (const f of list) {
      try {
        const r = await call('scanFind', [f.bytes]);
        const bytes = r.jpeg ?? f.bytes;
        const s: Shot = { id: uid(), name: f.name, bytes, url: URL.createObjectURL(new Blob([bytes as BlobPart])), width: r.width, height: r.height, quad: r.quad, sure: r.sure, turn: 0 };
        setShots((l) => [...l, s]);
        setActive(s.id);
      } catch (e) {
        toast(t`«${f.name}» не открывается. ${explain(e)}`, { kind: 'bad' });
      } finally {
        setBusy((n) => n - 1);
      }
    }
  };
  // Телефон присылает и снимки, и готовые файлы: им место на столе
  const fromPhone = () => openPhone({ take: (l) => (l.every((f) => kindOf(f.name, f.bytes) === 'image') ? void add(l) : void addBytes(l)) });
  const fromScanner = () => openScanner({
    raw: true,
    take: (l) => {
      const list = l.map(({ name, bytes }): Shot => {
        const { width, height, dpi } = jpegInfo(bytes);
        return { id: uid(), name, bytes, url: URL.createObjectURL(new Blob([bytes as BlobPart])), width, height, quad: [[0, 0], [1, 0], [1, 1], [0, 1]], sure: true, turn: 0, dpi };
      });
      setShots((s) => [...s, ...list]);
      setActive(list[0].id);
    },
  });
  const addFiles = async (files: Iterable<File>) => add(await readFiles(files));
  const drop = (id: string) => {
    const i = shots.findIndex((s) => s.id === id);
    URL.revokeObjectURL(shots[i].url);
    const rest = shots.filter((s) => s.id !== id);
    setShots(rest);
    setActive(rest[Math.min(i, rest.length - 1)]?.id ?? '');
  };
  const shift = (d: number) => setShots((l) => {
    const i = l.findIndex((s) => s.id === shot.id);
    const next = [...l];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    return next;
  });

  const make = () => {
    const list = shots;
    const work: Tool = {
      ...tool, takes: ['pdf'], mode: 'all',
      run: async (_files, _o, ctx) => {
        const flat = await Promise.all(list.map(async (s, i) => {
          const r = await call('scanFlat', [s.bytes, { quad: s.quad, look: o.look, turn: s.turn, dpi: s.dpi }], { signal: ctx.signal });
          ctx.progress(((i + 1) / list.length) * 0.4, t('Выпрямляю листы'));
          return { name: t`Лист ${i + 1}.${r.mime === 'image/png' ? 'png' : 'jpg'}`, bytes: r.bytes };
        }));
        const name = t`Скан ${dayStamp()}.pdf`;
        const [pdf] = await call('imagesToPdf', [flat, { paper: o.paper, orientation: 'auto', margin: 0, fit: 'contain', look: 'none', perPage: 1, separate: false, name }], { signal: ctx.signal });
        if (!o.ocr) return [{ ...pdf, name }];
        const { ocr } = await import('@/services/ocr');
        const [out] = await ocr({ name, bytes: pdf.bytes }, { langs: ocrLangs(), force: false, dpi: 300, clean: false, turn: true, deskew: false, output: 'pdf' }, { signal: ctx.signal, progress: (v, l) => ctx.progress(0.45 + v * 0.55, l) });
        return [{ ...out, name }];
      },
    };
    void startRun(work, list.map((s) => ({ id: s.id, name: s.name, bytes: new Uint8Array(), kind: 'image', added: 0 }) satisfies DeskFile), {});
  };

  return (
    <div className="bench">
      <DropFiles onFiles={addFiles}>
        {run?.result ? <Results tool={tool} run={run} result={run.result} onBack={() => dropRun(tool.id)} /> : camera ? (
          <Camera onShot={(bytes) => void add([{ name: t`Снимок ${timeStamp()}.jpg`, bytes }])} count={shots.length} onClose={() => setCamera(false)} />
        ) : !shot ? (
          <div className="invite">
            <h2>{busy ? t('Ищу края листа') : t('Снимите документ или выберите фото')}</h2>
            <p>{t('Снимайте под любым углом: лист найдётся сам, выпрямится и станет ровной страницей.')}</p>
            <div className="invite-do">
              <Button main size="big" icon="camera" onClick={() => setCamera(true)}>{t('Включить камеру')}</Button>
              {desktop && <Button size="big" icon="scan" onClick={fromScanner}>{t('Со сканера')}</Button>}
              {phoneScans() && <Button size="big" icon="phone" onClick={fromPhone}>{t('Снять телефоном')}</Button>}
              <Button size="big" icon="folder" onClick={async () => void addFiles(await chooseFiles('image/*,.heic'))}>{t('Выбрать фото')}</Button>
              {photos.length > 0 && <Button size="big" onClick={() => void add(photos)}>{t`Взять со стола: ${photos.length}`}</Button>}
            </div>
          </div>
        ) : (
          <>
            <div className="bench-bar ends">
              <span className="count">{shots.length} {plural(shots.length, 'лист', 'листа', 'листов')} {busy > 0 && <Icon name="spinner" className="spin" />}</span>
              <Button size="small" icon="camera" onClick={() => setCamera(true)}>{t('Снять ещё')}</Button>
              {desktop && <Button size="small" icon="scan" onClick={fromScanner}>{t('Со сканера')}</Button>}
              <span className="last-two">
                {phoneScans() && <Button size="small" icon="phone" onClick={fromPhone}>{t('Снять телефоном')}</Button>}
                <Button size="small" icon="plus" onClick={async () => void addFiles(await chooseFiles('image/*,.heic'))}>{t('Добавить фото')}</Button>
              </span>
            </div>
            <div className="sheets strip">
              {shots.map((s, i) => (
                <button key={s.id} type="button" className="shot" aria-current={s === shot} aria-label={t`Лист ${i + 1}`} onClick={() => setActive(s.id)}>
                  <span className="sheet"><img src={s.url} alt="" /></span>
                  <span className="num">{i + 1}</span>
                </button>
              ))}
            </div>
            {!shot.sure && <p className="note warn">{t('Края листа не нашлись. Поставьте четыре точки по углам сами.')}</p>}
            <div className="quad-stage">
              <QuadBox shot={shot} onQuad={(quad) => patch(shot.id, { quad, sure: true })} />
              <Flat shot={shot} look={o.look} />
            </div>
            <div className="player">
              <IconButton icon="arrowUp" label={t('Раньше')} disabled={shots[0] === shot} onClick={() => shift(-1)} />
              <IconButton icon="arrowDown" label={t('Позже')} disabled={shots.at(-1) === shot} onClick={() => shift(1)} />
              <IconButton icon="arrowCounter" label={t('Повернуть влево')} onClick={() => patch(shot.id, { turn: (shot.turn + 270) % 360 })} />
              <IconButton icon="arrowClockwise" label={t('Повернуть вправо')} onClick={() => patch(shot.id, { turn: (shot.turn + 90) % 360 })} />
              <IconButton icon="trash" label={t('Убрать лист')} onClick={() => drop(shot.id)} />
            </div>
          </>
        )}
        {working && <Working job={job} title={tool.title} />}
      </DropFiles>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        <div className="bench-fields">
          <Field label={t('Вид листа')}><Segmented label={t('Вид листа')} value={o.look} onValue={(look) => change({ look })} options={LOOKS} /></Field>
          <Field label={t('Размер страницы')}><Select label={t('Размер страницы')} value={o.paper} onValue={(paper) => change({ paper })} options={[['A4', 'A4'], ['fit', t('По размеру листа')], ['A5', 'A5'], ['A3', 'A3'], ['Letter', 'Letter']]} /></Field>
          <Check value={o.ocr} onValue={(ocr) => change({ ocr })} hint={t('Скан можно будет искать, выделять и копировать')}>{t('Распознать текст')}</Check>
        </div>
        <div className="bench-do"><Button main size="big" wide disabled={!shots.length || working || !!run?.result} busy={working} onClick={make}>{t('Собрать PDF')}</Button></div>
      </aside>
    </div>
  );
}

const photo = (f: File) => f.type.startsWith('image/') || /\.(heic|heif|tiff?)$/i.test(f.name);

function DropFiles({ children, onFiles }: { children: React.ReactNode; onFiles: (f: Iterable<File>) => void }) {
  // Фото здесь идут сразу в сканер, а не на общий стол. Папка тоже: из неё берём одни снимки
  return (
    <div style={{ display: 'contents' }} onDropCapture={(e) => {
      const { files, items } = e.dataTransfer;
      if (![...files].some(photo) && ![...items].some((x) => x.webkitGetAsEntry?.()?.isDirectory)) return;
      e.preventDefault();
      e.stopPropagation();
      void brought(e.dataTransfer).then(({ list }) => onFiles(list.map((x) => x.file).filter(photo)), toastError);
    }}>
      <DropZone className="bench-mat mat">{children}</DropZone>
    </div>
  );
}

function Camera({ onShot, onClose, count }: { onShot: (b: Uint8Array) => void; onClose: () => void; count: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  /** Камера, которую выбрал сам браузер, и та, которую попросил человек */
  const [first, setFirst] = useState('');
  const [device, setDevice] = useState('');
  /** Камера включается не сразу. Пока картинки нет, снимать нечего */
  const [ready, setReady] = useState(false);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let live = true;
    const view = video.current!;
    setError('');
    setReady(false);
    if (!navigator.mediaDevices) {
      setError(t('Камера работает только по защищённому адресу или в приложении. Выберите готовые фото.'));
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { ...(device ? { deviceId: { exact: device } } : { facingMode: 'environment' }), width: { ideal: 3840 }, height: { ideal: 2160 } } }).then(
      async (s) => {
        if (!live) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        view.srcObject = s;
        if (!device) setFirst(s.getVideoTracks()[0].getSettings().deviceId ?? '');
        setList((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'));
      },
      (e: Error) => setError(e.name === 'NotAllowedError' ? BLOCKED[desktop ? system : 'browser'] : e.name === 'NotFoundError' ? t('Камера не нашлась. Подключите её или выберите готовые фото.') : t`Камера не включилась: ${e.message}`),
    );
    return () => {
      live = false;
      stream?.getTracks().forEach((t) => t.stop());
      // Иначе в окне остаётся прежняя картинка, и её можно снять, пока новой ещё нет
      view.srcObject = null;
    };
  }, [device]);
  const shoot = async () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    const c = document.createElement('canvas');
    [c.width, c.height] = [v.videoWidth, v.videoHeight];
    c.getContext('2d')!.drawImage(v, 0, 0);
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.95));
    if (blob) onShot(new Uint8Array(await blob.arrayBuffer()));
  };
  return (
    <>
      <div className="bench-bar ends">
        <span className={count ? 'count' : 'tell'}>{count ? t`Снято: ${count}` : t('Положите лист на тёмный стол и наведите камеру')}</span>
        <span className="last-two">
          {list.length > 1 && <Button size="small" icon="arrowsOut" onClick={() => setDevice(list[(Math.max(0, list.findIndex((d) => d.deviceId === (device || first))) + 1) % list.length].deviceId)}>{t('Другая камера')}</Button>}
          <Button size="small" icon="check" onClick={onClose}>{t('Готово')}</Button>
        </span>
      </div>
      <div className="cam" style={flash ? { opacity: 0.35 } : undefined}>
        {error && <p className="note warn" style={{ maxWidth: 420 }}>{error}</p>}
        <video ref={video} hidden={!!error} autoPlay playsInline muted onLoadedData={() => setReady(true)} onPlaying={() => setReady(true)} />
        {!error && <div className="cam-do"><button type="button" className="shutter" aria-label={t('Снять')} disabled={!ready} onClick={() => void shoot().catch(toastError)} /></div>}
      </div>
    </>
  );
}

function QuadBox({ shot, onQuad }: { shot: Shot; onQuad: (q: Quad) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const q = shot.quad;
  const move = (i: number, x: number, y: number) => onQuad(q.map((p, k) => (k === i ? [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))] : p)) as Quad);
  return (
    <div className="quad-box">
      <div ref={box} className="quad" style={{ '--ratio': shot.width / shot.height } as CSSProperties}>
        <img src={shot.url} alt={t('Снимок')} draggable={false} />
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
          <path d={`M0 0H1V1H0ZM${q.map((p) => p.join(' ')).join('L')}Z`} fillRule="evenodd" fill="rgb(13 26 22 / .55)" />
          <path d={`M${q.map((p) => p.join(' ')).join('L')}Z`} fill="none" stroke="#ffe066" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        </svg>
        {q.map(([x, y], i) => (
          <b
            key={i} role="slider" tabIndex={0} aria-label={[t('Левый верхний угол'), t('Правый верхний угол'), t('Правый нижний угол'), t('Левый нижний угол')][i]} aria-valuenow={Math.round(x * 100)}
            style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(i); }}
            onPointerMove={(e) => { if (drag !== i) return; const r = box.current!.getBoundingClientRect(); move(i, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }}
            onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}
            onKeyDown={(e) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (d) { e.preventDefault(); move(i, x + d[0] * 0.003, y + d[1] * 0.003); } }}
          />
        ))}
      </div>
    </div>
  );
}

function Flat({ shot, look }: { shot: Shot; look: Look }) {
  const [pic, setPic] = useState<{ url: string; ratio: number } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const stop = new AbortController();
    const t = setTimeout(() => {
      call('scanFlat', [shot.bytes, { quad: shot.quad, look, turn: shot.turn, dpi: shot.dpi, max: 1300 }], { signal: stop.signal }).then(
        (r) => {
          setError('');
          setPic((old) => {
            if (old) setTimeout(() => URL.revokeObjectURL(old.url), 500);
            return { url: URL.createObjectURL(new Blob([r.bytes as BlobPart], { type: r.mime })), ratio: r.width / r.height };
          });
        },
        (e) => { if (!stop.signal.aborted) setError(explain(e)); },
      );
    }, 180);
    return () => {
      clearTimeout(t);
      stop.abort();
    };
  }, [shot, look]);
  return (
    <div className="quad-box">
      {error ? <p className="note bad">{error}</p> : pic ? <div className="sheet quad" style={{ '--ratio': pic.ratio } as CSSProperties}><img src={pic.url} alt={t('Готовый лист')} /></div> : <Icon name="spinner" size={28} className="spin" />}
    </div>
  );
}
