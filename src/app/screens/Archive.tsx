import { useEffect, useState } from 'react';
import { LEVELS, levelName, type ArchiveReport, type Check, type Rule } from '@/core/archive-rules';
import { pageList, plural } from '@/core/pages';
import { t, texts } from '@/i18n';
import { toolById } from '@/tools/registry';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { Button, Field, Select } from '@/ui/kit';
import { toPdfFile } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { go } from '../router';
import { startRun } from '../runs';
import { explain } from '../toast';
import { presetTool } from '../ToolPage';
import { Strip, usePdfs } from './Stage';

/** Что в порядке. Где требования частей расходятся, подписей несколько: для первой, второй и третьей. */
const GOOD = texts<Record<Rule, string | [string, string, string]>>({
  file: 'Начало и конец файла записаны верно',
  locked: 'Пароля нет',
  whole: 'Файл цел',
  xref: 'Таблица объектов записана по старым правилам',
  streams: 'Сжатие разрешённое',
  mark: 'Метка PDF/A на месте',
  fields: 'В описании файла только стандартные поля',
  info: 'Сведения о документе не расходятся',
  fonts: 'Шрифты вложены',
  fontinfo: 'Шрифты описаны полностью',
  unicode: 'Текст можно искать и копировать',
  color: 'Цвета не зависят от устройства',
  profile: 'Цветовые профили подходят',
  transparency: ['Прозрачности нет', 'Прозрачность задана по правилам', 'Прозрачность задана по правилам'],
  images: 'Картинки без сглаживания и запасных версий',
  print: 'Настроек печатной машины нет',
  external: 'Всё содержимое внутри файла',
  annots: 'Пометки видны и печатаются',
  forms: 'Поля форм не меняют вид сами',
  actions: 'Сценариев нет',
  files: ['Вложений нет', 'Посторонних вложений нет', 'Вложения описаны'],
  layers: ['Слоёв нет', 'Слои описаны', 'Слои описаны'],
  tags: 'Документ размечен для чтения с экрана',
});

const BAD = texts<Record<Rule, string | [string, string, string]>>({
  file: 'Начало или конец файла записаны неверно',
  locked: 'Файл закрыт паролем',
  whole: 'Файл повреждён',
  xref: 'Таблица объектов сжата',
  streams: 'Запрещённое сжатие',
  mark: 'Нет метки PDF/A',
  fields: 'Нестандартные поля в описании файла',
  info: 'Сведения о документе расходятся',
  fonts: 'Шрифты не вложены',
  fontinfo: 'Шрифты описаны не полностью',
  unicode: 'Неизвестно, какие это буквы',
  color: 'Цвета зависят от устройства',
  profile: 'Цветовой профиль не подходит',
  transparency: ['Есть прозрачность', 'Прозрачность задана не по правилам', 'Прозрачность задана не по правилам'],
  images: 'Картинки со сглаживанием или запасными версиями',
  print: 'Есть настройки печатной машины',
  external: 'Часть содержимого лежит вне файла',
  annots: 'Пометки скрыты, не печатаются или без рисунка',
  forms: 'Поля форм рисует программа, а не файл',
  actions: 'Есть сценарии или запрещённые действия',
  files: ['Есть вложения', 'Есть посторонние вложения', 'Вложения описаны не полностью'],
  layers: ['Есть слои', 'Слои описаны не полностью', 'Слои описаны не полностью'],
  tags: 'Документ не размечен',
});

const WORDS: Record<string, string> = texts({
  header: 'в самом начале нет строки %PDF', eof: 'после конца файла есть лишнее', id: 'у файла нет номера', OPM: 'надпечатка', AA: 'действия по событиям',
  Title: 'название', Author: 'автор', Subject: 'тема', Keywords: 'ключевые слова', Creator: 'программа', Producer: 'производитель PDF', CreationDate: 'дата создания', ModDate: 'дата изменения',
});

/** Самые частые нарушения называем точнее, чем общим именем требования */
function title(c: Check, part: number): string {
  if (c.id === 'file' && c.detail.join() === 'id') return t('У файла нет номера');
  if (c.id === 'mark' && c.detail.length) return t('Метка другого уровня');
  const v = BAD[c.id];
  return typeof v === 'string' ? v : v[part - 1];
}

/** Почему это нарушение и где именно */
function reason(c: Check, part: number): string {
  const list = c.detail.map((d) => WORDS[d] ?? d).join(', ');
  switch (c.id) {
    case 'file': return c.detail.join() === 'id' ? t('Стандарт требует, чтобы у каждого файла был собственный номер.') : `${list[0].toUpperCase()}${list.slice(1)}`;
    case 'locked': return t('Архивный файл обязан открываться без пароля.');
    case 'whole': return t('Открыть его удалось только после починки.');
    case 'xref': return t('Так можно только со второй части стандарта.');
    case 'mark': return list ? t`В файле написано ${list}.` : t('Файл не говорит о себе, что он архивный.');
    case 'info': return t`В файле они записаны дважды и не совпадают: ${list}.`;
    case 'unicode': return t`Текст не найти поиском и не скопировать. Шрифты: ${list}.`;
    case 'color': return t`Без профиля каждая программа и каждый принтер покажут их по-своему: ${list}.`;
    case 'transparency': return part === 1 ? t('Первая часть стандарта её не разрешает.') : list;
    case 'forms': return t('В другой программе заполненные поля могут выглядеть иначе или исчезнуть.');
    case 'files': return part === 1 ? t`Первая часть стандарта их не разрешает: ${list}. Чтобы сохранить их, выберите PDF/A-3b.` : part === 2 ? t`Вторая часть стандарта разрешает только архивные PDF, а здесь ${list}. Чтобы сохранить их, выберите PDF/A-3b.` : t`Не сказано, что это за файл и к чему он относится: ${list}.`;
    case 'layers': return part === 1 ? t('Первая часть стандарта их не разрешает.') : '';
    case 'tags': return t('Для уровня A в файле должно быть отмечено, где заголовки, абзацы и таблицы.');
    default: return list && `${list[0].toUpperCase()}${list.slice(1)}`;
  }
}

/** Уровень, до которого программа умеет доводить сама */
const reachable = (level: string) => ({ '1A': '1B', '2A': '2U', '3A': '3B', '3U': '3B' })[level] ?? level;

export default function Archive({ tool }: { tool: Tool }) {
  const { files, open, first } = usePdfs();
  const [id, setId] = useState('');
  const [wanted, setWanted] = useState('');
  const file = open.find((f) => f.id === id) ?? first;
  const [report, setReport] = useState<ArchiveReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => setWanted(''), [file?.id]);
  useEffect(() => {
    setReport(null);
    setError('');
    if (!file) return;
    let live = true;
    call('checkPdfA', [toPdfFile(file), { level: wanted }]).then((r) => live && setReport(r), (e) => live && setError(explain(e)));
    return () => { live = false; };
  }, [file?.id, file?.bytes, wanted]);

  const level = wanted || report?.level || '2B';
  const part = +level[0];
  const bad = report?.checks.filter((c) => !c.ok) ?? [];
  const good = report?.checks.filter((c) => c.ok) ?? [];
  const pick = (v: string | [string, string, string]) => (typeof v === 'string' ? v : v[part - 1]);
  const next = reachable(level);
  const convert = () => {
    const to = toolById('to-pdfa')!;
    const opts = presetTool(to, { level: next });
    void startRun(to, [file!], opts);
    go(`/t/${to.id}`);
  };
  return (
    <>
      <DropZone className="info-mat mat">
        {files.length ? <Strip files={files} active={file?.id} onPick={setId} /> : <Invite title={t('Положите PDF на стол')} hint={t('Покажу, чего ему не хватает до архивного PDF/A.')} accept=".pdf" />}
      </DropZone>
      <div className="page-screen">
        <header className="screen-head">
          <div><h1>{tool.title}</h1><p>{file ? file.name : tool.lead}</p></div>
          {file && <div className="screen-do"><Field label={t('Сверять с')}><Select value={level} onValue={setWanted} options={LEVELS.map((l) => [l, levelName(l)] as const)} /></Field></div>}
        </header>
        {error && <p className="note bad">{error}</p>}
        {file && !report && !error && <p role="status"><Icon name="spinner" className="spin" />{' '}{t('Проверяю')}</p>}
        {report && file && (
          <>
            <article className="sign-card">
              <span className={`seal ${bad.length ? (report.claim ? 'bad' : 'warn') : 'good'}`}><Icon name={bad.length ? (report.claim ? 'x' : 'warning') : 'check'} size={24} /></span>
              <div>
                <h2>{!bad.length ? t`Нарушений ${levelName(level)} не нашлось` : report.claim ? t`Файл не соответствует ${levelName(level)}` : t('Это обычный PDF, не архивный')}</h2>
                <p>
                  {!bad.length
                    ? t`Проверено требований: ${good.length}.`
                    : t`До ${levelName(level)} не хватает ${bad.length} ${plural(bad.length, 'пункта', 'пунктов', 'пунктов')} из ${report.checks.length}.`}
                </p>
                {bad.length > 0 && <Button className="arch-do" main onClick={convert}>{t`Преобразовать в ${levelName(next)}`}</Button>}
              </div>
            </article>
            {bad.length > 0 && (
              <section className="rules">
                <h2>{t('Что исправить')}</h2>
                <ul>{bad.map((c) => {
                  const why = reason(c, part);
                  return (
                    <li key={c.id} className="bad">
                      <Icon name="x" />
                      <div>
                        <b>{title(c, part)}</b>
                        {why && <p>{why}</p>}
                        {c.pages.length > 0 && c.pages.length < report.pages && <p>{t`Страницы: ${pageList(c.pages.map((p) => p + 1))}`}</p>}
                      </div>
                    </li>
                  );
                })}</ul>
              </section>
            )}
            {good.length > 0 && (
              <section className="rules">
                <h2>{t('Что в порядке')}</h2>
                <ul className="fine">{good.map((c) => <li key={c.id}><Icon name="check" />{pick(GOOD[c.id])}</li>)}</ul>
              </section>
            )}
            <p className="hint" style={{ maxWidth: '72ch' }}>{t('Проверяются главные требования стандарта, но не все: например, ширины букв внутри шрифтов здесь не сверяются. Если файл ждёт архив или ведомство, проверьте его ещё и бесплатной программой veraPDF.')}</p>
          </>
        )}
      </div>
    </>
  );
}
