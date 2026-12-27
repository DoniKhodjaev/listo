import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { mimeOf } from '@/core/kinds';
import { humanSize, pagesWord } from '@/core/pages';
import { quoted, t } from '@/i18n';
import { Icon } from '@/ui/icons';
import { Button, Field, Input, Modal, useMenu, type MenuItem } from '@/ui/kit';
import { addDropped, extOf, moveFile, openDialog, pickOnly, redraw, removeFiles, toPdfFile, unpack, updateFile, useDesk, type DeskFile } from './desk';
import { printPdf } from './print';
import { desktop } from './desktop';
import { isUnsaved } from './disk';
import { go } from './router';
import { canShare, saveFile, saveOver, shareFiles } from './save';
import { openPhone, Sources } from './Sources';
import { toastError } from './toast';

export const DRAG = 'application/x-listo-file';

/**
 * Файл на столе: настоящий лист с настоящей первой страницей.
 * @param among ряд, в котором файл стоит. Если он есть, порядок меняется перетаскиванием и из меню: на телефоне и с клавиатуры тащить неудобно
 */
export function FileSheet({ file, picked, onPick, active, small, extra, among }: { file: DeskFile; picked?: boolean; onPick?: (e: React.MouseEvent) => void; active?: boolean; small?: boolean; extra?: ReactNode; among?: DeskFile[] }) {
  const m = useMenu();
  const [ask, setAsk] = useState<'password' | 'name' | null>(null);
  const [over, setOver] = useState(false);
  const ratio = file.ratio ?? 0.707;
  const fresh = isUnsaved(file);
  const place = among?.indexOf(file) ?? -1;
  const out = { name: file.name, bytes: file.bytes, mime: mimeOf(file.name) };
  const items: (MenuItem | null)[] = [
    ...(file.kind === 'pdf' ? [{ label: t('Открыть'), icon: 'bookOpen' as const, run: () => go(`/view/${file.id}`) }, { label: t('Открыть в редакторе'), icon: 'pencil' as const, run: () => go(`/editor/${file.id}`) }, { label: t('Разложить страницы'), icon: 'selection' as const, run: () => go(`/pages/${file.id}`) }] : []),
    ...(fresh ? [{ label: t('Сохранить в исходный файл'), icon: 'floppy' as const, run: () => void saveOver(file.id).catch(toastError) }] : []),
    { label: desktop ? t('Сохранить как') : t('Скачать'), icon: 'download', run: () => void saveFile(out).catch(toastError) },
    ...(canShare([out]) ? [{ label: t('Поделиться'), icon: 'share' as const, run: () => void shareFiles([out]).catch(toastError) }] : []),
    ...(file.kind === 'pdf' && !file.locked && !file.broken ? [{ label: t('Напечатать'), icon: 'printer' as const, run: () => void printPdf(toPdfFile(file)).catch(toastError) }] : []),
    ...(desktop ? [{ label: t('Отправить на телефон'), icon: 'phone' as const, run: () => openPhone({ files: [{ name: file.name, bytes: file.bytes }] }) }] : []),
    ...(['zip', 'cbz'].includes(extOf(file.name)) ? [{ label: t('Распаковать на стол'), icon: 'stackBack' as const, run: () => void unpack(file.id) }] : []),
    { label: t('Переименовать'), icon: 'textT', run: () => setAsk('name') },
    ...(among && among.length > 1 ? [
      null,
      { label: t('Раньше'), icon: 'caretLeft' as const, off: !place, run: () => moveFile(file.id, among[place - 1].id) },
      { label: t('Позже'), icon: 'caretRight' as const, off: place === among.length - 1, run: () => moveFile(among[place + 1].id, file.id) },
    ] : []),
    null,
    { label: t('Убрать со стола'), icon: 'trash', bad: true, run: () => removeFiles([file.id]) },
  ];
  return (
    <div
      className={['fsheet', small && 'small', picked && 'picked', active && 'active', over && 'over'].filter(Boolean).join(' ')}
      style={{ '--ratio': ratio } as CSSProperties}
      draggable={!!among}
      onDragStart={(e) => { e.dataTransfer.setData(DRAG, file.id); e.dataTransfer.effectAllowed = 'move'; }}
      onDragOver={(e) => { if (!among || !e.dataTransfer.types.includes(DRAG)) return; e.preventDefault(); e.stopPropagation(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { const id = e.dataTransfer.getData(DRAG); setOver(false); if (!id) return; e.preventDefault(); e.stopPropagation(); moveFile(id, file.id); }}
      onContextMenu={m.open(items)}
    >
      <button type="button" className="fsheet-hit" aria-pressed={picked} aria-label={file.name} onClick={(e) => (file.locked ? setAsk('password') : onPick?.(e))} onDoubleClick={() => file.kind === 'pdf' && !file.locked && !file.broken && go(`/view/${file.id}`)}>
        <span className="sheet">
          {file.thumb ? <img src={file.thumb} alt="" draggable={false} onError={() => redraw(file.id)} /> : (
            <span className="blank">
              {file.locked ? <Icon name="lock" size={30} /> : file.broken ? <Icon name="warning" size={30} /> : file.kind === 'pdf' && !file.bare ? <Icon name="spinner" size={24} className="spin" /> : <b>{extOf(file.name).toUpperCase().slice(0, 5) || t('ФАЙЛ')}</b>}
            </span>
          )}
          {picked && <span className="tick"><Icon name="checkBold" size={14} /></span>}
        </span>
        <span className="fname" data-tip={file.name}>{fresh && <i role="img" aria-label={t('Есть правки, которых нет в файле на диске')} />}{file.name}</span>
        <span className="fmeta">{file.locked ? t('Нужен пароль') : file.broken ? t('Не открывается') : [file.pages && pagesWord(file.pages), humanSize(file.bytes.length)].filter(Boolean).join(', ')}</span>
        {extra}
      </button>
      <button type="button" className="ibtn small fsheet-menu" aria-label={t`Действия с файлом ${file.name}`} onClick={m.open(items)}><Icon name="dots" size={16} /></button>
      {m.node}
      {ask === 'password' && <PasswordDialog file={file} onClose={() => setAsk(null)} />}
      {ask === 'name' && <NameDialog title={t('Имя файла')} value={file.name} onClose={() => setAsk(null)} onDone={(name) => updateFile(file.id, { name })} />}
    </div>
  );
}

/** Кто не попадёт в работу: молча терять файл из пачки нельзя */
export function LeftOut({ files }: { files: DeskFile[] }) {
  if (!files.length) return null;
  const names = files.slice(0, 3).map((f) => quoted(f.name)).join(', ');
  const pdf = files.filter((f) => f.kind === 'pdf');
  return (
    <p className="note warn">
      {files.length === 1 ? t`${names} не открывается и останется как есть.` : t`Не открываются и останутся как есть: ${names}${files.length > 3 ? t` и ещё ${files.length - 3}` : ''}.`}
      {pdf.length > 0 && <> <a href="#/t/repair" onClick={() => pickOnly(pdf.map((f) => f.id))}>{t('Починить')}</a></>}
    </p>
  );
}

export function NameDialog({ title, value, onClose, onDone, label = t('Имя') }: { title: string; value: string; onClose: () => void; onDone: (v: string) => void; label?: string }) {
  const [v, set] = useState(value);
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const i = box.current?.querySelector('input');
    i?.focus();
    i?.setSelectionRange(0, value.lastIndexOf('.') > 0 ? value.lastIndexOf('.') : value.length);
  }, []); // eslint-disable-line
  const done = () => { if (v.trim()) onDone(v.trim()); onClose(); };
  return (
    <Modal title={title} onClose={onClose} foot={<><Button onClick={onClose}>{t('Отмена')}</Button><Button main disabled={!v.trim()} onClick={done}>{t('Сохранить')}</Button></>}>
      <form ref={box} onSubmit={(e) => { e.preventDefault(); done(); }}><Field label={label}><Input value={v} onValue={set} /></Field></form>
    </Modal>
  );
}

export function PasswordDialog({ file, onClose }: { file: DeskFile; onClose: () => void }) {
  const [v, set] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const done = async () => {
    setBusy(true);
    setError('');
    try {
      const { call } = await import('@/worker/client');
      await call(file.kind === 'office' ? 'unlockOffice' : 'pageCount', [{ name: file.name, bytes: file.bytes, password: v }]);
      updateFile(file.id, { password: v });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={t('Файл защищён паролем')} onClose={onClose} foot={<><Button onClick={onClose}>{t('Отмена')}</Button><Button main busy={busy} disabled={!v} onClick={done}>{t('Открыть')}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void done(); }}>
        <Field label={t`Пароль к файлу «${file.name}»`} error={error} hint={t('Пароль нигде не сохраняется')}>
          <Input type="password" autoFocus value={v} onValue={set} aria-label={t('Пароль')} />
        </Field>
      </form>
    </Modal>
  );
}

/** Куда угодно можно бросить файлы с компьютера */
export function DropZone({ children, className, onFiles }: { children: ReactNode; className?: string; onFiles?: (f: DeskFile[]) => void }) {
  const [on, set] = useState(false);
  const depth = useRef(0);
  const has = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <div
      className={[className, on && 'dropping'].filter(Boolean).join(' ')}
      onDragEnter={(e) => { if (!has(e)) return; depth.current++; set(true); }}
      onDragLeave={(e) => { if (!has(e)) return; if (--depth.current <= 0) { depth.current = 0; set(false); } }}
      onDragOver={(e) => { if (has(e)) e.preventDefault(); }}
      onDrop={(e) => {
        if (!has(e)) return;
        // Картинку, брошенную на страницу, редактор уже взял себе
        const taken = e.defaultPrevented;
        e.preventDefault();
        e.stopPropagation();
        depth.current = 0;
        set(false);
        if (!taken) void addDropped(e.dataTransfer, !!onFiles).then((f) => onFiles?.(f));
      }}
    >
      {children}
    </div>
  );
}

/** Приглашение положить файлы. Если подходящие уже лежат на столе, вместо веера бумаги показывает их: files */
export function Invite({ title, hint, accept, files = [], onFiles, children }: { title: string; hint?: ReactNode; accept?: string; files?: DeskFile[]; onFiles?: (f: DeskFile[]) => void; children?: ReactNode }) {
  // Большой файл читается не сразу, и образец тоже. Пока его ждут, печать на верхнем листе крутится: нажатие услышали
  const loading = useDesk((s) => s.loading > 0);
  return (
    <div className="invite" aria-busy={loading || undefined}>
      {!files.length && <div className="fan" aria-hidden="true"><i /><i /><i /></div>}
      <h2>{title}</h2>
      {files.length > 0 && <div className="sheets">{files.map((f) => <FileSheet key={f.id} file={f} onPick={() => onFiles?.([f])} />)}</div>}
      {hint && <p>{hint}</p>}
      <div className="invite-do">
        <Button main size="big" icon="folder" onClick={async () => { const f = await openDialog(accept, !!onFiles); if (f.length) onFiles?.(f); }}>{t('Выбрать файлы')}</Button>
        {children}
      </div>
      <Sources onFiles={onFiles} />
    </div>
  );
}
