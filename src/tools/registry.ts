import { UserError, type OutFile, type PdfFile } from '@/core/env';
import { extOf } from '@/core/kinds';
import { baseName, PAPER, plural } from '@/core/pages';
import type { StampOptions } from '@/core/ops/decorate';
import { FIRST_PATTERNS } from '@/app/labels';
import { FIRST_LANGS } from '@/services/langs';
import { MT_FROM, MT_TO } from '@/services/mt-langs';
import { call } from '@/worker/client';
import type { OpArgs, OpName } from '@/worker/ops';
import { desktop } from '@/app/desktop';
import { colon, lang, num, onLang, quoted, t, texts, weekStart } from '@/i18n';
import type { FieldDef, FileValue, Opts, Tool, ToolCtx } from './types';

/* ---------- Кирпичики настроек ---------- */

const pages: FieldDef = { k: 'pages', t: 'pages', label: 'К каким страницам применить', all: true };
const PAGE_TOKENS = [['{стр}', 'номер'], ['{всего}', 'всего'], ['{стр:4}', '0001'], ['{рим}', 'римский'], ['{файл}', 'имя файла'], ['{название}', 'название'], ['{дата}', 'дата'], ['{время}', 'время']] as const;
const ORIENT = [['auto', 'Сама'], ['portrait', 'Книжная'], ['landscape', 'Альбомная']] as const;
const font: FieldDef = { k: 'font', t: 'font', label: 'Шрифт' };
const opacity: FieldDef = { k: 'opacity', t: 'slider', label: 'Плотность', min: 0.05, max: 1, step: 0.05, show: (v) => `${Math.round(v * 100)}%` };
const blend: FieldDef = { k: 'blend', t: 'blend', label: 'Наложение' };
const anchor: FieldDef = { k: 'anchor', t: 'anchor', label: 'Место на странице' };
const mmField = (k: string, label: string, max = 100, when?: FieldDef['when']): FieldDef => ({ k, t: 'number', label, min: 0, max, step: 1, unit: 'мм', when });
const dropRunning: FieldDef = { k: 'dropRunning', t: 'check', label: 'Убрать колонтитулы и номера страниц' };
const pictures: FieldDef = { k: 'pictures', t: 'check', label: 'Перенести картинки' };

/** Человек пишет имя без расширения, файлу оно нужно */
const pdfName = (s: unknown) => (String(s ?? '').trim() ? `${String(s).trim().replace(/\.pdf$/i, '')}.pdf` : undefined);

/** Обычный инструмент: операция движка на каждый файл */
const op = <K extends OpName>(fn: K, shape: (o: Opts) => unknown = (o) => o) => async (files: PdfFile[], o: Opts, ctx: ToolCtx) =>
  (await call(fn, [files[0], shape(o)] as unknown as OpArgs<K>, { signal: ctx.signal, onProgress: ctx.progress })) as OutFile[];
/** Операция над всеми файлами сразу */
const together = <K extends OpName>(fn: K, shape: (o: Opts) => unknown = (o) => o) => async (files: PdfFile[], o: Opts, ctx: ToolCtx) =>
  (await call(fn, [files, shape(o)] as unknown as OpArgs<K>, { signal: ctx.signal, onProgress: ctx.progress })) as OutFile[];

const bytesOf = (v: FileValue | undefined, what: string) => {
  if (!v?.bytes?.length) throw new UserError(what);
  return v.bytes;
};

/** Подписать, а если просили, заверить время подписи у сервера */
const signing: Tool['run'] = async (files, o, ctx) => {
  const out = await op('sign', (o) => ({ ...o, pfx: bytesOf(o.pfx, t('Выберите файл сертификата. Его можно создать в разделе «Создать сертификат».')), image: o.visible === 'image' ? bytesOf(o.image, t('Выберите картинку подписи')) : undefined, reason: o.reason || undefined, location: o.location || undefined }))(files, o, ctx);
  if (!o.time || !desktop) return out;
  return Promise.all(out.map(async (f) => {
    const query = await call('timeQuery', [f.bytes], { signal: ctx.signal });
    const { bytes, by } = await call('putTime', [f.bytes, query, await desktop!.stampTime(String(o.clock).trim(), query)], { signal: ctx.signal });
    return { ...f, bytes, note: t`метка времени: ${by}` };
  }));
};

const PDF: Tool['takes'] = ['pdf'];
const IMAGE: Tool['takes'] = ['image'];
const ANY: Tool['takes'] = ['pdf', 'image', 'office', 'text', 'data'];

/** Рамки у каждой картинки свои, поэтому помним их по файлу */
export const areaKey = (f: PdfFile) => `${f.name}:${f.bytes.length}`;
const camera: FieldDef = { k: 'exif', t: 'check', label: 'Оставить дату, место и модель камеры', hint: 'Без галочки эти сведения из файла уходят' };

export const TOOLS: Tool[] = texts([
  /* ---------- Страницы ---------- */
  {
    id: 'merge', title: 'Объединить', group: 'pages', takes: ANY, mode: 'all', min: 2, action: 'Объединить', pipe: false,
    lead: 'Складывает файлы в один PDF: документы, картинки, таблицы вперемешку. Порядок меняется перетаскиванием листов или в меню файла.', words: 'склеить соединить собрать слить сшить merge join',
    fields: [
      { k: 'name', t: 'text', label: 'Имя нового файла', placeholder: 'Объединённый документ' },
      { k: 'bookmarks', t: 'check', label: 'Добавить закладку на каждый файл' },
      { k: 'padOdd', t: 'check', label: 'Начинать каждый файл с нечётной страницы', hint: 'Нужно для печати с двух сторон' },
    ],
    defaults: { name: '', bookmarks: true, padOdd: false }, 
    run: async (files, o, ctx) => {
      const { allToPdf } = await import('@/services/any-to-pdf');
      const ready = await allToPdf(files, { ...ctx, progress: (v, l) => ctx.progress(v * 0.8, l) });
      const [r] = await call('merge', [ready, { ...o, name: pdfName(o.name) } as never], { signal: ctx.signal, onProgress: (v) => ctx.progress(0.8 + v * 0.2) });
      return [{ ...r, warn: ready.flatMap((x, i) => (x.warn ? colon(quoted(files[i].name), x.warn) : [])).join('; ') || undefined }];
    },
  },
  {
    id: 'split', title: 'Разделить', group: 'pages', takes: PDF, mode: 'each', action: 'Разделить',
    lead: 'Режет документ на несколько файлов: по страницам, главам, размеру или по слову на странице.', words: 'разрезать разбить split нарезать главы',
    fields: [
      { k: 'mode', t: 'select', label: 'Как резать', options: [['every', 'По числу страниц'], ['ranges', 'По указанным страницам'], ['bookmarks', 'По закладкам верхнего уровня'], ['size', 'По размеру файла'], ['text', 'Там, где встречается текст'], ['blank', 'По пустым страницам'], ['parity', 'Чётные и нечётные отдельно']] },
      { k: 'every', t: 'number', label: 'Страниц в каждом файле', min: 1, max: 9999, when: (o) => o.mode === 'every' },
      { k: 'ranges', t: 'text', label: 'Какие страницы в какой файл', placeholder: '1-3, 4-6, 7-', hint: 'Каждая часть через запятую станет отдельным файлом', when: (o) => o.mode === 'ranges' },
      { k: 'sizeMb', t: 'number', label: 'Не больше', min: 0.1, max: 500, step: 0.5, unit: 'МБ', when: (o) => o.mode === 'size' },
      { k: 'text', t: 'text', label: 'Текст на первой странице каждой части', placeholder: 'Счёт на оплату', when: (o) => o.mode === 'text' },
    ],
    defaults: { mode: 'every', every: 1, ranges: '', sizeMb: 5, text: '' }, run: op('split'),
  },
  {
    id: 'extract', title: 'Извлечь страницы', group: 'pages', takes: PDF, mode: 'each', action: 'Извлечь', pipe: true,
    lead: 'Сохраняет выбранные страницы в новый файл.', words: 'вытащить достать сохранить выбранные extract',
    fields: [{ k: 'pages', t: 'pages', label: 'Какие страницы' }, { k: 'separate', t: 'check', label: 'Каждую страницу в отдельный файл' }],
    defaults: { pages: '1', separate: false }, run: op('extractPages'),
  },
  {
    id: 'delete-pages', title: 'Удалить страницы', group: 'pages', takes: PDF, mode: 'each', action: 'Удалить', pipe: true,
    lead: 'Убирает лишние страницы, остальное не меняется.', words: 'убрать стереть выкинуть delete remove',
    fields: [{ k: 'pages', t: 'pages', label: 'Какие страницы удалить' }],
    defaults: { pages: '' }, run: op('deletePages'),
  },
  {
    id: 'rotate', title: 'Повернуть', group: 'pages', takes: PDF, mode: 'each', action: 'Повернуть', pipe: true, preview: 'page',
    lead: 'Поворачивает страницы и запоминает поворот в файле.', words: 'развернуть перевернуть rotate альбомная книжная',
    fields: [
      { k: 'angle', t: 'seg', label: 'Куда||повернуть', options: [['90', 'Вправо'], ['180', 'Вверх ногами'], ['270', 'Влево']] },
      { k: 'only', t: 'select', label: 'Какие листы', options: [['all', 'Все'], ['landscape', 'Только альбомные'], ['portrait', 'Только книжные']] },
      pages,
    ],
    defaults: { angle: '90', only: 'all', pages: '' }, run: op('rotatePages', (o) => ({ ...o, angle: +o.angle })),
  },
  {
    id: 'order', title: 'Поменять порядок', group: 'pages', takes: PDF, mode: 'each', action: 'Переставить', pipe: true,
    lead: 'Обратный порядок, свой список, нечётные вперёд или копии страниц.', words: 'переставить сортировать обратный reverse дублировать копии',
    fields: [
      { k: 'mode', t: 'select', label: 'Порядок', options: [['reverse', 'Обратный'], ['custom', 'Свой список'], ['odd-even', 'Сначала нечётные, потом чётные'], ['repeat', 'Повторить каждую страницу']] },
      { k: 'order', t: 'text', label: 'Страницы по порядку', placeholder: '3, 1, 2, 5-', when: (o) => o.mode === 'custom' },
      { k: 'times', t: 'number', label: 'Сколько раз', min: 2, max: 100, when: (o) => o.mode === 'repeat' },
      { k: '_', t: 'note', text: 'Перетаскивать страницы удобнее в разделе «Страницы».' },
    ],
    defaults: { mode: 'reverse', order: '', times: 2 }, run: op('reorder'),
  },
  {
    id: 'interleave', title: 'Перемешать через одну', group: 'pages', takes: PDF, mode: 'all', min: 2, action: 'Перемешать',
    lead: 'Собирает двусторонний скан: нечётные страницы из первого файла, чётные из второго.', words: 'чередовать двусторонний сканер лицевая оборотная interleave zip',
    fields: [{ k: 'name', t: 'text', label: 'Имя нового файла', placeholder: 'Собранный скан' }, { k: 'reverseSecond', t: 'check', label: 'Второй файл идёт с конца', hint: 'Так бывает, когда пачку переворачивают целиком' }],
    defaults: { name: '', reverseSecond: true }, run: together('interleave', (o) => ({ ...o, name: pdfName(o.name) })),
  },
  {
    id: 'insert-blank', title: 'Вставить пустые страницы', group: 'pages', takes: PDF, mode: 'each', action: 'Вставить', pipe: true,
    lead: 'Добавляет чистые листы в начало, в конец или между страницами.', words: 'чистый лист белая страница добавить blank',
    fields: [
      { k: 'where', t: 'select', label: 'Куда', options: [['end', 'В конец'], ['start', 'В начало'], ['every', 'Через каждые несколько страниц'], ['after', 'После указанных страниц']] },
      { k: 'every', t: 'number', label: 'Через сколько страниц', min: 1, max: 999, when: (o) => o.where === 'every' },
      { k: 'pages', t: 'pages', label: 'После каких страниц', when: (o) => o.where === 'after' },
      { k: 'count', t: 'number', label: 'Сколько листов', min: 1, max: 200 },
    ],
    defaults: { where: 'end', every: 1, pages: '', count: 1 }, run: op('insertBlank'),
  },
  {
    id: 'nup', title: 'Несколько на листе', group: 'pages', takes: PDF, mode: 'each', action: 'Разложить', pipe: true, preview: 'sheets',
    lead: 'Раскладывает по 2, 4, 6 и больше страниц на один лист.', words: 'n-up раздатка экономия бумаги шпаргалка 2 на 1 4 на 1',
    fields: [
      { k: 'perSheet', t: 'select', label: 'Страниц на листе', options: [['2', '2'], ['3', '3'], ['4', '4'], ['6', '6'], ['8', '8'], ['9', '9'], ['12', '12'], ['16', '16']] },
      { k: 'paper', t: 'paper', label: 'Бумага' },
      { k: 'orientation', t: 'seg', label: 'Ориентация', options: ORIENT },
      { k: 'order', t: 'seg', label: 'Порядок', options: [['rows', 'Строками'], ['columns', 'Столбцами']] },
      mmField('margin', 'Поля', 50), mmField('gap', 'Промежуток', 50),
      { k: 'border', t: 'check', label: 'Обвести страницы рамкой' },
    ],
    defaults: { perSheet: '4', paper: 'A4', orientation: 'auto', order: 'rows', margin: 8, gap: 5, border: true }, run: op('nup', (o) => ({ ...o, perSheet: +o.perSheet })),
  },
  {
    id: 'booklet', title: 'Брошюра', group: 'pages', takes: PDF, mode: 'each', action: 'Собрать брошюру', pipe: true, preview: 'sheets',
    lead: 'Переставляет страницы так, чтобы после печати с двух сторон листы сложились в книжку.', words: 'буклет книжка печать пополам booklet скрепка',
    fields: [{ k: 'paper', t: 'paper', label: 'Бумага' }, mmField('margin', 'Поля', 40), mmField('gutter', 'Отступ от сгиба', 40), { k: 'rtl', t: 'check', label: 'Книга листается справа налево' }],
    defaults: { paper: 'A4', margin: 5, gutter: 5, rtl: false }, run: op('booklet'),
  },
  {
    id: 'poster', title: 'Плакат из листов', group: 'pages', takes: PDF, mode: 'each', action: 'Разрезать на листы', pipe: true, preview: 'sheets',
    lead: 'Увеличивает страницу и режет её на листы, которые можно склеить.', words: 'постер увеличить a3 a2 a1 тайлы склеить чертёж',
    fields: [{ k: 'cols', t: 'number', label: 'Листов в ширину', min: 1, max: 10 }, { k: 'rows', t: 'number', label: 'Листов в высоту', min: 1, max: 10 }, { k: 'paper', t: 'paper', label: 'Бумага' }, mmField('overlap', 'Нахлёст для склейки', 40), { k: 'marks', t: 'check', label: 'Метки для обрезки' }],
    defaults: { cols: 2, rows: 2, paper: 'A4', overlap: 10, marks: true }, run: op('poster'),
  },
  {
    id: 'split-spreads', title: 'Разрезать развороты', group: 'pages', takes: PDF, mode: 'each', action: 'Разрезать', pipe: true, preview: 'sheets',
    lead: 'Делит скан книжного разворота на две отдельные страницы.', words: 'пополам книга скан половина разворот',
    fields: [
      { k: 'direction', t: 'seg', label: 'Как резать', options: [['vertical', 'Сверху вниз'], ['horizontal', 'Поперёк']] },
      mmField('overlap', 'Захватить от соседней половины', 40),
      { k: 'skipPortrait', t: 'check', label: 'Не резать обложку и книжные страницы' }, { k: 'rtl', t: 'check', label: 'Сначала правая половина' },
    ],
    defaults: { direction: 'vertical', overlap: 0, skipPortrait: true, rtl: false }, run: op('splitSpreads'),
  },
  {
    id: 'crop', title: 'Обрезать поля', group: 'pages', takes: PDF, mode: 'each', action: 'Обрезать', pipe: true, preview: 'page', pick: 'area',
    lead: 'Обрезает страницу по содержимому, по размерам или по рамке, которую вы нарисуете.', words: 'кадрировать кроп поля crop trim',
    fields: [
      { k: 'mode', t: 'seg', label: 'Как обрезать', options: [['auto', 'По содержимому'], ['area', 'Рамкой'], ['manual', 'Размерами']] },
      { k: 'pad', t: 'number', label: 'Оставить вокруг содержимого', min: 0, max: 60, unit: 'мм', when: (o) => o.mode === 'auto' },
      { k: 'same', t: 'check', label: 'Одинаково на всех страницах', when: (o) => o.mode === 'auto' },
      { k: '_a', t: 'note', text: 'Нарисуйте рамку прямо на странице.', when: (o) => o.mode === 'area' },
      mmField('top', 'Сверху', 300, (o) => o.mode === 'manual'), mmField('bottom', 'Снизу', 300, (o) => o.mode === 'manual'), mmField('left', 'Слева', 300, (o) => o.mode === 'manual'), mmField('right', 'Справа', 300, (o) => o.mode === 'manual'),
      { k: 'erase', t: 'check', label: 'Стереть то, что за рамкой', hint: 'Иначе обрезанное останется в файле невидимым' }, pages,
    ],
    defaults: { mode: 'auto', pad: 5, same: true, top: 10, right: 10, bottom: 10, left: 10, erase: false, pages: '' },
    run: op('crop', (o) => { if (o.mode === 'area' && !o.area) throw new UserError(t('Нарисуйте рамку на странице: всё, что за ней, будет обрезано')); return o; }),
  },
  {
    id: 'resize', title: 'Изменить формат', group: 'pages', takes: PDF, mode: 'each', action: 'Изменить формат', pipe: true, preview: 'page',
    lead: 'Приводит страницы к одному размеру бумаги.', words: 'a4 a3 размер листа масштаб привести',
    fields: [
      { k: 'paper', t: 'paper', label: 'Формат||бумаги', extra: [['custom', 'Свой размер']] },
      mmField('width', 'Ширина', 5000, (o) => o.paper === 'custom'), mmField('height', 'Высота', 5000, (o) => o.paper === 'custom'),
      { k: 'orientation', t: 'seg', label: 'Ориентация', options: ORIENT, when: (o) => o.paper !== 'custom' },
      { k: 'fit', t: 'select', label: 'Содержимое', options: [['fit', 'Вписать целиком'], ['fill', 'Заполнить лист, лишнее срезать'], ['none', 'Не менять масштаб']] }, pages,
    ],
    defaults: { paper: 'A4', width: 210, height: 297, orientation: 'auto', fit: 'fit', pages: '' }, run: op('resize'),
  },
  {
    id: 'margins', title: 'Добавить поля', group: 'pages', takes: PDF, mode: 'each', action: 'Добавить поля', pipe: true, preview: 'page',
    lead: 'Добавляет место по краям: под дырокол, переплёт или заметки.', words: 'отступы переплёт дырокол margin',
    fields: [
      mmField('top', 'Сверху'), mmField('bottom', 'Снизу'), mmField('left', 'Слева'), mmField('right', 'Справа'),
      { k: 'mirror', t: 'check', label: 'Зеркально на чётных страницах' }, { k: 'keepSize', t: 'check', label: 'Не менять размер листа', hint: 'Содержимое уменьшится, чтобы освободить поля' }, pages,
    ],
    defaults: { top: 0, right: 0, bottom: 0, left: 20, mirror: false, keepSize: true, pages: '' }, run: op('addMargins'),
  },
  {
    id: 'long-page', title: 'Склеить в одну ленту', group: 'pages', takes: PDF, mode: 'each', action: 'Склеить', pipe: true, preview: 'sheets',
    lead: 'Соединяет все страницы в одну длинную, без разрывов.', words: 'длинная страница лента свиток скролл',
    fields: [{ k: 'direction', t: 'seg', label: 'Направление', options: [['vertical', 'Вниз'], ['horizontal', 'Вправо']] }, mmField('gap', 'Промежуток', 50), { k: 'background', t: 'color', label: 'Цвет промежутков', colors: ['#ffffff', '#e6ebe9', '#1b2320'] }],
    defaults: { direction: 'vertical', gap: 0, background: '#ffffff' }, run: op('longPage'),
  },
  {
    id: 'remove-blank', title: 'Убрать пустые страницы', group: 'pages', takes: PDF, mode: 'each', action: 'Убрать пустые', pipe: true,
    lead: 'Находит чистые листы, даже со следами сканера, и удаляет их.', words: 'белые чистые листы удалить пустое',
    fields: [{ k: 'sensitivity', t: 'slider', label: 'Сколько грязи считать пустым листом', min: 0, max: 7, step: 1, show: (v) => (v < 2 ? t('почти никакой') : v < 5 ? t('немного') : t('заметную')) }],
    defaults: { sensitivity: 3 }, run: op('removeBlank'),
  },
  {
    id: 'remove-duplicates', title: 'Убрать повторы', group: 'pages', takes: PDF, mode: 'each', action: 'Убрать повторы', pipe: true,
    lead: 'Сравнивает страницы на вид и оставляет по одной из одинаковых.', words: 'дубли одинаковые копии duplicate',
    fields: [{ k: 'tolerance', t: 'slider', label: 'Насколько похожи', min: 0.5, max: 8, step: 0.5, show: (v) => (v < 2 ? t('одинаковые') : v < 5 ? t('очень похожие') : t('похожие')) }],
    defaults: { tolerance: 1 }, run: op('removeDuplicates'),
  },
  {
    id: 'deskew', title: 'Выровнять скан', group: 'pages', takes: PDF, mode: 'each', action: 'Выровнять||скан', pipe: true, preview: 'page',
    lead: 'Находит наклон строк и ставит страницу ровно.', words: 'наклон криво перекос deskew скан поправить',
    fields: [pages], defaults: { pages: '' }, run: op('deskew'),
  },

  /* ---------- Оформление ---------- */
  {
    id: 'watermark', title: 'Водяной знак', group: 'edit', takes: PDF, mode: 'each', action: 'Добавить знак', pipe: true, preview: 'page',
    lead: 'Кладёт текст или картинку поверх страниц: один раз или сеткой.', words: 'watermark копия образец логотип черновик конфиденциально',
    fields: [
      { k: 'kind', t: 'seg', label: 'Что поставить', options: [['text', 'Текст'], ['image', 'Картинку']] },
      { k: 'text', t: 'area', label: 'Текст', rows: 2, when: (o) => o.kind === 'text' },
      { k: 'image', t: 'asset', label: 'Картинка', types: ['image', 'stamp', 'clip', 'signature'], when: (o) => o.kind === 'image' },
      { ...font, when: (o) => o.kind === 'text' }, { k: 'bold', t: 'check', label: 'Жирный', when: (o) => o.kind === 'text' }, { k: 'color', t: 'color', label: 'Цвет', when: (o) => o.kind === 'text' },
      { k: 'layout', t: 'seg', label: 'Расположение', options: [['one', 'Один'], ['tile', 'Сеткой']] },
      { ...anchor, when: (o) => o.layout === 'one' },
      { k: 'size', t: 'slider', label: 'Ширина', min: 0.05, max: 1.2, step: 0.01, show: (v) => t`${Math.round(v * 100)}% страницы` },
      { k: 'gap', t: 'slider', label: 'Расстояние', min: 0.02, max: 0.5, step: 0.01, show: (v) => `${Math.round(v * 100)}%`, when: (o) => o.layout === 'tile' },
      { k: 'angle', t: 'slider', label: 'Наклон', min: -90, max: 90, step: 1, show: (v) => `${v}°` }, opacity, blend,
      { k: 'under', t: 'check', label: 'Под текстом страницы' }, pages,
    ],
    defaults: { kind: 'text', text: 'ОБРАЗЕЦ', font: 'arial', bold: true, color: '#bf3420', layout: 'one', anchor: 'mc', size: 0.7, gap: 0.12, angle: -40, opacity: 0.25, blend: 'multiply', under: false, pages: '' },
    run: op('watermark', (o) => ({ ...o, image: o.kind === 'image' ? bytesOf(o.image, t('Выберите картинку для водяного знака')) : undefined })),
  },
  {
    id: 'page-numbers', title: 'Номера страниц', group: 'edit', takes: PDF, mode: 'each', action: 'Пронумеровать', pipe: true, preview: 'page',
    lead: 'Ставит номера в любом углу, с любого числа и в любом виде.', words: 'нумерация колонцифра пронумеровать листы',
    fields: [
      { k: 'template', t: 'template', label: 'Вид номера', tokens: PAGE_TOKENS }, anchor, { k: 'start', t: 'number', label: 'Начать с числа', min: 0, max: 99999 },
      font, { k: 'size', t: 'number', label: 'Кегль', min: 5, max: 72, unit: 'пт' }, { k: 'bold', t: 'check', label: 'Жирный' }, { k: 'color', t: 'color', label: 'Цвет' }, mmField('margin', 'Отступ от края', 60),
      { k: 'mirror', t: 'check', label: 'Менять сторону на чётных страницах', when: (o) => !String(o.anchor).endsWith('c') }, { k: 'plate', t: 'check', label: 'Белая подложка под номером' }, pages,
    ],
    defaults: { template: '{стр}', anchor: 'bc', start: 1, font: 'arial', size: 11, bold: false, color: '#1b2320', margin: 10, mirror: false, plate: false, pages: '' }, run: op('pageNumbers'),
  },
  {
    id: 'bates', title: 'Сквозная нумерация', group: 'edit', takes: PDF, mode: 'all', action: 'Пронумеровать',
    lead: 'Продолжает счёт из файла в файл: удобно для дел, архивов и приложений.', words: 'бейтс bates дело том лист архив юрист',
    fields: [
      { k: 'template', t: 'template', label: 'Вид номера', tokens: [['{стр:6}', '000001'], ['{стр}', 'номер'], ['{всего}', 'всего'], ['{файл}', 'имя файла'], ['{дата}', 'дата']] }, { k: 'start', t: 'number', label: 'Начать с числа', min: 0, max: 9999999 }, anchor, font,
      { k: 'size', t: 'number', label: 'Кегль', min: 5, max: 72, unit: 'пт' }, { k: 'color', t: 'color', label: 'Цвет' }, mmField('margin', 'Отступ от края', 60), { k: 'plate', t: 'check', label: 'Белая подложка под номером' },
    ],
    defaults: { template: 'Лист {стр:4}', start: 1, anchor: 'br', font: 'arial', size: 10, color: '#1b2320', margin: 8, plate: true, mirror: false }, run: together('bates'),
  },
  {
    id: 'header-footer', title: 'Колонтитулы', group: 'edit', takes: PDF, mode: 'each', action: 'Добавить', pipe: true, preview: 'page',
    lead: 'Пишет название, дату и номер в шести местах: сверху и снизу.', words: 'верхний нижний колонтитул шапка подвал header footer',
    fields: [
      ...([['tl', 'Сверху слева'], ['tc', 'Сверху по центру'], ['tr', 'Сверху справа'], ['bl', 'Снизу слева'], ['bc', 'Снизу по центру'], ['br', 'Снизу справа']] as const).map(([k, label]): FieldDef => ({ k, t: 'template', label, tokens: PAGE_TOKENS })),
      font, { k: 'size', t: 'number', label: 'Кегль', min: 5, max: 40, unit: 'пт' }, { k: 'color', t: 'color', label: 'Цвет' }, mmField('margin', 'Отступ от края', 60), { k: 'line', t: 'check', label: 'Отделить линией' }, pages,
    ],
    defaults: { tl: '{файл}', tc: '', tr: '{дата}', bl: '', bc: 'Страница {стр} из {всего}', br: '', font: 'arial', size: 9, color: '#4a5551', margin: 10, line: true, pages: '' }, run: op('headerFooter'),
  },
  {
    id: 'background', title: 'Фон', group: 'edit', takes: PDF, mode: 'each', action: 'Добавить фон', pipe: true, preview: 'page',
    lead: 'Заливает страницы цветом или подкладывает картинку, например бланк.', words: 'подложка бланк цвет страницы заливка',
    fields: [
      { k: 'kind', t: 'seg', label: 'Чем', options: [['color', 'Цвет'], ['image', 'Картинка']] }, { k: 'color', t: 'color', label: 'Цвет', colors: ['#fff8e1', '#eef4ff', '#f0f7f2', '#fdeef0', '#f4f4f4'], when: (o) => o.kind === 'color' },
      { k: 'image', t: 'asset', label: 'Картинка', types: ['image', 'clip'], when: (o) => o.kind === 'image' }, { k: 'fit', t: 'select', label: 'Размер', options: [['cover', 'Заполнить страницу'], ['contain', 'Вписать целиком'], ['stretch', 'Растянуть']], when: (o) => o.kind === 'image' }, opacity,
      { k: 'mode', t: 'seg', label: 'Куда класть', options: [['under', 'Под содержимое'], ['multiply', 'Поверх, умножением']], hint: 'У сканов страница непрозрачная: для них выбирайте «поверх»' }, pages,
    ],
    defaults: { kind: 'color', color: '#fff8e1', fit: 'cover', opacity: 1, mode: 'under', pages: '' }, run: op('background', (o) => ({ ...o, image: o.kind === 'image' ? bytesOf(o.image, t('Выберите картинку для фона')) : undefined })),
  },
  {
    id: 'overlay', title: 'Наложить PDF на PDF', group: 'edit', takes: PDF, mode: 'each', action: 'Наложить', pipe: true, preview: 'page',
    lead: 'Кладёт страницы одного файла на страницы другого: бланк, подпись, правки на кальке.', words: 'слой калька бланк overlay underlay фирменный',
    fields: [
      { k: 'layer', t: 'file', label: 'Файл, который ляжет сверху', accept: '.pdf' }, { k: 'mode', t: 'seg', label: 'Куда', options: [['over', 'Поверх'], ['under', 'Под содержимое']] }, blend, opacity,
      { k: 'repeat', t: 'select', label: 'Если страниц в нём меньше', options: [['last', 'Повторять последнюю'], ['loop', 'Повторять по кругу'], ['first', 'Везде первая'], ['stop', 'Остановиться']] },
      { k: 'fit', t: 'select', label: 'Размер', options: [['fit', 'Вписать'], ['stretch', 'Растянуть по странице'], ['none', 'Как есть']] }, pages,
    ],
    defaults: { mode: 'over', blend: 'multiply', opacity: 1, repeat: 'last', fit: 'fit', pages: '' }, run: op('overlay', (o) => ({ ...o, layer: { name: o.layer?.name ?? '', bytes: bytesOf(o.layer, t('Выберите PDF, который ляжет сверху')), password: o.layer?.password } })),
  },
  {
    id: 'stamp', title: 'Печать и подпись', group: 'edit', takes: PDF, mode: 'each', action: 'Поставить', pipe: true, preview: 'page', pick: 'spot',
    lead: 'Ставит вашу печать или подпись сразу на много файлов: в точку, в угол или рядом со словом «М.П.».', words: 'штамп факсимиле оттиск мп поставить печать подписать stamp',
    fields: [
      { k: 'image', t: 'asset', label: 'Печать или подпись', types: ['stamp', 'signature', 'clip', 'image'] }, { k: 'where', t: 'seg', label: 'Куда', options: [['anchor', 'В угол'], ['spot', 'В точку'], ['near', 'К тексту']] },
      { ...anchor, when: (o) => o.where === 'anchor' }, mmField('margin', 'Отступ от края', 150, (o) => o.where === 'anchor'), { k: '_s', t: 'note', text: 'Нажмите на страницу, туда и встанет печать.', when: (o) => o.where === 'spot' },
      { k: 'near', t: 'text', label: 'Рядом с каким текстом', placeholder: 'М.П.', when: (o) => o.where === 'near' }, { k: 'width', t: 'number', label: 'Ширина', min: 5, max: 200, unit: 'мм' },
      { k: 'angle', t: 'slider', label: 'Поворот', min: -180, max: 180, step: 1, show: (v) => `${v}°` }, { k: 'jitter', t: 'slider', label: 'Неровность руки', min: 0, max: 1, step: 0.1, show: (v) => (v ? `${Math.round(v * 100)}%` : t('нет||неровности')), hint: 'На каждом листе чуть другой угол и место' }, opacity, blend, pages,
    ],
    defaults: { where: 'anchor', anchor: 'br', margin: 25, near: 'М.П.', width: 40, angle: 0, jitter: 0.4, opacity: 0.95, blend: 'multiply', pages: 'последняя' },
    run: op('stamp', (o): StampOptions => {
      if (o.where === 'spot' && !o.spot) throw new UserError(t('Нажмите на страницу, чтобы указать место'));
      return { ...o, image: bytesOf(o.image, t('Выберите печать или подпись')), near: o.where === 'near' ? o.near : undefined, spot: o.where === 'spot' ? o.spot : undefined } as unknown as StampOptions;
    }),
  },
  {
    id: 'colors', title: 'Цвета страниц', group: 'edit', takes: PDF, mode: 'each', action: 'Перекрасить', pipe: true, preview: 'page',
    lead: 'Делает документ серым, чёрно-белым, тёмным для чтения ночью или темнее для печати.', words: 'чёрно-белый серый инверсия ночной режим тонировать бледный grayscale',
    fields: [
      { k: 'mode', t: 'select', label: 'Что сделать', options: [['gray', 'Оттенки серого'], ['bw', 'Чёрное на белом'], ['invert', 'Негатив для чтения в темноте'], ['tint', 'Окрасить'], ['darken', 'Сделать бледный текст темнее']] },
      { k: 'tint', t: 'color', label: 'Цвет', colors: ['#f4e4c1', '#cfe3ff', '#d4ecd9', '#2b3fa8'], when: (o) => o.mode === 'tint' }, { k: 'strength', t: 'slider', label: 'Сила', min: 0.1, max: 1, step: 0.05, show: (v) => `${Math.round(v * 100)}%`, when: (o) => ['tint', 'darken'].includes(o.mode) },
      { k: 'dpi', t: 'number', label: 'Чёткость', min: 72, max: 600, unit: 'dpi', when: (o) => o.mode === 'bw' }, pages,
    ],
    defaults: { mode: 'gray', tint: '#f4e4c1', strength: 0.6, dpi: 200, pages: '' }, run: op('colors'),
  },
  {
    id: 'scan-effect', title: 'Сделать как скан', group: 'edit', takes: PDF, mode: 'each', action: 'Сделать скан', pipe: true, preview: 'page',
    lead: 'Добавляет лёгкий наклон, шум и серый тон, будто документ распечатали и отсканировали.', words: 'сканер имитация эффект скана распечатка',
    fields: [
      { k: 'tilt', t: 'slider', label: 'Наклон', min: 0, max: 2, step: 0.1, show: (v) => t`до ${num(v)}°` }, { k: 'noise', t: 'slider', label: 'Шум', min: 0, max: 1, step: 0.05, show: (v) => `${Math.round(v * 100)}%` },
      { k: 'grayScan', t: 'check', label: 'Чёрно-белый сканер' }, { k: 'dpi', t: 'number', label: 'Чёткость', min: 72, max: 300, unit: 'dpi' }, { k: 'keepText', t: 'check', label: 'Оставить поиск по тексту' }, pages,
    ],
    defaults: { tilt: 0.6, noise: 0.35, grayScan: true, dpi: 150, keepText: false, pages: '' }, run: op('rasterize', (o) => ({ ...o, look: 'scan', quality: 0.75 })),
  },
  {
    id: 'flatten', title: 'Впечатать поля и пометки', group: 'edit', takes: PDF, mode: 'each', action: 'Впечатать', pipe: true,
    lead: 'Превращает заполненные поля, подписи и комментарии в обычную часть страницы: их уже не сдвинуть.', words: 'flatten сплющить зафиксировать аннотации поля',
    fields: [], defaults: {}, run: op('flatten'),
  },
  {
    id: 'layers', title: 'Слои', group: 'edit', takes: PDF, mode: 'each', action: 'Применить', pipe: true, preview: 'page',
    lead: 'Показывает и прячет слои чертежа, карты или макета, а ненужные удаляет из файла.', words: 'слой чертёж автокад autocad illustrator видимость скрыть показать ocg layers',
    fields: [{ k: 'show', t: 'layers', label: 'Что видно' }, { k: 'burn', t: 'check', label: 'Удалить скрытые из файла', hint: 'Видимые станут обычным рисунком, и переключить их потом не получится' }],
    defaults: { show: {}, burn: false }, run: op('setLayers'),
  },
  {
    id: 'remove-annotations', title: 'Удалить пометки', group: 'edit', takes: PDF, mode: 'each', action: 'Удалить', pipe: true,
    lead: 'Убирает комментарии, выделения, ссылки и поля.', words: 'комментарии выделения заметки аннотации очистить',
    fields: [{ k: 'comments', t: 'check', label: 'Комментарии и выделения' }, { k: 'links', t: 'check', label: 'Ссылки' }, { k: 'forms', t: 'check', label: 'Поля для заполнения' }],
    defaults: { comments: true, links: false, forms: false }, run: op('removeAnnotations'),
  },
  {
    id: 'strip-content', title: 'Удалить картинки или текст', group: 'edit', takes: PDF, mode: 'each', action: 'Удалить', pipe: true, preview: 'page',
    lead: 'Оставляет на страницах только нужное: без картинок, без текста или без линий.', words: 'убрать изображения графику линии экономия краски',
    fields: [{ k: 'what', t: 'seg', label: 'Что убрать', options: [['images', 'Картинки'], ['text', 'Текст'], ['graphics', 'Линии и заливки']] }, pages],
    defaults: { what: 'images', pages: '' }, run: op('stripContent'),
  },
  {
    id: 'find-replace', title: 'Найти и заменить', group: 'edit', takes: PDF, mode: 'each', action: 'Заменить', pipe: true, preview: 'page',
    lead: 'Меняет текст прямо в PDF: новое слово встаёт на место старого, а строка подвигается под него.', words: 'замена текста исправить слово replace опечатка',
    fields: [{ k: 'find', t: 'text', label: 'Найти' }, { k: 'replace', t: 'text', label: 'Заменить на', placeholder: 'Пусто: просто удалить' }, { k: 'matchCase', t: 'check', label: 'Различать большие и маленькие буквы' }, { k: 'wholeWord', t: 'check', label: 'Только слово целиком' }, pages],
    defaults: { find: '', replace: '', matchCase: false, wholeWord: false, pages: '' }, run: op('findReplace'),
  },
  {
    id: 'bookmarks', title: 'Закладки', group: 'edit', takes: PDF, mode: 'each', action: 'Записать закладки', pipe: true,
    lead: 'Создаёт закладки по заголовкам документа или по вашему списку.', words: 'оглавление содержание bookmarks outline навигация',
    fields: [
      { k: 'mode', t: 'select', label: 'Откуда взять', options: [['auto', 'Найти заголовки в документе'], ['manual', 'Ввести списком'], ['clear', 'Удалить все закладки']] },
      { k: 'text', t: 'area', label: 'Список закладок', rows: 8, placeholder: 'Введение ... 1\nГлава первая ... 5\n  Раздел 1.1 ... 6', hint: 'Название и номер страницы на строке. Два пробела в начале — вложенная закладка.', when: (o) => o.mode === 'manual' },
    ],
    defaults: { mode: 'auto', text: '' }, run: op('bookmarks'),
  },
  {
    id: 'toc', title: 'Страница с содержанием', group: 'edit', takes: PDF, mode: 'each', action: 'Добавить содержание', pipe: true,
    lead: 'Собирает содержание из закладок или заголовков и вставляет его в начало. Строки — рабочие ссылки.', words: 'оглавление содержание table of contents',
    fields: [{ k: 'title', t: 'text', label: 'Заголовок' }, font, { k: 'size', t: 'number', label: 'Кегль', min: 7, max: 24, unit: 'пт' }, { k: 'numbering', t: 'select', label: 'Номера страниц', options: [['shift', 'С учётом новой страницы'], ['keep', 'Как было до вставки']] }],
    defaults: { title: 'Содержание', font: 'arial', size: 11, numbering: 'shift' }, run: op('tocPage'),
  },
  {
    id: 'links', title: 'Ссылки', group: 'edit', takes: PDF, mode: 'each', action: 'Готово',
    lead: 'Делает адреса сайтов и почты нажимаемыми, убирает ссылки или собирает их в таблицу.', words: 'гиперссылки url адреса кликабельные links',
    fields: [{ k: 'mode', t: 'select', label: 'Что сделать', options: [['detect', 'Найти адреса и сделать ссылками'], ['remove', 'Убрать все ссылки'], ['list', 'Собрать ссылки в таблицу']] }],
    defaults: { mode: 'detect' }, run: op('links'),
  },
  {
    id: 'metadata', title: 'Свойства файла', group: 'edit', takes: PDF, mode: 'each', action: 'Записать свойства', pipe: true,
    lead: 'Название, автор, тема, ключевые слова и то, как файл откроется.', words: 'метаданные автор название metadata title полноэкранный',
    fields: [
      { k: 'title', t: 'text', label: 'Название||документа' }, { k: 'author', t: 'text', label: 'Автор' }, { k: 'subject', t: 'text', label: 'Тема||документа' }, { k: 'keywords', t: 'text', label: 'Ключевые слова', placeholder: 'через запятую' },
      { k: 'openWith', t: 'select', label: 'Открывать', options: [['keep', 'Как сейчас'], ['fit', 'Страница целиком'], ['width', 'По ширине||окна'], ['two', 'По две страницы'], ['fullscreen', 'На весь экран']] },
      { k: 'clear', t: 'check', label: 'Стереть все свойства' },
    ],
    defaults: { title: '', author: '', subject: '', keywords: '', openWith: 'keep', clear: false },
    run: op('setMeta', ({ title, author, subject, keywords, ...o }) => ({ ...o, title: title || undefined, author: author || undefined, subject: subject || undefined, keywords: keywords || undefined })),
  },
  {
    id: 'attachments', title: 'Вложения', group: 'edit', takes: PDF, mode: 'each', action: 'Готово', pipe: true,
    lead: 'Прикрепляет к PDF любые файлы или достаёт те, что уже внутри.', words: 'прикрепить файлы внутри pdf вложить извлечь attachments',
    fields: [{ k: 'mode', t: 'seg', label: 'Что сделать', options: [['add', 'Прикрепить'], ['take', 'Достать']] }, { k: 'files', t: 'files', label: 'Файлы', when: (o) => o.mode === 'add' }],
    defaults: { mode: 'add' },
    run: async (files, o, ctx) => {
      if (o.mode === 'take') return call('extractAttachments', [files[0]], { signal: ctx.signal });
      if (!o.files?.length) throw new UserError(t('Выберите файлы, которые нужно прикрепить'));
      return call('attach', [files[0], { files: o.files }], { signal: ctx.signal });
    },
  },
  {
    id: 'qr', title: 'QR-код и штрихкод', group: 'edit', takes: PDF, mode: 'each', action: 'Поставить код', pipe: true, preview: 'page',
    lead: 'Ставит код с любым текстом. С подстановками код будет свой на каждой странице.', words: 'qr barcode ean code128 datamatrix куар',
    fields: [
      { k: 'type', t: 'select', label: 'Вид кода', options: [['qrcode', 'QR-код'], ['datamatrix', 'Data Matrix'], ['pdf417', 'PDF417'], ['azteccode', 'Aztec'], ['code128', 'Code 128'], ['code39', 'Code 39'], ['ean13', 'EAN-13'], ['ean8', 'EAN-8'], ['upca', 'UPC-A'], ['itf14', 'ITF-14']] },
      { k: 'text', t: 'template', label: 'Что зашифровать', tokens: PAGE_TOKENS, rows: 2 },
      ...([['code39', 'Только цифры, большие латинские буквы и знаки - . $ / + %'], ['code128', 'Только латинские буквы, цифры и знаки препинания'], ['ean13', '12 цифр: последнюю, проверочную, программа добавит сама'], ['ean8', '7 цифр: последнюю, проверочную, программа добавит сама'], ['upca', '11 цифр: последнюю, проверочную, программа добавит сама'], ['itf14', '13 цифр: последнюю, проверочную, программа добавит сама']] as const).map(([type, text], i): FieldDef => ({ k: `_${i}`, t: 'note', text, when: (o) => o.type === type })), { k: 'size', t: 'number', label: 'Ширина', min: 8, max: 200, unit: 'мм' }, anchor, mmField('margin', 'Отступ от края', 60),
      { k: 'caption', t: 'check', label: 'Подпись под кодом' }, { k: 'plate', t: 'check', label: 'Белая подложка' }, pages,
    ],
    defaults: { type: 'qrcode', text: 'https://', size: 25, anchor: 'tr', margin: 10, caption: false, plate: true, pages: '1' }, run: op('barcode'),
  },

  /* ---------- Текст ---------- */
  {
    id: 'ocr', title: 'Распознать текст', group: 'text', takes: ['pdf', 'image'], mode: 'each', action: 'Распознать', pipe: true,
    lead: 'Читает сканы и фотографии. Вид страницы не меняется, но текст можно искать, копировать, исправлять и сохранить в Word.', words: 'ocr скан фото текст поиск tesseract оцифровать распознавание кракозябры кодировка',
    fields: [
      { k: 'langs', t: 'langs', label: 'Языки документа' },
      { k: 'output', t: 'select', label: 'Что получить', options: [['pdf', 'PDF, в котором работает поиск'], ['docx', 'Документ Word'], ['txt', 'Простой текст'], ['md', 'Markdown'], ['xlsx', 'Таблицу Excel']] },
      { k: 'turn', t: 'check', label: 'Повернуть страницы, лежащие боком' }, { k: 'deskew', t: 'check', label: 'Выровнять наклон' }, { k: 'clean', t: 'check', label: 'Убрать тени и серый фон при чтении', hint: 'Помогает с фотографиями; сама страница не меняется' },
      { k: 'force', t: 'check', label: 'Заменить имеющийся текст', hint: 'Если старое распознавание плохое или текст копируется непонятными знаками' }, { k: 'dpi', t: 'select', label: 'Подробность', options: [['200', 'Быстрее'], ['300', 'Обычная'], ['400', 'Для мелкого текста']] }, pages,
    ],
    defaults: { langs: FIRST_LANGS, output: 'pdf', turn: true, deskew: false, clean: true, force: false, dpi: '300', pages: '' },
    run: async (files, o, ctx) => {
      const { ocr } = await import('@/services/ocr');
      const file = await asPdf(files[0], ctx);
      return (await ocr(file, { ...o, dpi: +o.dpi } as never, ctx)).map((r) => ({ ...r, warn: file.warn }));
    },
  },
  {
    id: 'translate', title: 'Перевести на другой язык', group: 'text', takes: ['pdf', 'image', 'office', 'text'], mode: 'each', action: 'Перевести', pipe: true,
    lead: 'Переводит документ и оставляет его вид прежним: колонки, таблицы, ссылки и цвета стоят на своих местах.', words: 'перевод переводчик translate английский русский немецкий китайский язык',
    fields: [
      { k: 'from', t: 'select', label: 'Язык документа', options: [['auto', 'Определить самой программе'], ...MT_FROM] },
      { k: 'to', t: 'select', label: 'На какой язык', options: MT_TO },
      { k: 'output', t: 'select', label: 'Что получить', options: [['pdf', 'PDF с переводом'], ['pair', 'PDF: слева оригинал, справа перевод'], ['docx', 'Документ Word'], ['txt', 'Простой текст'], ['md', 'Markdown']] },
      { k: 'scans', t: 'check', label: 'Сначала распознать сканы', hint: 'Страницы, где текст только нарисован, программа прочитает и переведёт' }, pages,
      { k: '_', t: 'note', text: 'Перевод идёт на вашем устройстве, документ никуда не отправляется. Словарь для каждой пары языков скачивается один раз, это от 12 до 75 МБ. Переводит программа, а не человек: важные бумаги сверьте с оригиналом.' },
    ],
    defaults: { from: 'auto', get to() { return lang(); }, output: 'pdf', scans: true, pages: '' },
    run: async (files, o, ctx) => {
      const { translatePdf } = await import('@/services/translate');
      const file = await asPdf(files[0], ctx);
      return (await translatePdf(file, o as never, ctx)).map((r) => ({ ...r, warn: [file.warn, r.warn].filter(Boolean).join('. ') || undefined }));
    },
  },
  { id: 'summary', title: 'Кратко о документе', group: 'text', takes: PDF, mode: 'all', action: 'Прочитать', screen: 'summary', fields: [], defaults: {}, lead: 'Находит главное, даты, суммы и сроки. С моделью Ollama перескажет документ и ответит на вопросы.', words: 'саммари summary резюме конспект суть пересказ выжимка ai ии нейросеть чат вопросы ollama' },
  { id: 'search', title: 'Поиск по всем файлам', group: 'text', takes: PDF, mode: 'all', action: 'Найти', screen: 'search', fields: [], defaults: {}, lead: 'Ищет слово или выражение сразу во всех открытых документах.', words: 'найти искать grep regex поиск' },
  { id: 'compare', title: 'Сравнить два файла', group: 'text', takes: PDF, mode: 'all', action: 'Сравнить', screen: 'compare', fields: [], defaults: {}, lead: 'Показывает, что изменилось между двумя версиями договора или макета.', words: 'различия версии diff изменения сверить' },
  { id: 'stats', title: 'Сведения о файле', group: 'text', takes: PDF, mode: 'all', action: 'Показать', screen: 'stats', fields: [], defaults: {}, lead: 'Страницы, форматы, слова, шрифты, картинки и скрытое содержимое.', words: 'статистика количество слов шрифты формат информация' },
  { id: 'read-aloud', title: 'Прочитать вслух', group: 'text', takes: PDF, mode: 'all', action: 'Читать', screen: 'read-aloud', fields: [], defaults: {}, lead: 'Читает документ голосом вашей системы и подсвечивает строку.', words: 'озвучить голос аудио слушать tts' },
  {
    id: 'redact', title: 'Скрыть данные', group: 'text', takes: PDF, mode: 'each', action: 'Скрыть', pipe: true, preview: 'page',
    lead: 'Удаляет из файла телефоны, паспорта, карты и ваши слова. Не закрашивает, а стирает насовсем.', words: 'замазать закрасить цензура персональные данные redact обезличить',
    fields: [
      { k: 'patterns', t: 'patterns', label: 'Найти и скрыть' }, { k: 'words', t: 'area', label: 'Свои слова', rows: 3, placeholder: 'Каждое слово или фраза с новой строки' },
      { k: 'black', t: 'seg', label: 'На этом месте', options: [['1', 'Чёрная плашка'], ['', 'Пустое место']] }, { k: 'paranoid', t: 'check', label: 'Превратить страницы в картинки', hint: 'Для самых важных документов: в файле не останется никакого текста' }, pages,
      { k: '_', t: 'note', text: 'Те же слова исчезнут из закладок, полей и свойств. Файлы внутри PDF программа не читает, поэтому убирает их целиком. Закрасить область можно в редакторе.' },
    ],
    defaults: { patterns: FIRST_PATTERNS, words: '', black: '1', paranoid: false, pages: '' }, run: op('redact', (o) => ({ ...o, black: !!o.black })),
  },

  /* ---------- Сделать PDF ---------- */
  {
    id: 'to-pdf', title: 'Любые файлы в PDF', group: 'make', takes: ANY, mode: 'each', action: 'Преобразовать в PDF',
    lead: 'Сам разбирается, что за файл: фото, Word, таблица, письмо, книга или заметка. Готовые PDF не трогает.', words: 'всё конвертер перевести преобразовать вперемешку пачка convert',
    fields: [{ k: 'paper', t: 'paper', label: 'Бумага для картинок и текста', extra: [['fit', 'Картинки по их размеру']] }, { k: '_', t: 'note', text: 'Чтобы сразу получить один документ, возьмите «Объединить». Точные настройки есть в отдельных инструментах для каждого вида файлов.' }],
    defaults: { paper: 'A4' },
    run: async (files, o, ctx) => {
      const { anyToPdf } = await import('@/services/any-to-pdf');
      return [{ ...(await anyToPdf(files[0], ctx, o.paper)), mime: 'application/pdf' }];
    },
  },
  {
    id: 'images-to-pdf', title: 'Картинки в PDF', group: 'make', takes: ['image'], mode: 'all', action: 'Собрать PDF',
    lead: 'Собирает фотографии и картинки в документ. Берёт JPG, PNG, HEIC, WebP, TIFF, SVG, комиксы CBZ.', words: 'jpg png heic фото в pdf tiff webp svg cbz jpeg',
    fields: [
      { k: 'paper', t: 'paper', label: 'Страница', extra: [['fit', 'По размеру картинки']] }, { k: 'orientation', t: 'seg', label: 'Ориентация', options: ORIENT, when: (o) => o.paper !== 'fit' }, mmField('margin', 'Поля', 60),
      { k: 'fit', t: 'seg', label: 'Картинка', options: [['contain', 'Вписать'], ['cover', 'Заполнить лист']], when: (o) => o.paper !== 'fit' }, { k: 'perPage', t: 'select', label: 'Картинок на странице', options: [['1', '1'], ['2', '2'], ['4', '4'], ['6', '6'], ['9', '9']], when: (o) => o.paper !== 'fit' },
      { k: 'look', t: 'select', label: 'Обработка', options: [['none', 'Как есть'], ['clean', 'Выбелить фон документа'], ['gray', 'Серый'], ['bw', 'Чёрно-белый скан']] }, { k: 'separate', t: 'check', label: 'Каждую картинку в отдельный PDF' }, { k: 'name', t: 'text', label: 'Имя файла', placeholder: 'Картинки', when: (o) => !o.separate },
    ],
    defaults: { paper: 'A4', orientation: 'auto', margin: 0, fit: 'contain', perPage: '1', look: 'none', separate: false, name: '' }, run: together('imagesToPdf', (o) => ({ ...o, perPage: +o.perPage, name: pdfName(o.name) })),
  },
  {
    id: 'office-to-pdf', title: 'Word, Excel, PowerPoint в PDF', group: 'make', takes: ['office', 'data'], mode: 'each', action: 'Преобразовать в PDF',
    lead: 'Открывает документ настоящим LibreOffice прямо у вас и сохраняет в PDF.', words: 'doc docx xls xlsx ppt pptx odt ods odp rtf csv ворд эксель презентация',
    fields: [{ k: 'oneSheet', t: 'check', label: 'Таблицы: каждый лист на одну страницу' }, { k: '_', t: 'note', text: desktop ? 'Файлы обрабатываются по одному.' : 'В первый раз загрузится LibreOffice, это 74 МБ. Файлы обрабатываются по одному.' }],
    defaults: { oneSheet: false },
    run: async ([f], o, ctx) => {
      const { officeToPdf } = await import('@/services/office');
      return [{ name: `${baseName(f.name)}.pdf`, ...(await officeToPdf(f, o, ctx)), mime: 'application/pdf' }];
    },
  },
  {
    id: 'web-to-pdf', title: 'HTML, Markdown и текст в PDF', group: 'make', takes: ['text', 'data'], mode: 'each', action: 'Преобразовать в PDF',
    lead: 'Верстает страницу, заметки или таблицу CSV с закладками и рабочими ссылками.', words: 'html md markdown txt csv заметки код веб-страница',
    fields: docFields([{ k: 'own', t: 'check', label: 'Оставить оформление HTML-файла' }, { k: 'mono', t: 'check', label: 'Текстовые файлы моноширинным шрифтом' }]), defaults: docDefaults({ own: true, mono: false }), run: documentRun(['html', 'htm', 'xhtml', 'md', 'markdown', 'txt', 'log', 'csv', 'tsv', 'json', 'xml']),
  },
  {
    id: 'book-to-pdf', title: 'Книга EPUB, FB2 в PDF', group: 'make', takes: ['text'], mode: 'each', action: 'Сверстать книгу',
    lead: 'Верстает электронную книгу постранично: с обложкой, главами и закладками.', words: 'epub fb2 электронная книга читалка',
    fields: docFields([]), defaults: docDefaults({ paper: 'A5', margin: 14, font: 'ptserif', size: 11, numbers: true }), run: documentRun(['epub', 'fb2']),
  },
  {
    id: 'email-to-pdf', title: 'Письмо EML в PDF', group: 'make', takes: ['text'], mode: 'each', action: 'Преобразовать в PDF',
    lead: 'Сохраняет письмо с адресами, датой и вложениями внутри PDF.', words: 'eml почта письмо email outlook',
    fields: docFields([{ k: 'keepFiles', t: 'check', label: 'Вложить файлы из письма в PDF' }]), defaults: docDefaults({ keepFiles: true }), run: documentRun(['eml']),
  },
  {
    id: 'url-to-pdf', title: 'Сайт в PDF', group: 'make', takes: [], mode: 'none', action: 'Сохранить страницу', desktop: true,
    lead: 'Открывает адрес и сохраняет страницу целиком. Браузер такого не разрешает, поэтому работает только в приложении.', words: 'url адрес страница сайта сохранить web',
    fields: [{ k: 'url', t: 'area', label: 'Адреса', rows: 3, placeholder: 'https://example.com', hint: 'Каждый адрес с новой строки' }, { k: 'paper', t: 'paper', label: 'Бумага' }, { k: 'landscape', t: 'check', label: 'Альбомная' }, { k: 'background', t: 'check', label: 'Печатать фон' }, mmField('margin', 'Поля', 40)],
    defaults: { url: '', paper: 'A4', landscape: false, background: true, margin: 10 },
    run: async (_f, o, ctx) => {
      if (!desktop) throw new UserError(t('Сохранить сайт может только программа для компьютера'));
      const list = String(o.url).split(/\s+/).filter(Boolean).map((u) => (/^https?:/i.test(u) ? u : `https://${u}`));
      if (!list.length) throw new UserError(t('Введите адрес страницы'));
      const out: OutFile[] = [];
      for (const [i, url] of list.entries()) {
        ctx.progress(i / list.length, url);
        const [width, height] = PAPER[String(o.paper)] ?? PAPER.A4;
        const bytes = await desktop.urlToPdf(url, { width, height, landscape: !!o.landscape, background: !!o.background, margin: Number(o.margin) });
        out.push({ name: `${new URL(url).hostname}${new URL(url).pathname.replace(/\/+$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ')}`.slice(0, 80) + '.pdf', bytes: new Uint8Array(bytes), mime: 'application/pdf' });
      }
      return out;
    },
  },
  { id: 'scan', title: 'Скан с камеры', group: 'make', takes: ['image'], mode: 'all', action: 'Снять', screen: 'scan', fields: [], defaults: {}, lead: 'Снимает документ камерой или берёт фото, находит углы листа и выпрямляет его.', words: 'камера телефон фото документа сканер мфу лоток перспектива' },
  {
    id: 'paper', title: 'Бумага для печати', group: 'make', takes: [], mode: 'none', action: 'Сделать бумагу', preview: 'sheets',
    lead: 'Клетка, линейка, миллиметровка, ноты, календарь и другие листы любого формата.', words: 'клетка линейка миллиметровка ноты календарь прописи тетрадь чек-лист',
    fields: [
      { k: 'kind', t: 'select', label: 'Что напечатать', options: [['grid', 'Клетка'], ['lines', 'Линейка'], ['slant', 'Косая линейка'], ['dots', 'Точки'], ['mm', 'Миллиметровка'], ['iso', 'Изометрия'], ['music', 'Нотный стан'], ['cornell', 'Конспект Корнелла'], ['checklist', 'Список дел'], ['calendar', 'Календарь'], ['blank', 'Чистый лист']] },
      { k: 'paper', t: 'paper', label: 'Бумага' }, { k: 'landscape', t: 'check', label: 'Альбомная' }, { k: 'month', t: 'text', label: 'Год или месяц', placeholder: '2027 или 2027-03', when: (o) => o.kind === 'calendar' },
      { k: 'week', t: 'seg', label: 'Неделя начинается', options: [['mon', 'С понедельника'], ['sun', 'С воскресенья']], when: (o) => o.kind === 'calendar' },
      { k: 'title', t: 'text', label: 'Заголовок', when: (o) => !['calendar', 'blank'].includes(o.kind) }, { k: 'step', t: 'number', label: 'Шаг', min: 1, max: 50, step: 0.5, unit: 'мм', when: (o) => ['grid', 'lines', 'slant', 'dots', 'iso', 'music', 'cornell', 'checklist'].includes(o.kind) }, mmField('margin', 'Поля', 50),
      { k: 'color', t: 'color', label: 'Цвет линий', colors: ['#9fb3c8', '#a9c9b8', '#c9b3a9', '#b0b8b4', '#2b3fa8'] }, { k: 'count', t: 'number', label: 'Сколько листов', min: 1, max: 500, when: (o) => o.kind !== 'calendar' },
    ],
    defaults: { kind: 'grid', paper: 'A4', landscape: false, month: String(new Date().getFullYear() + 1), week: 'mon', title: '', step: 5, margin: 5, color: '#9fb3c8', count: 1 },
    run: (_f, o, ctx) => call('paper', [{ ...o, title: o.title || undefined } as never], { signal: ctx.signal }),
  },

  /* ---------- Из PDF ---------- */
  {
    id: 'to-word', title: 'PDF в Word', group: 'export', takes: PDF, mode: 'each', action: 'Преобразовать в Word',
    lead: 'Собирает текст в абзацы, таблицы и списки, чтобы документ можно было править.', words: 'docx doc ворд редактировать',
    fields: [pictures, dropRunning, { k: 'pageBreaks', t: 'check', label: 'Новая страница там же, где в PDF' }, { ...pages, label: 'Какие страницы' }], defaults: { pictures: true, dropRunning: true, pageBreaks: false, pages: '' }, run: op('toDocx'),
  },
  {
    id: 'to-excel', title: 'PDF в Excel', group: 'export', takes: PDF, mode: 'each', action: 'Достать таблицы',
    lead: 'Находит таблицы и складывает их на листы Excel или в CSV.', words: 'xlsx csv таблица эксель числа',
    fields: [
      { k: 'format', t: 'seg', label: 'Формат', options: [['xlsx', 'Excel'], ['csv', 'CSV']] }, { k: 'mode', t: 'seg', label: 'Что брать||из документа', options: [['tables', 'Только таблицы'], ['all', 'Весь текст']] }, { k: 'numbers', t: 'check', label: 'Числа записать числами', hint: 'Иначе всё останется текстом', when: (o) => o.format === 'xlsx' },
      { k: 'separator', t: 'select', label: 'Разделитель', options: [[';', 'Точка с запятой'], [',', 'Запятая'], ['\t', 'Табуляция']], when: (o) => o.format === 'csv' }, { ...pages, label: 'Какие страницы' },
    ],
    defaults: { format: 'xlsx', mode: 'tables', numbers: true, separator: ';', pages: '' },
    run: (f, o, ctx) => (o.format === 'csv' ? call('toCsvFiles', [f[0], o as never], { signal: ctx.signal, onProgress: ctx.progress }) : call('toXlsx', [f[0], o as never], { signal: ctx.signal, onProgress: ctx.progress })),
  },
  {
    id: 'to-pptx', title: 'PDF в PowerPoint', group: 'export', takes: PDF, mode: 'each', action: 'Преобразовать в презентацию',
    lead: 'Каждая страница становится слайдом: с текстом, который можно править, или картинкой.', words: 'pptx ppt презентация слайды',
    fields: [{ k: 'editable', t: 'seg', label: 'Слайды', options: [['1', 'Можно править'], ['', 'Точная картинка']] }, { k: 'dpi', t: 'number', label: 'Чёткость картинок', min: 72, max: 300, unit: 'dpi' }, { ...pages, label: 'Какие страницы' }], defaults: { editable: '1', dpi: 150, pages: '' }, run: op('toPptx', (o) => ({ ...o, editable: !!o.editable })),
  },
  {
    id: 'to-images', title: 'PDF в картинки', group: 'export', takes: PDF, mode: 'each', action: 'Сохранить картинки',
    lead: 'Каждая страница станет PNG, JPG или WebP. Можно одной длинной картинкой.', words: 'jpg png webp jpeg фото страница картинка cbz',
    fields: [
      { k: 'format', t: 'seg', label: 'Формат', options: [['png', 'PNG'], ['jpeg', 'JPG'], ['webp', 'WebP']] }, { k: 'layout', t: 'select', label: 'Что получить', options: [['pages', 'Картинку на каждую страницу'], ['long', 'Одну длинную картинку'], ['cbz', 'Комикс CBZ']] }, { k: 'dpi', t: 'select', label: 'Чёткость', options: [['96', '96 dpi, для экрана'], ['150', '150 dpi'], ['300', '300 dpi, для печати'], ['600', '600 dpi']] },
      { k: 'quality', t: 'slider', label: 'Качество', min: 0.3, max: 1, step: 0.05, show: (v) => `${Math.round(v * 100)}%`, when: (o) => o.format !== 'png' }, { k: 'color', t: 'seg', label: 'Цвет', options: [['color', 'Цветные'], ['gray', 'Серые'], ['bw', 'Ч/б']] }, { k: 'transparent', t: 'check', label: 'Прозрачный фон', when: (o) => o.format !== 'jpeg' }, { ...pages, label: 'Какие страницы' },
    ],
    defaults: { format: 'png', layout: 'pages', dpi: '150', quality: 0.88, color: 'color', transparent: false, pages: '' }, run: op('toImages', (o) => ({ ...o, dpi: +o.dpi })),
  },
  { id: 'extract-images', title: 'Достать картинки', group: 'export', takes: PDF, mode: 'each', action: 'Достать картинки', lead: 'Сохраняет фотографии и рисунки из документа в исходном качестве.', words: 'извлечь изображения фото вытащить', fields: [{ k: 'minSize', t: 'number', label: 'Пропускать мельче', min: 0, max: 4000, step: 16, unit: 'px' }, { ...pages, label: 'Какие страницы' }], defaults: { minSize: 32, pages: '' }, run: op('extractImages') },
  {
    id: 'to-text', title: 'PDF в текст', group: 'export', takes: PDF, mode: 'each', action: 'Достать текст', lead: 'Сохраняет чистый текст: абзацами или строка в строку, как на странице.', words: 'txt текст скопировать извлечь',
    fields: [{ k: 'layout', t: 'seg', label: 'Как собрать', options: [['flow', 'Абзацами'], ['lines', 'Как на странице']] }, { ...dropRunning, when: (o) => o.layout === 'flow' }, { k: 'pageMarks', t: 'check', label: 'Отмечать начало страниц' }, { ...pages, label: 'Какие страницы' }], defaults: { layout: 'flow', dropRunning: true, pageMarks: false, pages: '' }, run: op('toText'),
  },
  {
    id: 'to-html', title: 'PDF в HTML', group: 'export', takes: PDF, mode: 'each', action: 'Преобразовать в HTML', lead: 'Делает веб-страницу: точь-в-точь как в PDF или простую, которая подстраивается под экран.', words: 'html сайт веб страница',
    fields: [{ k: 'mode', t: 'seg', label: 'Вид||линии', options: [['flow', 'Простая страница'], ['exact', 'Точная копия']] }, pictures, { ...dropRunning, when: (o) => o.mode === 'flow' }, { ...pages, label: 'Какие страницы' }], defaults: { mode: 'flow', pictures: true, dropRunning: true, pages: '' }, run: op('toHtml'),
  },
  { id: 'to-markdown', title: 'PDF в Markdown', group: 'export', takes: PDF, mode: 'each', action: 'Преобразовать в Markdown', lead: 'Заголовки, списки и таблицы в разметке для заметок и нейросетей.', words: 'md markdown obsidian notion llm', fields: [pictures, dropRunning, { ...pages, label: 'Какие страницы' }], defaults: { pictures: false, dropRunning: true, pages: '' }, run: op('toMarkdown') },
  { id: 'to-epub', title: 'PDF в книгу EPUB', group: 'export', takes: PDF, mode: 'each', action: 'Собрать книгу', lead: 'Превращает документ в книгу, текст которой подстраивается под читалку.', words: 'epub читалка электронная книга', fields: [{ k: 'title', t: 'text', label: 'Название||документа', placeholder: 'Из свойств файла' }, { k: 'author', t: 'text', label: 'Автор' }, pictures, dropRunning], defaults: { title: '', author: '', pictures: true, dropRunning: true }, run: op('toEpub', (o) => ({ ...o, title: o.title || undefined, author: o.author || undefined })) },
  { id: 'to-pdfa', title: 'PDF/A для архива', group: 'export', takes: PDF, mode: 'each', action: 'Подготовить', pipe: true, lead: 'Готовит файл для долгого хранения: шрифты и цвета внутри, ничего внешнего.', words: 'pdfa архив гост iso 19005 хранение', fields: [{ k: 'level', t: 'select', label: 'Уровень', options: [['2B', 'PDF/A-2b, подходит чаще всего'], ['1B', 'PDF/A-1b, старый и самый строгий'], ['2U', 'PDF/A-2u, текст точно ищется'], ['3B', 'PDF/A-3b, вложения остаются']] }, { k: '_', t: 'note', text: 'Готовый файл программа проверяет сама и скажет, если что-то осталось. Для ведомства проверьте его ещё и бесплатной программой veraPDF.' }], defaults: { level: '2B' }, run: op('toPdfA') },

  /* ---------- Защита ---------- */
  {
    id: 'protect', title: 'Поставить пароль', group: 'safe', takes: PDF, mode: 'each', action: 'Защитить', lead: 'Шифрует файл и, если нужно, запрещает печать, копирование и правку.', words: 'зашифровать пароль запретить печать копирование encrypt',
    fields: [
      { k: 'openPassword', t: 'password', label: 'Пароль на открытие', placeholder: 'Пусто: откроется без пароля' }, { k: 'ownerPassword', t: 'password', label: 'Пароль на снятие запретов', placeholder: 'Пусто: программа придумает сама' }, { k: 'allowPrint', t: 'select', label: 'Печать||на принтере', options: [['full', 'Разрешить'], ['low', 'Только в низком качестве'], ['none', 'Запретить']] },
      { k: 'allowCopy', t: 'check', label: 'Разрешить копировать текст' }, { k: 'allowEdit', t: 'check', label: 'Разрешить править' }, { k: 'allowComments', t: 'check', label: 'Разрешить комментировать' }, { k: 'allowForms', t: 'check', label: 'Разрешить заполнять поля' }, { k: 'allowAssemble', t: 'check', label: 'Разрешить переставлять страницы' }, { k: 'algorithm', t: 'seg', label: 'Шифр', options: [['aes256', 'AES-256'], ['aes128', 'AES-128 для старых программ']] },
    ],
    defaults: { openPassword: '', ownerPassword: '', allowPrint: 'full', allowCopy: true, allowEdit: true, allowComments: true, allowForms: true, allowAssemble: true, algorithm: 'aes256' }, run: op('protect'),
  },
  { id: 'unlock', title: 'Снять пароль', group: 'safe', takes: PDF, mode: 'each', action: 'Снять защиту', lead: 'Убирает запреты и пароль. Если файл не открывается без пароля, его нужно знать.', words: 'разблокировать расшифровать убрать пароль decrypt', fields: [], defaults: {}, run: op('unlock') },
  {
    id: 'sign', title: 'Подписать сертификатом', group: 'safe', takes: PDF, mode: 'each', action: 'Подписать', lead: 'Ставит электронную подпись: любое изменение после неё будет заметно.', words: 'эцп электронная подпись сертификат pfx p12 цифровая метка штамп времени tsa',
    fields: [
      { k: 'pfx', t: 'file', label: 'Сертификат', accept: '.pfx,.p12' }, { k: 'password', t: 'password', label: 'Пароль сертификата' }, { k: 'visible', t: 'seg', label: 'Отметка на странице', options: [['stamp', 'Рамка с данными'], ['image', 'Картинка'], ['none', 'Не показывать']] },
      { k: 'image', t: 'asset', label: 'Картинка подписи', types: ['signature', 'stamp', 'image'], when: (o) => o.visible === 'image' }, { k: 'page', t: 'number', label: 'Страница (0 — последняя)', min: 0, max: 99999, when: (o) => o.visible !== 'none' }, { k: 'corner', t: 'select', label: 'Угол', options: [['br', 'Справа снизу'], ['bl', 'Слева снизу'], ['tr', 'Справа сверху'], ['tl', 'Слева сверху']], when: (o) => o.visible !== 'none' },
      mmField('width', 'Ширина', 200, (o) => o.visible !== 'none'), mmField('margin', 'Отступ', 100, (o) => o.visible !== 'none'), { k: 'reason', t: 'text', label: 'Причина', placeholder: 'Утверждаю' }, { k: 'location', t: 'text', label: 'Место' },
      ...(desktop ? [
        { k: 'time', t: 'check', label: 'Метка времени', hint: 'Независимый сервер заверит, что к этому часу подпись уже стояла. Он получит только её отпечаток, документ останется у вас.' },
        { k: 'clock', t: 'text', label: 'Сервер меток времени', hint: 'Подойдёт любой, который понимает RFC 3161', when: (o) => !!o.time },
      ] satisfies FieldDef[] : []),
      { k: '_', t: 'note', text: 'Сертификаты с ГОСТ-ключами (КриптоПро) здесь не работают: для них нужна лицензированная программа.' },
      ...(desktop ? [] : [{ k: '_time', t: 'note', text: 'Метку времени к подписи добавляет программа для компьютера: браузер к таким серверам не пускает.' }] satisfies FieldDef[]),
    ],
    defaults: { password: '', visible: 'stamp', page: 0, corner: 'br', width: 70, margin: 15, reason: '', location: '', time: false, clock: 'http://timestamp.digicert.com' }, run: signing,
  },
  { id: 'ask-signatures', title: 'Запросить подписи', group: 'safe', takes: PDF, mode: 'all', action: 'Подготовить файл', screen: 'request', fields: [], defaults: {}, lead: 'Отмечает, где кому подписать, и готовит письмо с файлом. Регистрация и сервер не нужны.', words: 'договор согласование подписант отправить на подпись esign docusign подписать нескольким' },
  { id: 'sign-request', title: 'Подписать по запросу', group: 'safe', takes: PDF, mode: 'all', action: 'Подписать', screen: 'sign-request', fields: [], defaults: {}, lead: 'Проводит по всем местам, которые вам отметили в присланном файле.', words: 'прислали на подпись подписать договор esign запрос' },
  {
    id: 'gather-signatures', title: 'Собрать подписи', group: 'safe', takes: PDF, mode: 'all', min: 2, action: 'Собрать', lead: 'Переносит подписи из вернувшихся копий в один файл и добавляет лист: кто и когда подписал.', words: 'копии подписали объединить подписи лист подписания аудит',
    fields: [{ k: 'about', t: 'note', text: 'Подойдут копии одного запроса на подпись. Если в какой-то копии изменили сам документ, программа остановится и назовёт страницу.' }], defaults: {}, run: (files, _o, ctx) => call('gatherSignatures', [files], { signal: ctx.signal, onProgress: ctx.progress }),
  },
  { id: 'verify', title: 'Проверить подпись', group: 'safe', takes: PDF, mode: 'all', action: 'Проверить', screen: 'verify', fields: [], defaults: {}, lead: 'Показывает, кто и когда подписал файл и менялся ли он после этого.', words: 'проверка эцп действительна подпись validate' },
  {
    id: 'certificate', title: 'Создать сертификат', group: 'safe', takes: [], mode: 'none', action: 'Создать', lead: 'Делает личный сертификат, чтобы подписывать PDF между своими.', words: 'pfx p12 самоподписанный ключ',
    fields: [{ k: 'name', t: 'text', label: 'Имя и фамилия', placeholder: 'Как будет видно в подписи' }, { k: 'organization', t: 'text', label: 'Организация' }, { k: 'email', t: 'text', label: 'Почта' }, { k: 'years', t: 'number', label: 'Срок', min: 1, max: 30, unit: 'лет' }, { k: 'password', t: 'password', label: 'Пароль к файлу', hint: 'Запомните его: восстановить нельзя' }, { k: '_', t: 'note', text: 'Adobe Reader покажет такую подпись как «владелец не проверен», пока получатель не добавит сертификат в доверенные.' }],
    defaults: { name: '', organization: '', email: '', years: 5, password: '' }, run: (_f, o, ctx) => call('createCertificate', [o as never], { signal: ctx.signal }),
  },
  {
    id: 'sanitize', title: 'Очистить от скрытого', group: 'safe', takes: PDF, mode: 'each', action: 'Очистить||файл', pipe: true, lead: 'Убирает из файла автора, скрипты, вложения и невидимый текст перед отправкой.', words: 'метаданные скрипты невидимый sanitize безопасно отправить',
    fields: [{ k: 'metadata', t: 'check', label: 'Автор, даты и программа' }, { k: 'scripts', t: 'check', label: 'Скрипты и автозапуск' }, { k: 'attachments', t: 'check', label: 'Вложенные файлы' }, { k: 'comments', t: 'check', label: 'Комментарии' }, { k: 'links', t: 'check', label: 'Ссылки' }, { k: 'hiddenText', t: 'check', label: 'Невидимый текст', hint: 'Вместе с ним исчезнет поиск по распознанным сканам' }, { k: 'structure', t: 'check', label: 'Служебная разметка и миниатюры' }],
    defaults: { metadata: true, scripts: true, attachments: true, comments: false, links: false, hiddenText: false, structure: true }, run: op('sanitize'),
  },
  { id: 'check-pdfa', title: 'Проверить PDF/A', group: 'safe', takes: PDF, mode: 'all', action: 'Проверить', screen: 'archive', fields: [], defaults: {}, lead: 'Сверяет файл с требованиями архивного стандарта и показывает, что исправить.', words: 'pdfa архив валидатор соответствие iso 19005 verapdf validate' },
  { id: 'checksum', title: 'Контрольная сумма', group: 'safe', takes: ['pdf', 'image', 'office', 'text', 'data', 'other'], mode: 'all', action: 'Посчитать', screen: 'checksum', fields: [], defaults: {}, lead: 'Считает SHA-256, чтобы убедиться, что файл не подменили.', words: 'хеш sha256 md5 целостность отпечаток' },

  /* ---------- Формы ---------- */
  { id: 'fill', title: 'Заполнить анкету', group: 'forms', takes: PDF, mode: 'all', action: 'Заполнить', screen: 'fill', fields: [], defaults: {}, lead: 'Открывает PDF в редакторе: поля заполняются прямо на странице, а без полей можно писать где угодно.', words: 'форма бланк поля заявление заполнить' },
  {
    id: 'make-form', title: 'Расставить поля', group: 'forms', takes: PDF, mode: 'each', action: 'Расставить', pipe: true, preview: 'page', lead: 'Находит в бланке пустые строки, клетки и квадратики и ставит на них поля. Заполнить такой PDF можно в любой программе.', words: 'анкета форма бланк заполняемый интерактивный поля автоматически fillable acroform',
    fields: [
      { k: 'lines', t: 'check', label: 'Пустые строки', hint: 'Линии, подчёркивания и отточия' }, { k: 'cells', t: 'check', label: 'Клетки и рамки', hint: 'Пустые клетки таблиц, рамки и ряды клеток по букве' }, { k: 'checks', t: 'check', label: 'Квадратики и кружки' }, pages,
      { k: 'about', t: 'note', text: 'Поля, которые в файле уже есть, останутся как были. Бумажный бланк со сканера программа сначала прочитает.' },
    ],
    defaults: { lines: true, cells: true, checks: true, pages: '' },
    marks: async (file, o, ctx) => {
      const { fields, scans } = await call('findFields', [file, o as never], { signal: ctx.signal });
      if (scans.length) throw new UserError(t('Это скан. Поля появятся в готовом файле: сначала программа прочитает страницу.'));
      return fields.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, title: f.type === 'radio' ? colon(f.name, f.options?.[0] ?? '') : f.name }));
    },
    run: async (files, o, ctx) => (await import('@/services/fillable')).fillable(files[0], o as never, ctx),
  },
  {
    id: 'mail-merge', title: 'Заполнить из таблицы', group: 'forms', takes: PDF, mode: 'each', action: 'Заполнить', lead: 'Берёт бланк и таблицу Excel и делает документ на каждую строку: грамоты, договоры, пропуска.', words: 'слияние рассылка грамоты сертификаты excel массово mail merge',
    fields: [
      { k: 'table', t: 'file', label: 'Таблица Excel или CSV', accept: '.xlsx,.csv,.tsv', hint: 'Первая строка — названия. Они ищутся среди полей бланка и меток вида {{Имя}} в тексте.' },
      { k: 'fileName', t: 'text', label: 'Имена файлов', placeholder: '{Фамилия} {номер}', hint: 'В скобках — название столбца или {номер}' }, { k: 'output', t: 'seg', label: 'Что получить', options: [['files', 'Файл на строку'], ['single', 'Один общий PDF']] }, { k: 'flatten', t: 'check', label: 'Впечатать, чтобы нельзя было исправить' },
    ],
    defaults: { fileName: '{номер}', output: 'files', flatten: true }, run: op('mailMerge', (o) => ({ ...o, table: { name: o.table?.name ?? '', bytes: bytesOf(o.table, t('Выберите таблицу с данными')) } })),
  },
  {
    id: 'form-export', title: 'Собрать ответы', group: 'forms', takes: PDF, mode: 'all', action: 'Собрать', lead: 'Выписывает заполненные поля из пачки анкет в одну таблицу.', words: 'данные формы выгрузить ответы fdf xfdf таблица',
    fields: [{ k: 'format', t: 'select', label: 'Формат', options: [['xlsx', 'Excel: строка на анкету'], ['csv', 'CSV'], ['json', 'JSON'], ['xfdf', 'XFDF для Acrobat'], ['fdf', 'FDF для Acrobat']] }], defaults: { format: 'xlsx' }, run: together('exportForm'),
  },
  {
    id: 'form-import', title: 'Загрузить ответы', group: 'forms', takes: PDF, mode: 'each', action: 'Загрузить', lead: 'Заполняет поля из файла FDF, XFDF, JSON или из первой строки таблицы.', words: 'импорт данные формы fdf xfdf json',
    fields: [{ k: 'data', t: 'file', label: 'Файл с ответами', accept: '.fdf,.xfdf,.json,.csv,.xlsx,.xml' }, { k: 'flatten', t: 'check', label: 'Впечатать в страницу' }], defaults: { flatten: false }, run: op('importForm', (o) => ({ ...o, data: { name: o.data?.name ?? '', bytes: bytesOf(o.data, t('Выберите файл с ответами')) } })),
  },
  { id: 'form-service', title: 'Очистить или закрыть поля', group: 'forms', takes: PDF, mode: 'each', action: 'Применить', pipe: true, lead: 'Стирает ответы, запрещает или снова разрешает менять поля.', words: 'сбросить заблокировать поля readonly очистить форму', fields: [{ k: 'action', t: 'select', label: 'Что сделать', options: [['reset', 'Стереть все ответы'], ['lock', 'Запретить менять поля'], ['unlock', 'Разрешить менять поля']] }], defaults: { action: 'reset' }, run: op('formService') },

  /* ---------- Размер ---------- */
  {
    id: 'compress', title: 'Сжать', group: 'size', takes: PDF, mode: 'each', action: 'Сжать', pipe: true, preview: 'page', lead: 'Уменьшает файл: пережимает картинки, убирает повторы и лишнее. Текст остаётся текстом.', words: 'уменьшить размер вес compress мегабайт почта',
    fields: [
      { k: 'level', t: 'select', label: 'Насколько', options: [['light', 'Слегка, без видимой разницы'], ['medium', 'Обычно, для почты и экрана'], ['strong', 'Сильно, картинки станут мягче'], ['target', 'До нужного размера'], ['custom', 'Настроить самому']] }, { k: 'targetMb', t: 'number', label: 'Не больше', min: 0.05, max: 500, step: 0.5, unit: 'МБ', when: (o) => o.level === 'target' },
      { k: 'dpi', t: 'number', label: 'Чёткость картинок', min: 36, max: 600, unit: 'dpi', when: (o) => o.level === 'custom' }, { k: 'quality', t: 'slider', label: 'Качество картинок', min: 0.2, max: 0.95, step: 0.05, show: (v) => `${Math.round(v * 100)}%`, when: (o) => o.level === 'custom' }, { k: 'gray', t: 'check', label: 'Сделать картинки серыми' },
      { k: 'scans', t: 'check', label: 'Сканы: хранить буквы отдельно от фона', hint: 'Текст скана останется резким, а файл станет в разы меньше' },
    ],
    defaults: { level: 'medium', targetMb: 5, dpi: 120, quality: 0.6, gray: false, scans: false }, run: op('compress'),
  },
  { id: 'repair', title: 'Починить', group: 'size', takes: PDF, mode: 'each', action: 'Починить', lead: 'Восстанавливает файл, который не открывается или открывается с ошибкой.', words: 'повреждён битый не открывается восстановить repair', fields: [], defaults: {}, run: op('repair') },
  { id: 'linearize', title: 'Подготовить для сайта', group: 'size', takes: PDF, mode: 'each', action: 'Подготовить', pipe: true, lead: 'Первая страница откроется сразу, не дожидаясь загрузки всего файла.', words: 'linearize fast web view быстрый просмотр сайт', fields: [], defaults: {}, run: op('linearize') },
  {
    id: 'rasterize', title: 'Страницы в картинки внутри PDF', group: 'size', takes: PDF, mode: 'each', action: 'Превратить', pipe: true, preview: 'page', lead: 'Каждая страница становится изображением: одинаково выглядит везде и плохо поддаётся правке.', words: 'растр запретить редактирование картинка rasterize',
    fields: [{ k: 'dpi', t: 'number', label: 'Чёткость', min: 50, max: 600, unit: 'dpi' }, { k: 'look', t: 'seg', label: 'Цвет', options: [['color', 'Цветные'], ['gray', 'Серые'], ['bw', 'Ч/б']] }, { k: 'quality', t: 'slider', label: 'Качество', min: 0.3, max: 0.95, step: 0.05, show: (v) => `${Math.round(v * 100)}%` }, { k: 'keepText', t: 'check', label: 'Оставить поиск по тексту' }, pages],
    defaults: { dpi: 150, look: 'color', quality: 0.8, keepText: true, pages: '' }, run: op('rasterize'),
  },

  /* ---------- Поток ---------- */
  {
    id: 'rename', title: 'Переименовать по содержимому', group: 'flow', takes: PDF, mode: 'all', action: 'Переименовать', lead: 'Даёт файлам имена по шаблону: из текста документа, даты, номера по порядку.', words: 'пакетное имя файла шаблон массово rename',
    fields: [{ k: 'template', t: 'template', label: 'Шаблон имени', tokens: [['{номер:3}', '001'], ['{строка}', 'первая строка'], ['{название}', 'название'], ['{дата}', 'дата'], ['{страниц}', 'страниц'], ['{файл}', 'старое имя']] }, { k: '_', t: 'note', text: 'Достать номер из текста: {текст:Счёт № (\\d+)}. В скобках — то, что попадёт в имя.' }],
    defaults: { template: '{номер:3} {строка}' },
    run: async (files, o, ctx) => {
      let done = 0;
      return Promise.all(files.map(async (f, i): Promise<OutFile> => {
        const name = await call('smartName', [f, { template: o.template, index: i }], { signal: ctx.signal });
        ctx.progress(++done / files.length);
        return { name: /\.pdf$/i.test(name) ? name : `${name}.pdf`, bytes: f.bytes, mime: 'application/pdf', note: t`было: ${f.name}` };
      }));
    },
  },

  /* ---------- Картинки ---------- */
  {
    id: 'image-compress', title: 'Сжать картинки', group: 'image', takes: IMAGE, mode: 'each', action: 'Сжать', preview: 'weight',
    lead: 'Уменьшает файл так, чтобы на глаз разницы не было, или укладывает его в нужный размер.', words: 'jpg jpeg png webp вес килобайт мегабайт фото уменьшить облегчить оптимизировать',
    fields: [
      { k: 'by', t: 'seg', label: 'Как сжимать', options: [['quality', 'По качеству'], ['size', 'Под нужный размер']] },
      { k: 'quality', t: 'slider', label: 'Качество', min: 0.3, max: 0.95, step: 0.01, show: (v) => `${Math.round(v * 100)}%`, when: (o) => o.by === 'quality' },
      { k: 'limit', t: 'number', label: 'Файл не больше', min: 5, max: 100000, step: 50, unit: 'КБ', when: (o) => o.by === 'size' },
      { k: 'format', t: 'select', label: 'Формат', options: [['same', 'Прежний'], ['jpeg', 'JPG'], ['webp', 'WebP, файл ещё меньше']] },
      { k: 'side', t: 'select', label: 'Большая сторона', options: [['0', 'Не менять'], ['3840', 'До 3840 точек'], ['2560', 'До 2560 точек'], ['1920', 'До 1920 точек'], ['1280', 'До 1280 точек']] },
      camera,
    ],
    defaults: { by: 'quality', quality: 0.75, limit: 500, format: 'same', side: '0', exif: false }, run: op('squeezeImage', (o) => ({ ...o, side: Number(o.side), limit: Number(o.limit) })),
  },
  {
    id: 'image-resize', title: 'Изменить размер картинок', group: 'image', takes: IMAGE, mode: 'each', action: 'Изменить размер', preview: 'weight',
    lead: 'В процентах, по большей стороне или точно до точки.', words: 'масштаб пиксели точки ширина высота увеличить уменьшить resize',
    fields: [
      { k: 'by', t: 'select', label: 'Как считать', options: [['percent', 'В процентах'], ['side', 'По большей стороне'], ['exact', 'Точный размер']] },
      { k: 'percent', t: 'number', label: 'Новый размер', min: 1, max: 800, step: 5, unit: '%', when: (o) => o.by === 'percent' },
      { k: 'side', t: 'number', label: 'Большая сторона', min: 1, max: 16000, step: 10, unit: 'точек', when: (o) => o.by === 'side' },
      { k: 'w', t: 'number', label: 'Ширина', min: 0, max: 16000, step: 10, unit: 'точек', when: (o) => o.by === 'exact' },
      { k: 'h', t: 'number', label: 'Высота', min: 0, max: 16000, step: 10, unit: 'точек', when: (o) => o.by === 'exact' },
      { k: 'fit', t: 'select', label: 'Если пропорции другие', options: [['inside', 'Вписать целиком'], ['cover', 'Заполнить, лишнее обрезать'], ['pad', 'Вписать и добавить поля'], ['stretch', 'Растянуть']], when: (o) => o.by === 'exact' },
      { k: 'grow', t: 'check', label: 'Увеличивать, если картинка меньше', when: (o) => o.by === 'side' || (o.by === 'exact' && ['inside', 'pad'].includes(o.fit)) }, camera,
    ],
    defaults: { by: 'percent', percent: 50, side: 1920, w: 1200, h: 800, fit: 'inside', grow: false, exif: false }, run: op('scaleImage'),
  },
  {
    id: 'image-crop', title: 'Обрезать картинки', group: 'image', takes: IMAGE, mode: 'each', action: 'Обрезать', preview: 'picture', pick: 'area',
    lead: 'Вырезает нужную часть рамкой или сам убирает пустые поля.', words: 'кадрировать вырезать пропорции квадрат фото на документы края рамка',
    fields: [
      { k: 'mode', t: 'seg', label: 'Что сделать', options: [['area', 'Вырезать рамкой'], ['trim', 'Убрать поля']] },
      { k: 'ratio', t: 'select', label: 'Форма', options: [['0', 'Любая'], ['1', 'Квадрат'], ['1.33333', '4 : 3'], ['1.5', '3 : 2'], ['1.77778', '16 : 9'], ['0.75', '3 : 4'], ['0.66667', '2 : 3'], ['0.5625', '9 : 16'], ['0.77778', 'Фото на документы, 35 × 45 мм']], when: (o) => o.mode === 'area' },
      { k: '_', t: 'note', text: 'Рамку можно двигать и тянуть за края. Рамка первой картинки действует на все, а на любой другой её можно поправить отдельно.', when: (o) => o.mode === 'area' },
      { k: '_2', t: 'note', text: 'Уходят одноцветные поля вокруг рисунка: белые, чёрные, прозрачные.', when: (o) => o.mode === 'trim' },
    ],
    defaults: { mode: 'area', ratio: '0' },
    run: async ([f], o, c) => await call('cropImage', [f, { mode: o.mode, area: o.areas?.[areaKey(f)]?.[0] ?? o.area, ratio: Number(o.ratio) }], { signal: c.signal, onProgress: c.progress }),
  },
  {
    id: 'image-rotate', title: 'Повернуть картинки', group: 'image', takes: IMAGE, mode: 'each', action: 'Повернуть', preview: 'picture', lead: 'Поворачивает и отражает, сразу хоть сотню.', words: 'перевернуть зеркально отразить боком flip',
    fields: [
      { k: 'turn', t: 'select', label: 'Поворот', options: [['90', 'Направо'], ['270', 'Налево'], ['180', 'Вверх ногами'], ['0', 'Не поворачивать']] },
      { k: 'flip', t: 'select', label: 'Отражение', options: [['none', 'Не отражать'], ['h', 'Слева направо'], ['v', 'Сверху вниз']] },
    ],
    defaults: { turn: '90', flip: 'none' }, run: op('turnImage'),
  },
  {
    id: 'image-convert', title: 'Сменить формат картинок', group: 'image', takes: IMAGE, mode: 'each', action: 'Преобразовать', preview: 'weight',
    lead: 'Преобразует HEIC, WebP, AVIF, TIFF, SVG, GIF и BMP в формат, который откроется везде.', words: 'конвертировать jpg png webp tiff айфон heic в jpg svg avif',
    fields: [
      { k: 'format', t: 'seg', label: 'Во что', options: [['jpeg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP'], ['tiff', 'TIFF']] },
      { k: 'quality', t: 'slider', label: 'Качество', min: 0.3, max: 1, step: 0.01, show: (v) => `${Math.round(v * 100)}%`, when: (o) => o.format === 'jpeg' || o.format === 'webp' },
      { k: 'back', t: 'color', label: 'Цвет вместо прозрачного', colors: ['#ffffff', '#f5f5f7', '#000000'], when: (o) => o.format === 'jpeg' },
    ],
    defaults: { format: 'jpeg', quality: 0.9, back: '#ffffff' }, run: op('convertImage'),
  },
  {
    id: 'image-watermark', title: 'Водяной знак на картинки', group: 'image', takes: IMAGE, mode: 'each', action: 'Добавить знак', preview: 'picture',
    lead: 'Подписывает фотографии текстом или логотипом, со всеми видами наложения.', words: 'логотип подпись автор копирайт защита фото watermark',
    fields: [
      { k: 'kind', t: 'seg', label: 'Что поставить', options: [['text', 'Текст'], ['image', 'Картинку']] },
      { k: 'text', t: 'area', label: 'Текст', rows: 2, when: (o) => o.kind === 'text' },
      { k: 'image', t: 'asset', label: 'Картинка', types: ['image', 'stamp', 'clip', 'signature'], when: (o) => o.kind === 'image' },
      { ...font, when: (o) => o.kind === 'text' }, { k: 'bold', t: 'check', label: 'Жирный', when: (o) => o.kind === 'text' }, { k: 'color', t: 'color', label: 'Цвет', colors: ['#ffffff', '#000000', '#ffd60a', '#ff3b30', '#0071e3'], when: (o) => o.kind === 'text' },
      { k: 'layout', t: 'seg', label: 'Расположение', options: [['one', 'Один'], ['tile', 'Сеткой']] },
      { k: 'anchor', t: 'anchor', label: 'Место на картинке', when: (o) => o.layout === 'one' },
      { k: 'size', t: 'slider', label: 'Ширина', min: 0.05, max: 1.2, step: 0.01, show: (v) => t`${Math.round(v * 100)}% картинки` },
      { k: 'gap', t: 'slider', label: 'Расстояние', min: 0.02, max: 0.5, step: 0.01, show: (v) => `${Math.round(v * 100)}%`, when: (o) => o.layout === 'tile' },
      { k: 'angle', t: 'slider', label: 'Наклон', min: -90, max: 90, step: 1, show: (v) => `${v}°` }, opacity, blend,
    ],
    defaults: { kind: 'text', text: '© Ваше имя', font: 'arial', bold: true, color: '#ffffff', layout: 'one', anchor: 'br', size: 0.3, gap: 0.12, angle: 0, opacity: 0.7, blend: 'normal' },
    run: op('markImage', (o) => ({ ...o, image: o.kind === 'image' ? bytesOf(o.image, t('Выберите картинку для водяного знака')) : undefined })),
  },
  {
    id: 'image-hide', title: 'Скрыть часть картинки', group: 'image', takes: IMAGE, mode: 'each', action: 'Скрыть||часть картинки', preview: 'picture', pick: 'areas',
    lead: 'Закрашивает или размывает лица, номера и переписку. Вернуть скрытое из файла нельзя.', words: 'размыть лицо замазать номер машины цензура блюр blur пикселизация закрасить скриншот',
    fields: [
      { k: 'look', t: 'seg', label: 'Чем скрыть', options: [['fill', 'Закрасить||часть картинки'], ['blur', 'Размыть'], ['pixels', 'Клетками']] },
      { k: 'color', t: 'color', label: 'Цвет', colors: ['#000000', '#ffffff', '#8e8e93', '#ffd60a'], when: (o) => o.look === 'fill' },
      { k: 'cells', t: 'slider', label: 'Сколько останется видно', min: 1, max: 14, step: 1, show: (v) => (v < 4 ? t('почти ничего') : v < 9 ? t('общие пятна') : t('узнаваемо')), when: (o) => o.look !== 'fill' },
      { k: 'round', t: 'check', label: 'Овалом, удобно для лиц' },
      { k: '_', t: 'note', text: 'Проведите по картинке, чтобы обвести место. Рамок может быть сколько угодно, у каждой картинки свои.' },
      { k: '_2', t: 'note', text: 'Номера, пароли и подписи лучше закрашивать: короткую надпись под размытием иногда удаётся угадать.', when: (o) => o.look !== 'fill' },
    ],
    defaults: { look: 'fill', color: '#000000', cells: 5, round: false },
    run: async ([f], o, c) => await call('hideInImage', [f, { areas: o.areas?.[areaKey(f)] ?? [], look: o.look, cells: o.cells, color: o.color, round: o.round }], { signal: c.signal, onProgress: c.progress }),
  },
]);

/* ---------- Общее для документов ---------- */

function docFields(extra: FieldDef[]): FieldDef[] {
  return [{ k: 'paper', t: 'paper', label: 'Бумага' }, { k: 'landscape', t: 'check', label: 'Альбомная' }, mmField('margin', 'Поля', 60), font, { k: 'size', t: 'number', label: 'Кегль', min: 6, max: 30, step: 0.5, unit: 'пт' }, { k: 'numbers', t: 'check', label: 'Номера страниц' }, ...extra];
}

function docDefaults(extra: Opts): Opts {
  return { paper: 'A4', landscape: false, margin: 18, font: 'arial', size: 11, numbers: false, ...extra };
}

function documentRun(exts: string[]): Tool['run'] {
  return async (files, o, ctx) => {
    const { documentToPdf } = await import('@/services/documents');
    const f = files[0];
    const ext = extOf(f.name);
    if (!exts.includes(ext)) throw new UserError(t`«${f.name}»: этот инструмент понимает ${exts.map((e) => e.toUpperCase()).join(', ')}`);
    const { nearby } = await import('@/services/any-to-pdf');
    return documentToPdf(f.name, f.bytes, o as never, await nearby(), ctx);
  };
}

/** Картинку сначала кладём на страницу */
export async function asPdf(f: PdfFile, ctx: ToolCtx): Promise<PdfFile> {
  if (String.fromCharCode(...f.bytes.subarray(0, 1024)).includes('%PDF-')) return f;
  const [r] = await call('imagesToPdf', [[f], { paper: 'fit', orientation: 'auto', margin: 0, fit: 'contain', look: 'none', perPage: 1, separate: false, name: baseName(f.name) }], { signal: ctx.signal });
  return { name: `${baseName(f.name)}.pdf`, bytes: r.bytes, warn: r.warn };
}

const byId = new Map(TOOLS.map((t) => [t.id, t]));
export const toolById = (id: string | undefined) => (id ? byId.get(id) : undefined);

const fill = () => { toolById('paper')!.defaults.week = weekStart(); };
fill();
onLang(fill);

/** Инструменты, которых нет в списке операций: у них свои большие экраны */
export const PLACES = texts([
  { id: 'view', title: 'Просмотр', href: '#/view', lead: 'Чтение документа, маркер, заметки на полях, измерения на чертежах, поиск, оглавление и показ на весь экран.', words: 'читать читалка открыть смотреть просмотреть выделить цветом маркером комментарий reader viewer acrobat adobe измерить линейка длина площадь масштаб чертёж план' },
  { id: 'editor', title: 'Редактор', href: '#/editor', lead: 'Правка текста, подписи, печати, вырезки и наложения на самой странице.', words: 'редактировать править edit нарисовать написать' },
  { id: 'pages', title: 'Собрать страницы', href: '#/pages', lead: 'Все страницы всех файлов на одном столе: перетаскивайте из документа в документ.', words: 'организовать переставить перетащить порядок' },
  { id: 'scenario', title: 'Сценарии', href: '#/scenarios', lead: 'Цепочка действий, которая выполняется над пачкой файлов одной кнопкой.', words: 'автоматизация пайплайн пакет макрос наблюдать за папкой' },
]);

export const filesWord = (n: number) => `${n} ${plural(n, 'файл', 'файла', 'файлов')}`;
