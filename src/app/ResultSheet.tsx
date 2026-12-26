import { useEffect, useState, type CSSProperties } from 'react';
import type { OutFile } from '@/core/env';
import { humanSize, pagesWord } from '@/core/pages';
import { t } from '@/i18n';
import { View } from '@/worker/views';
import { bitmapUrl } from '@/ui/bitmap';
import { Icon } from '@/ui/icons';
import { Button, IconButton, Modal } from '@/ui/kit';
import { PageCanvas } from '@/ui/PageCanvas';
import { extOf } from './desk';
import { canShare, saveFile, shareFiles } from './save';
import { toast, toastError } from './toast';

const TEXT = /\.(txt|md|csv|json|html|xml|xfdf|fdf)$/i;

/** Готовый файл. Показываем, что внутри, ещё до сохранения. */
export function ResultSheet({ file }: { file: OutFile }) {
  const [thumb, setThumb] = useState('');
  const [ratio, setRatio] = useState(0.707);
  const [pages, setPages] = useState(0);
  const [open, setOpen] = useState(false);
  /** Сколько раз картинка не удалась. На третий показываем вместо неё название формата. */
  const [missed, setMissed] = useState(0);
  const pdf = file.mime === 'application/pdf';
  const image = file.mime.startsWith('image/');
  const text = TEXT.test(file.name);
  useEffect(() => {
    let live = true;
    let url = '';
    const done = (u: string) => { url = u; if (live) setThumb(u); else URL.revokeObjectURL(u); };
    if (missed > 2) return;
    if (pdf) {
      void View.open({ name: file.name, bytes: file.bytes }).then(async (v) => {
        const p = v.pages[0];
        if (live) { setRatio(p.width / p.height); setPages(v.pages.length); }
        const bmp = await v.render(0, Math.min(3, 360 / Math.max(p.width, p.height)), {}, 0);
        v.close();
        done(await bitmapUrl(bmp));
      }).catch(() => { if (live) setMissed(3); });
    } else if (image) {
      const u = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime }));
      const img = new Image();
      img.onload = () => { if (live) setRatio(img.naturalWidth / img.naturalHeight); done(u); };
      img.src = u;
    }
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [file, missed]); // eslint-disable-line
  const can = pdf || image || text;
  return (
    <div className="fsheet result" style={{ '--ratio': ratio } as CSSProperties}>
      <button type="button" className="fsheet-hit" aria-label={t`Посмотреть ${file.name}`} disabled={!can} onClick={() => setOpen(true)}>
        <span className="sheet">
          {thumb ? <img src={thumb} alt="" draggable={false} onError={() => { setThumb(''); setMissed(missed + 1); }} /> : text ? <span className="blank text">{new TextDecoder().decode(file.bytes.subarray(0, 700))}</span> : <span className="blank">{pdf && missed < 3 ? <Icon name="spinner" size={24} className="spin" /> : <b>{extOf(file.name).toUpperCase()}</b>}</span>}
        </span>
        <span className="fname" data-tip={file.name}>{file.name}</span>
        <span className="fmeta">{[pages && pagesWord(pages), humanSize(file.bytes.length)].filter(Boolean).join(', ')}</span>
        {file.note && <span className="fnote calm">{file.note}</span>}
        {file.warn && <span className="fnote">{file.warn[0].toUpperCase() + file.warn.slice(1)}</span>}
      </button>
      <IconButton small icon="download" className="fsheet-menu" label={t`Сохранить ${file.name}`} onClick={() => void saveFile(file).catch(toastError)} />
      {open && <Viewer file={file} onClose={() => setOpen(false)} />}
    </div>
  );
}

export function Viewer({ file, onClose }: { file: OutFile; onClose: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [url, setUrl] = useState('');
  const pdf = file.mime === 'application/pdf';
  const text = TEXT.test(file.name) ? new TextDecoder().decode(file.bytes.subarray(0, 400_000)) : '';
  useEffect(() => {
    if (!pdf) {
      const u = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mime }));
      setUrl(u);
      return () => URL.revokeObjectURL(u);
    }
    let v: View | null = null;
    let live = true;
    void View.open({ name: file.name, bytes: file.bytes }).then((x) => { v = x; if (live) setView(x); else x.close(); }, toastError);
    return () => { live = false; v?.close(); };
  }, [file, pdf]);
  return (
    <Modal wide title={file.name} onClose={onClose} foot={
      <>
        {text && <Button icon="copy" onClick={() => void navigator.clipboard.writeText(new TextDecoder().decode(file.bytes)).then(() => toast(t('Текст скопирован'), { kind: 'good' }))}>{t('Скопировать')}</Button>}
        {canShare([file]) && <Button icon="share" onClick={() => void shareFiles([file]).catch(toastError)}>{t('Поделиться')}</Button>}
        <Button main icon="download" onClick={() => void saveFile(file).catch(toastError)}>{t('Сохранить')}</Button>
      </>
    }>
      {text ? <pre className="view-text">{text}</pre> : pdf ? (
        <div className="view-pages mat">{view?.pages.map((p, i) => <div key={i} className="sheet" style={{ aspectRatio: `${p.width} / ${p.height}` }}><PageCanvas view={view} page={i} width={760} /></div>)}</div>
      ) : <div className="view-pages mat check-bg"><img src={url} alt={file.name} /></div>}
    </Modal>
  );
}
