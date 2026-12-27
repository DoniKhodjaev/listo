import { useEffect, useState } from 'react';
import { humanSize, pagesWord, plural } from '@/core/pages';
import type { DocStats } from '@/core/ops/text';
import { writeXlsx } from '@/core/table';
import { colon, locale, t } from '@/i18n';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { Button } from '@/ui/kit';
import { toPdfFile } from '../desk';
import { desktop } from '../desktop';
import { DropZone, Invite } from '../DeskView';
import { saveFile } from '../save';
import { explain, toastError } from '../toast';
import { Strip, usePdfs } from './Stage';

const yes = (v: boolean) => (v ? t('Да') : t('Нет'));
const minutes = (m: number) => (m < 1 ? t('меньше минуты') : m < 90 ? t`${Math.round(m)} мин` : t`${Math.floor(m / 60)} ч ${Math.round(m % 60)} мин`);

export default function Stats({ tool }: { tool: Tool }) {
  const { files, open, first } = usePdfs();
  const [id, setId] = useState('');
  const file = open.find((f) => f.id === id) ?? first;
  const [s, setS] = useState<DocStats | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setS(null);
    setError('');
    if (!file) return;
    let live = true;
    call('stats', [toPdfFile(file)]).then((r) => live && setS(r), (e) => live && setError(explain(e)));
    return () => { live = false; };
  }, [file?.id, file?.bytes]);

  const table = async () => {
    const all = await Promise.all(open.map((f) => call('stats', [toPdfFile(f)])));
    const rows = all.map((x) => [x.name, x.size, x.pages, x.formats.map((f) => colon(f.label, f.count)).join('; '), x.words, x.chars, x.images, x.scannedPages, x.fonts.map((f) => f.name).join('; '), x.signatures, x.version]);
    const bytes = writeXlsx([{ name: t('Файлы'), rows: [[t('Файл'), t('Размер, байт'), t('Страниц'), t('Форматы'), t('Слов'), t('Знаков'), t('Картинок'), t('Сканов'), t('Шрифты'), t('Подписей'), t('Версия PDF')], ...rows] }]);
    await saveFile({ name: t('Сведения о файлах.xlsx'), bytes, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  };

  return (
    <>
      <DropZone className="info-mat mat">
        {files.length ? <Strip files={files} active={file?.id} onPick={setId} /> : <Invite title={t('Положите PDF на стол')} hint={t('Покажу, из чего он состоит.')} accept=".pdf" />}
      </DropZone>
      <div className="page-screen">
        <header className="screen-head">
          <div><h1>{tool.title}</h1><p>{file ? file.name : tool.lead}</p></div>
          {open.length > 0 && <Button icon="download" onClick={() => void table().catch(toastError)}>{open.length > 1 ? t('Все файлы таблицей') : desktop ? t('Сохранить таблицей') : t('Скачать таблицей')}</Button>}
        </header>
        {error && <p className="note bad">{error}</p>}
        {file && !s && !error && <p role="status"><Icon name="spinner" className="spin" />{' '}{t('Считаю')}</p>}
        {s && (
          <div className="facts">
            <Block title={t('Страницы')} rows={[[t('Всего'), s.pages], ...s.formats.map((f): Row => [f.label, f.count]), s.scannedPages ? [t('Без текста, только скан'), s.scannedPages] : null]} />
            <Block title={t('Текст')} rows={[[t('Слов'), s.words.toLocaleString(locale())], [t('Знаков'), s.chars.toLocaleString(locale())], [t('Знаков без пробелов'), s.charsNoSpaces.toLocaleString(locale())], [t('Время чтения'), minutes(s.readingMinutes)]]} />
            <Block title={t('Внутри')} rows={[[t('Картинок'), s.images], [t('Закладок'), s.bookmarks], [t('Ссылок'), s.links], [t('Комментариев'), s.comments], [t('Полей формы'), s.fields], [t('Вложений'), s.attachments]]} />
            <Block title={t('Файл')} rows={[[t('Размер'), humanSize(s.size)], [t('Версия PDF'), s.version], [t('Защищён паролем'), yes(s.encrypted)], [t('Подписан'), s.signatures ? `${s.signatures} ${plural(s.signatures, 'подпись', 'подписи', 'подписей')}` : t('Нет')], [t('Есть скрипты'), yes(s.scripts)], [t('Быстрое открытие в сети'), yes(s.linearized)], [t('Размечен для чтения вслух'), yes(s.tagged)]]} />
            <Block title={t`Шрифты: ${s.fonts.length}`} rows={s.fonts.map((f): Row => [f.name.replace(/-\d{3,5}$/, ''), f.embedded ? t('внутри файла') : t('не вложен')])} />
          </div>
        )}
        {s && s.scannedPages > 0 && <p className="note warn">{t`${s.scannedPages === s.pages ? t('Это скан') : t`Сканов: ${pagesWord(s.scannedPages)}`}. Чтобы искать и копировать текст, откройте инструмент «Распознать текст».`}</p>}
      </div>
    </>
  );
}

type Row = [string, string | number] | null;

function Block({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section>
      <h2>{title}</h2>
      <dl>{rows.filter((r) => !!r).map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {!rows.length && <p className="hint">{t('Нет')}</p>}
    </section>
  );
}
