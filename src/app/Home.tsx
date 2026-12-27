import { useEffect, useMemo, useRef, useState } from 'react';
import { mimeOf } from '@/core/kinds';
import { perLang, t } from '@/i18n';
import { GROUPS, type Tool } from '@/tools/types';
import { filesWord, PLACES, TOOLS, toolById } from '@/tools/registry';
import { inCompany, inLine, useFit } from '@/ui/fit';
import { Icon } from '@/ui/icons';
import { keyName } from '@/ui/keys';
import { Button, IconButton } from '@/ui/kit';
import { touch } from '@/ui/system';
import { AsAppTip } from './AsApp';
import { openDialog, pickOnly, removeFiles, togglePick, useDesk, type DeskFile } from './desk';
import { desktop } from './desktop';
import { DropZone, FileSheet, Invite } from './DeskView';
import { rank } from './find';
import { go } from './router';
import { saveAll } from './save';
import { useSettings } from './settings';
import { MoreSources, SortFiles } from './Sources';
import { toastError } from './toast';
import { addSample } from './sample';
import { Tile } from './Tile';

export interface Entry {
  id: string;
  title: string;
  lead: string;
  href: string;
  words: string;
  tool?: Tool;
}

export const entries = perLang((): Entry[] => [
  ...PLACES.map((p) => ({ ...p })),
  ...TOOLS.map((t) => ({ id: t.id, title: t.title, lead: t.lead, words: t.words ?? '', href: `#/t/${t.id}`, tool: t })),
]);

export const findEntries = (q: string): Entry[] => rank(entries(), q);

/** С чего начинает большинство: крупные карточки над общим списком */
const POPULAR = ['view', 'editor', 'merge', 'compress', 'to-word', 'office-to-pdf', 'ocr', 'stamp'];

const barRoom = (bar: HTMLElement, step: number) => (step ? inCompany(bar) : inLine(bar));

export function Home() {
  const files = useDesk((s) => s.files);
  const picked = useDesk((s) => s.picked);
  const loading = useDesk((s) => s.loading);
  const [q, setQ] = useState('');
  const recent = useSettings((s) => s.recentTools);
  const favorites = useSettings((s) => s.favorites);
  const box = useRef<HTMLInputElement>(null);
  const bar = useFit(4, barRoom);
  const chosen = files.filter((f) => picked.includes(f.id));
  const work = chosen.length ? chosen : files;
  const first = work.find((f) => f.kind === 'pdf');
  const found = useMemo(() => (q.trim() ? findEntries(q) : null), [q]);
  useEffect(() => { document.title = t('Listo — все инструменты для PDF'); }, []);
  const quick = [...new Set([...favorites, ...recent])].map(toolById).filter((t): t is Tool => !!t).slice(0, 8);

  return (
    <div className="home">
      {!files.length && (
        <header className="home-head">
          <h1>{t('Всё для PDF')}</h1>
          <p>{desktop ? t('Откройте файл или выберите, что нужно сделать.') : t('Откройте файл или выберите, что нужно сделать. Файлы остаются у вас.')}</p>
        </header>
      )}
      <DropZone className={files.length ? 'desk' : 'desk bare'}>
        {files.length ? (
          <>
            <div ref={bar} className="bench-bar">
              <h1>{chosen.length ? t`Выбрано ${chosen.length} из ${files.length}` : t`На столе ${filesWord(files.length)}`}</h1>
              {loading > 0 && <Icon name="spinner" className="spin" />}
              <span className="grow" />
              {chosen.length > 0 && <Button size="small" className="unpick" onClick={() => pickOnly([])}>{t('Снять выбор')}</Button>}
              {first && <Button size="small" icon="bookOpen" onClick={() => go(`/view/${first.id}`)}>{t('Открыть')}</Button>}
              {first && <Button size="small" icon="pencil" onClick={() => go(`/editor/${first.id}`)}>{t('В редактор')}</Button>}
              {files.length > 1 && <SortFiles />}
              <Button size="small" icon="download" onClick={() => void saveAll(work.map((f) => ({ name: f.name, bytes: f.bytes, mime: mimeOf(f.name) })), t('Со стола.zip')).catch(toastError)}>{desktop ? t('Сохранить') : t('Скачать')}</Button>
              <span className="last-two">
                <MoreSources main sample><Button size="small" main icon="plus" aria-label={t('Добавить файлы')} onClick={() => void openDialog()}><span className="long">{t('Добавить файлы')}</span><span className="short">{t('Добавить')}</span></Button></MoreSources>
                <IconButton icon="trash" label={chosen.length ? t('Убрать выбранные') : t('Убрать всё со стола')} onClick={() => removeFiles(work.map((f) => f.id))} />
              </span>
            </div>
            <div className="sheets">
              {files.map((f) => <FileSheet key={f.id} file={f} among={files} picked={picked.includes(f.id)} onPick={() => togglePick(f.id)} />)}
            </div>
          </>
        ) : (
          // На телефоне файл не перетащишь: приглашение говорит о том, что там возможно
          <Invite title={touch ? t('Откройте файлы') : t('Перетащите файлы сюда')} hint={touch ? t('PDF, картинки, Word, Excel, письма и книги. Можно сразу несколько.') : t`PDF, картинки, Word, Excel, письма и книги. Можно сразу несколько, можно вставить через ${keyName('Ctrl+V')}.`}>
            <Button size="big" onClick={() => void addSample()}>{t('Взять образец')}</Button>
          </Invite>
        )}
      </DropZone>
      <AsAppTip />

      <section className="index" aria-label={t('Инструменты')}>
        <div className="index-top">
          <label className="find">
            <Icon name="magnifier" size={20} />
            <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Что нужно сделать? Например: склеить, поставить печать, сжать')} aria-label={t('Найти инструмент')}
              onKeyDown={(e) => { if (e.key === 'Enter' && found?.[0]) location.hash = found[0].href; if (e.key === 'Escape') setQ(''); }} />
          </label>
          {!found && quick.length > 0 && (
            <nav className="quick" aria-label={t('Недавние и избранные')}>
              {quick.map((x) => <a key={x.id} href={`#/t/${x.id}`}><Tile id={x.id} />{x.title}</a>)}
            </nav>
          )}
        </div>
        {found ? (
          <div className="found">
            {found.map((e) => <Row key={e.id} e={e} files={work} lead />)}
            {!found.length && <p className="note">{t('Ничего не нашлось. Попробуйте одно слово: «повернуть», «таблица», «пароль».')}</p>}
          </div>
        ) : (
          <>
            <div className="cards">
              {POPULAR.map((id) => entries().find((e) => e.id === id)!).map((e) => (
                <a key={e.id} className={idle(e, work) ? 'card off' : 'card'} href={e.href}><Tile id={e.id} /><b>{e.title}</b><span>{e.lead}</span></a>
              ))}
            </div>
            <div className="groups">
              {GROUPS.map(([id, title]) => (
                <section key={id}>
                  <h2>{title}</h2>
                  <div className="group">{entries().filter((e) => (e.tool?.group ?? 'flow') === id).map((e) => <Row key={e.id} e={e} files={work} />)}</div>
                </section>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/** Инструмент, которому на столе нечего делать, приглушаем, но не прячем */
const idle = (e: Entry, files: DeskFile[]) => !!e.tool && files.length > 0 && e.tool.mode !== 'none' && e.tool.screen !== 'scan' && !files.some((f) => e.tool!.takes.includes(f.kind));

function Row({ e, files, lead }: { e: Entry; files: DeskFile[]; lead?: boolean }) {
  return (
    <a className={['row', idle(e, files) && 'off', lead && 'lead'].filter(Boolean).join(' ')} href={e.href} data-tip={lead ? undefined : e.lead}>
      <Tile id={e.id} />
      <span>{e.title}{lead && <small>{e.lead}</small>}</span>
    </a>
  );
}
