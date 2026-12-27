import { useEffect, useState } from 'react';
import { UserError } from '@/core/env';
import { t, texts } from '@/i18n';
import { filesWord } from '@/tools/registry';
import { Icon } from '@/ui/icons';
import { Button, Field, IconButton, Input, Modal, useMenu, type MenuItem } from '@/ui/kit';
import { systemName } from '@/ui/system';
import { AssetImage, importAsset } from '../AssetField';
import type { Asset } from '../db';
import { chooseFiles, extOf } from '../desk';
import { desktop } from '../desktop';
import { NameDialog } from '../DeskView';
import { customCss, fontName, useCustomFonts } from '../custom-fonts';
import { hasSystemFonts, systemFonts, type SystemFont } from '../fonts';
import { removeAsset, renameAsset, saveAsset, useLibrary } from '../library';
import { Maker, type MakerKind } from '../makers/Maker';
import { readFiles } from '../read';
import { saveFile } from '../save';
import { toast, toastError } from '../toast';
import './screens.css';

type Kind = Asset['type'];

const PARTS: { type: Kind; title: string; empty: string }[] = texts([
  { type: 'signature', title: 'Подписи', empty: 'Нарисовать подпись, напечатать или снять с бумаги' },
  { type: 'stamp', title: 'Печати и штампы', empty: 'Собрать печать или вырезать её с фото' },
  { type: 'clip', title: 'Вырезки', empty: 'Появятся, когда вы вырежете что-нибудь ножницами в редакторе' },
  { type: 'image', title: 'Картинки', empty: 'Логотипы, подложки и всё, что вставляете часто' },
  { type: 'font', title: 'Свои шрифты', empty: 'Файлы TTF и OTF: ими можно писать в редакторе' },
  { type: 'certificate', title: 'Сертификаты', empty: 'Файлы PFX и P12 для электронной подписи' },
]);

export async function importFont(name: string, bytes: Uint8Array): Promise<Asset> {
  const title = fontName(bytes);
  if (!title) throw new UserError(t`«${name}» не похож на шрифт. Подойдут файлы TTF и OTF.`);
  return saveAsset({ type: 'font', name: title, bytes, mime: 'font/ttf', width: 0, height: 0 });
}

export default function Library() {
  const { list, ready } = useLibrary();
  const [maker, setMaker] = useState<{ kind: MakerKind; edit?: Asset } | null>(null);
  const [system, setSystem] = useState(false);
  useCustomFonts();
  useEffect(() => void (document.title = t('Библиотека — Listo')), []);

  const add = async (type: Kind) => {
    const accept = type === 'font' ? '.ttf,.otf' : type === 'certificate' ? '.pfx,.p12' : 'image/*,.pdf,.heic';
    const files = await readFiles(await chooseFiles(accept));
    for (const f of files) {
      if (type === 'font') await importFont(f.name, f.bytes);
      else if (type === 'certificate') saveAsset({ type, name: f.name.replace(/\.[^.]+$/, ''), bytes: f.bytes, mime: 'application/x-pkcs12', width: 0, height: 0 });
      else await importAsset(f, type);
    }
    if (files.length) toast(t`Добавлено: ${filesWord(files.length)}`, { kind: 'good' });
  };
  const tiles = (type: Kind) => {
    const plus = (icon: 'stamp' | 'signature' | 'camera' | 'upload' | 'folder', label: string, run: () => void) => (
      <button key={label} type="button" className="lib-new" onClick={run}><Icon name={icon} size={22} />{label}</button>
    );
    if (type === 'signature') return [plus('signature', t('Создать подпись'), () => setMaker({ kind: 'signature' })), plus('camera', t('Снять с бумаги'), () => setMaker({ kind: 'clean' }))];
    if (type === 'stamp') return [plus('stamp', t('Создать печать'), () => setMaker({ kind: 'stamp' })), plus('upload', t('Из файла'), () => void add(type).catch(toastError))];
    if (type === 'clip') return [];
    if (type === 'font' && hasSystemFonts()) return [plus('folder', systemName ? t`Взять из ${systemName}` : t('Взять с компьютера'), () => setSystem(true)), plus('upload', t('Из файла'), () => void add(type).catch(toastError))];
    return [plus('upload', type === 'font' ? t('Добавить шрифт') : type === 'certificate' ? t('Добавить сертификат') : t('Добавить картинку'), () => void add(type).catch(toastError))];
  };

  return (
    <div className="lib">
      <div className="lib-in">
        <header>
          <h1>{t('Библиотека')}</h1>
          <p>{t('Всё, что вы ставите на документы. Лежит только на этом устройстве и доступно в редакторе, инструментах и сценариях.')}</p>
        </header>
        {ready && PARTS.map((p) => {
          const items = list.filter((a) => a.type === p.type);
          const make = tiles(p.type);
          return (
            <section key={p.type}>
              <h2>{p.title}</h2>
              {!items.length && <p className="lib-hint">{p.empty}</p>}
              {items.length || make.length ? (
                <div className="lib-grid">
                  {make}
                  {items.map((a) => <Card key={a.id} asset={a} onEdit={a.type === 'stamp' && a.spec ? () => setMaker({ kind: 'stamp', edit: a }) : undefined} />)}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
      {maker && <Maker kind={maker.kind} edit={maker.edit} onClose={() => setMaker(null)} onDone={(a) => { setMaker(null); toast(t`«${a.name}» в библиотеке`, { kind: 'good' }); }} />}
      {system && <SystemFonts onClose={() => setSystem(false)} />}
    </div>
  );
}

function Card({ asset: a, onEdit }: { asset: Asset; onEdit?: () => void }) {
  const m = useMenu();
  const [name, setName] = useState(false);
  const ext = a.mime === 'application/pdf' ? 'pdf' : a.type === 'font' ? 'ttf' : a.type === 'certificate' ? 'pfx' : a.mime === 'image/svg+xml' ? 'svg' : a.mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  const items: (MenuItem | null)[] = [
    ...(onEdit ? [{ label: t('Изменить'), icon: 'pencil' as const, run: onEdit }] : []),
    { label: t('Переименовать'), icon: 'textT', run: () => setName(true) },
    { label: desktop ? t('Сохранить как') : t('Скачать'), icon: 'download', run: () => void saveFile({ name: extOf(a.name) === ext ? a.name : `${a.name}.${ext}`, bytes: a.bytes, mime: a.mime }).catch(toastError) },
    null,
    { label: t('Удалить'), icon: 'trash', bad: true, run: () => {
      removeAsset(a.id);
      toast(t`«${a.name}» удалён из библиотеки`, { action: { label: t('Вернуть'), run: () => void saveAsset(a) } });
    } },
  ];
  const face = a.type === 'font' ? <span className="lib-font" style={{ fontFamily: `'${customCss(a.id)}'` }}>{t('Съешь ещё этих булок')}</span> : a.type === 'certificate' ? <span className="lib-cert"><Icon name="signature" size={34} />{t('Сертификат для подписи')}</span> : <AssetImage asset={a} />;
  return (
    <div className="lib-card" onContextMenu={m.open(items)}>
      {onEdit ? <button type="button" className="sheet" aria-label={t`Изменить ${a.name}`} onClick={onEdit}>{face}</button> : <div className="sheet">{face}</div>}
      <p><span data-tip={a.name}>{a.name}</span><IconButton small icon="dots" label={t`Действия: ${a.name}`} onClick={m.open(items)} /></p>
      {m.node}
      {name && <NameDialog title={t('Название')} label={t('Название')} value={a.name} onClose={() => setName(false)} onDone={(v) => renameAsset(a.id, v)} />}
    </div>
  );
}

function SystemFonts({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<SystemFont[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => void systemFonts().then(setList, (e) => { toastError(e); onClose(); }), []); // eslint-disable-line
  const shown = (list ?? []).filter((f) => f.family.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 300);
  const take = async (f: SystemFont) => {
    const a = await importFont(f.family, await f.read());
    toast(t`«${a.name}» в библиотеке`, { kind: 'good' });
  };
  return (
    <Modal title={systemName ? t`Шрифты ${systemName}` : t('Шрифты компьютера')} onClose={onClose} foot={<Button main onClick={onClose}>{t('Готово')}</Button>}>
      <p className="hint">{t('Встраивать в документы можно не всякий шрифт: условия указаны в его лицензии.')}</p>
      <Field><Input autoFocus value={q} onValue={setQ} placeholder={t('Название шрифта')} aria-label={t('Название шрифта')} /></Field>
      <div className="finder">
        {!list && <p><Icon name="spinner" className="spin" />{' '}{t('Читаю список')}</p>}
        {shown.map((f) => <button key={f.family} type="button" className="row" style={{ fontFamily: `'${f.family}'`, fontSize: '1.125rem' }} onClick={() => void take(f).catch(toastError)}>{f.family}</button>)}
        {list && !shown.length && <p className="note">{t('Такого шрифта нет.')}</p>}
      </div>
    </Modal>
  );
}
