/** Справка в терминале. Пишется из тех же полей, что и команда, поэтому не отстаёт от инструментов. */
import { REDACT_LABELS } from '@/app/labels';
import { presets, type Scenario } from '@/app/scenarios';
import { inline, num, proper, t, texts } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { toolById } from '@/tools/registry';
import type { FileKind } from '@/core/kinds';
import { GROUPS, type Tool } from '@/tools/types';
import { optionsOf, runnable, ways, type Option } from './options';

/* ---------- Строки по ширине окна ---------- */

/** Перенести по словам. Длинное слово, которое не влезает целиком, остаётся как есть */
function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (const w of part.split(/ +/).filter(Boolean)) {
      if (line && line.length + 1 + w.length > width) {
        out.push(line);
        line = w;
      } else line = line ? `${line} ${w}` : w;
    }
    out.push(line);
  }
  return out;
}

/** Две колонки: слева как пишется, справа что это. Слово, которому слева тесно, занимает свою строку */
function table(rows: [left: string, right: string][], width: number, indent = 2, most = 24): string {
  const left = Math.min(most, Math.max(...rows.map(([a]) => a.length)));
  const pad = ' '.repeat(indent);
  return rows.map(([a, b]) => {
    const lines = wrap(b, Math.max(20, width - indent - left - 2));
    if (!lines[0]) return pad + a;
    const first = a.length > left ? [`${pad}${a}`, `${pad}${' '.repeat(left + 2)}${lines[0]}`] : [`${pad}${a.padEnd(left + 2)}${lines[0]}`];
    return [...first, ...lines.slice(1).map((x) => (x ? `${pad}${' '.repeat(left + 2)}${x}` : ''))].join('\n');
  }).join('\n');
}

/** Неразрывными пробелами держатся вместе колонки и знаки препинания, а в терминал идут обычные */
const page = (parts: (string | false | undefined)[]) => parts.filter(Boolean).join('\n\n').replaceAll('\u00a0', ' ');
const section = (title: string, body: string) => `${title}\n${body}`;

/* ---------- Общая ---------- */

const common = (): [string, string][] => [
  [`-o, --out <${t('место')}>`, `${t('Файл или папка для результата. Без этого он ложится рядом с исходным файлом.')} ${t('«-» отдаёт его следующей программе.')}`],
  ['--overwrite', t('Заменять готовые файлы. Без этого результат получит свободное имя.')],
  [`--password <${t('пароль')}>`, t('Чем открыть защищённые файлы. Пароль можно держать и в переменной LISTO_PASSWORD.')],
  ['-q, --quiet', t('Писать только об ошибках.')],
];

export function about(version: string, width: number): string {
  const [files, one] = [t('файлы…'), t('Договор')];
  return page([
    `Listo ${version}. ${t('Инструменты для PDF без окна программы.')}`,
    `  listo <${t('инструмент')}> ${files} [${t('параметры')}]\n  listo run <${t('сценарий')}> ${files}`,
    section(t('Примеры'), [
      `  listo merge ${one}.pdf ${t('Приложение')}.pdf -o ${t('Всё')}.pdf`,
      `  listo compress *.pdf --level strong -o ${t('Сжатые')}`,
      `  listo run ready-send ${one}.docx`,
    ].join('\n')),
    section(t('Команды'), table([
      ['listo tools', t('Все инструменты.')],
      [`listo help <${t('инструмент')}>`, t('Что умеет инструмент и какие у него параметры.')],
      ['listo workflows', t('Ваши сценарии и готовые.')],
      ['listo', t('Открыть окно программы.')],
      [`listo <${t('файл')}>`, t('Открыть файл в окне программы.')],
      ['listo --version', t('Номер версии.')],
    ], width, 2, 30)),
    section(t('Параметры любого инструмента'), table(common(), width)),
  ]);
}

export function toolList(width: number): string {
  const all = runnable();
  const left = Math.max(...all.map((x) => x.id.length));
  return page([
    ...GROUPS.map(([id, title]) => {
      const list = all.filter((x) => x.group === id);
      return !!list.length && section(title, table(list.map((x) => [x.id.padEnd(left), x.title]), width));
    }),
    wrap(t`Подробнее об инструменте: ${'listo help merge'}`, width).join('\n'),
  ]);
}

/* ---------- Один инструмент ---------- */

/** Что писать после имени параметра */
const KINDS: Record<string, string> = texts({
  text: 'текст||значение', area: 'текст||значение', template: 'текст||значение', password: 'пароль', number: 'число', slider: 'число', color: 'цвет', pages: 'страницы', file: 'файл', files: 'файл', asset: 'файл', langs: 'языки', patterns: 'что', layers: 'слой', place: 'место',
});
const FILES: Record<string, string> = texts({ pdf: 'PDF', image: 'картинки', office: 'документы Word, Excel и PowerPoint', text: 'текст, Markdown, HTML, письма и книги', data: 'таблицы CSV', other: 'любые' });

/** Какие файлы берёт инструмент */
export const kindList = (takes: FileKind[]) => takes.map((k) => FILES[k]).join(', ');

const kindOf = (o: Option) => (o.values ? t('вариант') : KINDS[o.field.t] ?? t('текст||значение'));
const written = (o: Option) => (o.check ? `--[no-]${o.name}` : `--${o.name} <${kindOf(o)}>`);

/** Как написать то, что стоит само. Пустое не называем */
function usual(o: Option, v: unknown): string {
  if (o.check) return v ? t('да') : t('нет');
  if (o.values) return o.values.find(([, x]) => x === v)?.[0] ?? '';
  if (o.field.t === 'slider' && o.field.min >= 0 && o.field.max <= 1) return `${Math.round(Number(v) * 100)}%`;
  if (typeof v === 'number') return num(v);
  if (Array.isArray(v)) return v.join(',');
  return typeof v === 'string' && v.length < 40 ? v.replace(/^#/, '') : '';
}

const stop = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);

function describe(o: Option, tool: Tool): string {
  const f = o.field;
  const lines = [stop(o.name === 'hide' && f.t === 'layers' ? t('Спрятать слой') : f.t === 'layers' ? t('Показать слой') : f.label ?? '')];
  const add = (s: string) => { lines[0] += ` ${s}`; };
  if (f.hint) add(stop(f.hint));
  if (f.t === 'number' && f.min !== undefined && f.max !== undefined) add(stop(f.unit ? t`От ${num(f.min)} до ${num(f.max)} ${f.unit}` : t`От ${num(f.min)} до ${num(f.max)}`));
  if (f.t === 'slider') add(stop(f.min >= 0 && f.max <= 1 ? t`От ${`${Math.round(f.min * 100)}%`} до ${`${Math.round(f.max * 100)}%`}` : t`От ${num(f.min)} до ${num(f.max)}`));
  if (o.check && f.t === 'seg') add(stop(f.options.map(([v, title]) => `--${v ? '' : 'no-'}${o.name} ${inline(title)}`).join(', ')));
  if (f.t === 'pages') add(t('Например 1-3, 5, 8-.'));
  if (f.t === 'color') add(t('Шесть знаков, например bf3420.'));
  if (o.many && f.t !== 'place') add(t('Можно повторить.'));
  const now = usual(o, tool.defaults[f.k]);
  if (now) add(stop(t`По умолчанию: ${now}`));
  else if (f.t === 'pages') add(t('По умолчанию все.'));
  if (o.only?.length) add(stop(t`Только с ${ways(o.only)}`));
  if (f.t === 'template') lines.push(f.tokens.map(([k, title]) => `${k} ${inline(title)}`).join(', '));
  if (f.t === 'langs') lines.push(OCR_LANGS.map(([k, title]) => `${k} ${proper(title)}`).join(', '));
  if (f.t === 'patterns') lines.push(REDACT_LABELS.map(([k, title]) => `${k} ${inline(title)}`).join(', '));
  if (o.values) {
    const long = o.values.some(([, , title]) => title) && o.values.length < 12;
    const left = Math.max(...o.values.map(([name]) => name.length));
    if (long) lines.push(...o.values.map(([name, , title]) => (title ? name.padEnd(left + 2, '\u00a0') + title : name)));
    else lines.push(o.values.map(([name, , title]) => (title && f.t === 'blend' ? `${name} ${inline(title)}` : name)).join(', '));
  }
  return lines.join('\n');
}

export function manual(tool: Tool, width: number): string {
  const options = optionsOf(tool);
  const sites = tool.id === 'url-to-pdf';
  const what = sites ? ` <${t('адрес')}>` : tool.mode === 'none' ? '' : ` ${t('файлы…')}`;
  // В окне порядок меняют мышью, а здесь его задают сами слова команды
  const lead = tool.id === 'merge' ? t('Складывает файлы в один PDF: документы, картинки, таблицы вперемешку. Они идут в том порядке, в каком вы их назвали, а файлы из папки — по номерам и алфавиту.') : tool.lead;
  return page([
    wrap(`${tool.title}\n${lead}`, width).join('\n'),
    `  listo ${tool.id}${what} [${t('параметры')}]`,
    !!tool.takes.length && wrap(t`Берёт: ${kindList(tool.takes)}.`, width).join('\n'),
    !!options.length && section(t('Параметры'), table(options.map((o) => [written(o), describe(o, tool)]), width, 2, 26)),
    wrap(t`Общие параметры, такие как -o и --password: ${'listo help'}`, width).join('\n'),
  ]);
}

/* ---------- Сценарии ---------- */

const chain = (s: Scenario) => s.steps.map((x) => toolById(x.tool)?.title ?? x.tool).join(' → ');

export function flowList(own: Scenario[], width: number): string {
  const ready = presets();
  return page([
    !!own.length && section(t('Ваши сценарии'), own.map((s) => `  ${s.name}\n${wrap(chain(s), width - 6).map((x) => `      ${x}`).join('\n')}`).join('\n')),
    section(t('Готовые'), table(ready.map((s) => [s.id, `${s.name}\n${chain(s)}`]), width)),
    wrap(t`Запустить: ${`listo run ready-send ${t('Договор')}.docx`}`, width).join('\n'),
  ]);
}
