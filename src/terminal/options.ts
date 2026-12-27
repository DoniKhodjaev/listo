/**
 * Команда в терминале: listo merge a.pdf b.pdf --no-bookmarks -o all.pdf
 *
 * Свой список параметров здесь не ведём: их имена, значения и границы берутся из тех же полей, что человек видит в окне,
 * поэтому новый инструмент сразу работает и отсюда. Имена команд и параметров английские на любом языке программы,
 * чтобы написанное однажды работало на всех компьютерах.
 */
import { UserError } from '@/core/env';
import { FONT_FAMILIES } from '@/core/fonts';
import { PAPER, parsePages } from '@/core/pages';
import { rank } from '@/app/find';
import { REDACT_LABELS } from '@/app/labels';
import { colon, inline, num, quoted, t } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { BLENDS } from '@/tools/blends';
import { TOOLS, toolById } from '@/tools/registry';
import type { FieldDef, Opts, Tool } from '@/tools/types';

/** Команду написали не так: запускать нечего, код выхода 2 */
export class Misuse extends UserError {
  constructor(message: string) {
    super(message, 'usage');
  }
}

/** Место на листе или картинке. В окне его показывают мышью, а здесь пишут в процентах от левого верхнего угла. */
interface Place {
  k: 'area' | 'spot';
  t: 'place';
  label: string;
  hint?: string;
  many?: boolean;
  when?: (o: Opts) => boolean;
}

export interface Option {
  /** Как пишется, без двух дефисов: pad-odd */
  name: string;
  field: FieldDef | Place;
  /** Готовые варианты: как пишется, что получит инструмент, как это названо в окне */
  values?: [name: string, value: string, title: string][];
  /** Галочка: значение не нужно, выключает её --no-… */
  check?: boolean;
  /** Можно повторить несколько раз */
  many?: boolean;
  /** С чем работает, если работает не всегда: любое из этого */
  only?: string[];
}

export interface Command {
  what: 'help' | 'version' | 'tools' | 'workflows' | 'tool' | 'run';
  tool?: Tool;
  /** Имя сценария */
  name?: string;
  /** Настройки инструмента. Файлов в них ещё нет: они в paths */
  opts: Opts;
  paths: { key: string; words: string[]; many: boolean }[];
  files: string[];
  /** Папка или файл для результата, «-» отдаёт его следующей программе */
  out?: string;
  overwrite: boolean;
  quiet: boolean;
  /** Чем открыть защищённые исходники */
  password?: string;
  /** Пароли для шагов сценария: в самом сценарии их не хранят */
  secrets: Record<string, string>;
}

export const COMMANDS = ['help', 'tools', 'workflows', 'run', 'version'] as const;
/** Эти параметры есть у каждой команды. Свой password только у сертификата: исходников, которые им открывать, там нет */
export const GLOBAL = ['out', 'overwrite', 'password', 'quiet', 'help'];

/** Что инструмент делает сам, без своего экрана */
export const runnable = (): Tool[] => TOOLS.filter((x) => x.run && !x.screen);

/* ---------- Какие параметры есть ---------- */

const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
/** Слово password занято паролем исходников */
const OWN: Record<string, Record<string, string>> = { sign: { password: 'pfx-password' } };
/** Значения, которые в командной строке пришлось бы брать в кавычки или считать самому */
const SAID: Record<string, string> = {
  ';': 'semicolon', ',': 'comma', '\t': 'tab',
  'ratio 0': 'any', 'ratio 1': '1:1', 'ratio 1.33333': '4:3', 'ratio 1.5': '3:2', 'ratio 1.77778': '16:9', 'ratio 0.75': '3:4', 'ratio 0.66667': '2:3', 'ratio 0.5625': '9:16', 'ratio 0.77778': '35:45',
};
const ANCHORS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];

const isCheck = (f: Option['field']) => f.t === 'check' || (f.t === 'seg' && f.options.length === 2 && f.options.some(([v]) => v === ''));

function valuesOf(f: Option['field']): Option['values'] {
  const list = (all: readonly (readonly [string, string])[]) => all.map(([v, title]): [string, string, string] => [SAID[v] ?? SAID[`${f.k} ${v}`] ?? v, v, title]);
  switch (f.t) {
    case 'select': case 'seg': return isCheck(f) ? undefined : list(f.options);
    case 'paper': return list([...(f.extra ?? []), ...Object.keys(PAPER).map((k) => [k, ''] as const)]);
    case 'font': return list(FONT_FAMILIES.map((x) => [x.id, x.title]));
    case 'blend': return list(BLENDS.flatMap((g) => g.options));
    case 'anchor': return list(ANCHORS.map((a) => [a, '']));
    default: return undefined;
  }
}

/** Рамку и точку инструмент ждёт от мыши */
function places(tool: Tool): Place[] {
  const hint = t('Четыре числа через запятую: слева, сверху, ширина и высота. Всё в процентах от размера.');
  if (tool.pick === 'spot') return [{ k: 'spot', t: 'place', label: t('Точка на листе'), hint: t('Два числа через запятую: слева и сверху, в процентах от размера листа.'), when: (o) => o.where === 'spot' }];
  if (tool.pick === 'areas') return [{ k: 'area', t: 'place', label: t('Рамка вокруг того, что скрыть'), hint: `${hint} ${t('Можно повторить.')}`, many: true }];
  return tool.pick ? [{ k: 'area', t: 'place', label: t('Рамка: останется то, что внутри'), hint, when: (o) => o.mode === 'area' }] : [];
}

const switches = (f: Option['field']): unknown[] => (f.t === 'check' ? [true, false] : valuesOf(f)?.map(([, v]) => v) ?? []);

/** Какой другой параметр и с какими значениями включает этот. o — настройки, которые есть сейчас */
function gate(fields: Option['field'][], f: Option['field'], o: Opts): { by: Option['field']; values: unknown[] } | undefined {
  if (!f.when) return undefined;
  for (const by of fields) {
    if (by.k === f.k) continue;
    const all = switches(by);
    const values = all.filter((v) => f.when!({ ...o, [by.k]: v }));
    if (values.length && values.length < all.length) return { by, values };
  }
  return undefined;
}

/** Адреса сайтов пишут без имени параметра, как файлы */
const bare = (tool: Tool, f: FieldDef) => tool.id === 'url-to-pdf' && f.k === 'url';
const fieldsOf = (tool: Tool): Option['field'][] => [...tool.fields.filter((f) => f.t !== 'note' && !bare(tool, f)), ...places(tool)];
const nameOf = (tool: Tool, f: Option['field']) => OWN[tool.id]?.[f.k] ?? kebab(f.k);
/** Как написать, что этот параметр выбран так */
const said = (tool: Tool, f: Option['field'], v: unknown) => (f.t === 'check' ? `--${v ? '' : 'no-'}${nameOf(tool, f)}` : `--${nameOf(tool, f)} ${valuesOf(f)!.find(([, x]) => x === v)![0]}`);

/** Несколько способов одной строкой: --format jpeg или webp */
export function ways(list: string[]): string {
  const [head] = /^--\S+ /.exec(list[0]) ?? [''];
  const words = list.map((x, i) => (i && head && x.startsWith(head) ? x.slice(head.length) : x));
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} ${t('или')} ${words.at(-1)}` : words[0];
}

export function optionsOf(tool: Tool): Option[] {
  const fields = fieldsOf(tool);
  return fields.flatMap((f): Option[] => {
    const need = gate(fields, f, tool.defaults);
    const one: Option = {
      name: nameOf(tool, f), field: f, values: valuesOf(f), only: need?.values.map((v) => said(tool, need.by, v)),
      check: isCheck(f), many: f.t === 'area' || f.t === 'files' || f.t === 'layers' || (f.t === 'place' && f.many),
    };
    return f.t === 'layers' ? [one, { ...one, name: 'hide' }] : [one];
  });
}

/* ---------- Значения ---------- */

const YES = /^(?:yes|true|on|1|да)$/i;
const NO = /^(?:no|false|off|0|нет)$/i;
/** Коды из двух букв привычнее, а у Tesseract они из трёх */
const TWO: Record<string, string> = Object.fromEntries(('ru:rus en:eng uk:ukr be:bel kk:kaz uz:uzb ky:kir tg:tgk tt:tat az:aze hy:hye ka:kat de:deu fr:fra es:spa it:ita pt:por pl:pol cs:ces sk:slk nl:nld sv:swe no:nor nb:nor da:dan fi:fin '
  + 'et:est lv:lav lt:lit hu:hun ro:ron bg:bul sr:srp hr:hrv sl:slv el:ell tr:tur he:heb ar:ara fa:fas hi:hin th:tha vi:vie id:ind zh:chi_sim ja:jpn ko:kor la:lat ca:cat gl:glg eu:eus bs:bos sq:sqi is:isl af:afr ms:msa tl:fil').split(' ').map((x) => x.split(':')));

/** Число: точка и запятая значат одно и то же, а долю можно написать в процентах */
function numberOf(word: string, f: Extract<FieldDef, { t: 'number' | 'slider' }>, flag: string): number {
  const share = f.t === 'slider' && f.min >= 0 && f.max <= 1;
  const percent = share && word.endsWith('%');
  const v = Number((percent ? word.slice(0, -1) : word).replace(',', '.')) / (percent ? 100 : 1);
  if (word.trim() && Number.isFinite(v) && v >= (f.min ?? -Infinity) && v <= (f.max ?? Infinity)) return v;
  const range = f.min === undefined || f.max === undefined ? t`${flag}: нужно число` : t`${flag}: нужно число от ${num(f.min)} до ${num(f.max)}`;
  throw new Misuse(share ? t`${range}, можно в процентах: 50%` : range);
}

function placeOf(word: string, f: Place, flag: string) {
  const all = word.split(/[,;\s]+/).filter(Boolean).map((x) => Number(x.replace('%', '')) / 100);
  const [x, y, w = 0, h = 0] = all;
  if (all.length !== (f.k === 'spot' ? 2 : 4) || !all.every((v) => v >= 0) || x + w > 1.0001 || y + h > 1.0001 || (f.k === 'area' && !(w && h))) {
    throw new Misuse(f.k === 'spot' ? t`${flag}: нужны два числа от 0 до 100 через запятую, например 70,85` : t`${flag}: нужны четыре числа через запятую, например 10,10,50,30. Рамка не должна выходить за край`);
  }
  return f.k === 'spot' ? { x, y } : { x, y, w, h };
}

/** Одно написанное слово → значение, которого ждёт инструмент */
export function valueOf(tool: Tool, o: Option, word: string, flag = `--${o.name}`): unknown {
  const f = o.field;
  if (o.check) {
    if (!YES.test(word) && !NO.test(word)) throw new Misuse(t`${flag} принимает yes или no`);
    return f.t === 'check' ? YES.test(word) : YES.test(word) ? '1' : '';
  }
  if (o.values) {
    const w = word.trim().toLowerCase();
    const hit = o.values.find(([name, v]) => name.toLowerCase() === w || v.toLowerCase() === w || v === word);
    if (!hit) throw new Misuse(t`${flag} не бывает ${quoted(word)}. Варианты: ${o.values.map(([name]) => name).join(', ')}`);
    return hit[1];
  }
  switch (f.t) {
    case 'number': case 'slider': return numberOf(word, f, flag);
    case 'place': return placeOf(word, f, flag);
    case 'color': {
      if (f.none && word === 'none') return '';
      const hex = /^#?([\da-f]{3}|[\da-f]{6})$/i.exec(word)?.[1].toLowerCase();
      if (!hex) throw new Misuse(t`${flag}: нужен цвет из шести знаков, например bf3420`);
      return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`;
    }
    case 'langs': case 'patterns': {
      const known = (f.t === 'langs' ? OCR_LANGS : REDACT_LABELS).map(([k]) => k);
      return word.split(/[,+\s]+/).filter((x) => x && x !== 'none').map((x) => {
        const k = x.toLowerCase();
        const code = f.t === 'langs' ? TWO[k] ?? k : k;
        if (!known.includes(code)) throw new Misuse(f.t === 'langs' ? t`${flag} не бывает ${quoted(x)}. Список языков: listo help ${tool.id}` : t`${flag} не бывает ${quoted(x)}. Варианты: ${known.join(', ')}`);
        return code;
      });
    }
    case 'pages': {
      try {
        parsePages(word, 100_000);
      } catch (e) {
        throw new Misuse(colon(flag, (e as Error).message));
      }
      return word;
    }
    default: return word;
  }
}

/* ---------- Разбор ---------- */

/** Похожее слово: опечатка в одну-две буквы или недописанный конец */
export function near(word: string, all: string[]): string | undefined {
  const far = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  };
  const w = word.toLowerCase();
  const best = all.map((x) => ({ x, n: x.startsWith(w) && w.length > 2 ? 0 : far(w, x) })).sort((a, b) => a.n - b.n)[0];
  return best && best.n <= Math.max(1, Math.floor(w.length / 3)) ? best.x : undefined;
}
const maybe = (x: string | undefined) => (x ? ` ${t`Возможно, вы имели в виду ${x}.`}` : '');

function toolFor(word: string): Tool {
  const tool = toolById(word.toLowerCase());
  // listo договор.pdf открывает окно, desktop/start.mjs. Сюда доходит только имя, под которым файла нет
  if (/[./\\]/.test(word)) throw new Misuse(colon(word, t('такого файла нет')));
  if (!tool) {
    const all = runnable();
    // Опечатка в имени, а если не она, ищем по смыслу: «склеить» это merge
    const like = near(word, [...all.map((x) => x.id), ...COMMANDS]) ?? rank(all.map((x) => ({ id: x.id, title: x.title, words: x.words ?? '', lead: x.lead })), word)[0]?.id;
    throw new Misuse(`${t`Команды ${word} нет.`}${maybe(like)} ${t('Все инструменты: listo tools')}`);
  }
  if (!tool.run || tool.screen) throw new Misuse(t`${quoted(tool.title)} работает только в окне программы`);
  return tool;
}

interface Walk {
  /** Параметр: как написан, имя и значение после знака равенства */
  on(flag: string, name: string, value: string | undefined, next: () => string): void;
  word(w: string): void;
}

/** Пройти по словам и отличить параметры от файлов */
function walk(words: string[], { on, word }: Walk): void {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === '--') return words.slice(i + 1).forEach(word);
    const m = /^(--([^=]+))(?:=([\s\S]*))?$/.exec(w) ?? /^((-[a-z]))$/i.exec(w);
    if (!m) {
      word(w);
      continue;
    }
    const [, flag, name, value] = m;
    on(flag, name, value, () => {
      const v = value ?? words[++i];
      // Отрицательное число и «страницы до второй» начинаются с дефиса, но это значения
      if (v === undefined || (value === undefined && /^(?:--|-[a-z]$)/i.test(v))) throw new Misuse(t`После ${flag} нужно значение`);
      return v;
    });
  }
}

/** Общие параметры. true: это был один из них */
function common(c: Command, name: string, next: () => string): boolean {
  if (name === 'out' || name === '-o') c.out = next();
  else if (name === 'overwrite') c.overwrite = true;
  else if (name === 'quiet' || name === '-q') c.quiet = true;
  else if (name === 'password') c.password = next();
  else if (name === 'help' || name === '-h') c.what = 'help';
  else return false;
  return true;
}

type Secret = (name: string) => string | undefined;
/** Пароль из переменной не попадает ни в историю команд, ни в список процессов */
const variable = (option: string) => `LISTO_${option.toUpperCase().replaceAll('-', '_')}`;

const empty = (what: Command['what']): Command => ({ what, opts: {}, paths: [], files: [], overwrite: false, quiet: false, secrets: {} });

/** @param secret переменная окружения с паролем */
export function parse(words: string[], secret: Secret = () => undefined): Command {
  const [first, ...rest] = words;
  if (!first || first === 'help' || first === '-h' || first === '--help') {
    // О самих командах, таких как run, рассказывает общая справка
    const tool = rest.find((w) => !w.startsWith('-') && !COMMANDS.some((x) => x === w));
    return { ...empty('help'), tool: tool ? toolFor(tool) : undefined };
  }
  if (first === '--version' || first === 'version') return empty('version');
  if (first === 'tools' || first === 'workflows') return empty(first);
  const c = first === 'run' ? workflow(rest, secret) : single(toolFor(first), rest, secret);
  c.password ??= secret(variable('password'));
  return c;
}

const passwords = [...new Set(TOOLS.flatMap((x) => x.fields.filter((f) => f.t === 'password').map((f) => nameOf(x, f))))].filter((n) => n !== 'password');

/** Пароли из команды для шага сценария */
export function secretsOf(tool: Tool | undefined, secrets: Record<string, string>): Opts {
  return Object.fromEntries((tool?.fields ?? []).filter((f) => f.t === 'password' && secrets[nameOf(tool!, f)] !== undefined).map((f) => [f.k, secrets[nameOf(tool!, f)]]));
}

function workflow(words: string[], secret: Secret): Command {
  const c = empty('run');
  walk(words, {
    on(flag, name, _value, next) {
      if (common(c, name, next)) return;
      if (!passwords.includes(name)) throw new Misuse(`${t`У listo run нет параметра ${flag}.`} ${t('Настройки шагов меняют в самом сценарии.')}`);
      c.secrets[name] = next();
    },
    word(w) { if (c.name === undefined) c.name = w; else c.files.push(w); },
  });
  if (c.what === 'help') return c;
  if (!c.name) throw new Misuse(t('Напишите имя сценария. Список: listo workflows'));
  if (!c.files.length) throw new Misuse(t`Напишите, какие файлы взять. Пример: ${`listo run "${c.name}" ${t('Договор')}.pdf`}`);
  for (const n of passwords) if (c.secrets[n] === undefined && secret(variable(n)) !== undefined) c.secrets[n] = secret(variable(n))!;
  return c;
}

const EXAMPLE = { pdf: 'pdf', image: 'jpg', office: 'docx', text: 'txt', data: 'csv', other: 'pdf' };

function single(tool: Tool, words: string[], secret: Secret): Command {
  const c: Command = { ...empty('tool'), tool, opts: structuredClone(tool.defaults) };
  const options = optionsOf(tool);
  const byName = new Map(options.map((o) => [o.name, o]));
  /** Что назвал сам человек */
  const given = new Map<string, Option>();

  walk(words, {
    on(flag, name, value, next) {
      const off = /^no-(.+)$/.exec(name)?.[1];
      const find = (n: string) => byName.get(n) ?? byName.get(kebab(n));
      const o = find(name) ?? (off !== undefined && value === undefined && find(off)?.check ? find(off) : undefined);
      if (!o) {
        if (common(c, name, next)) return;
        const like = near(name, [...byName.keys(), ...GLOBAL]);
        throw new Misuse(`${t`У listo ${tool.id} нет параметра ${flag}.`}${maybe(like && `--${like}`)} ${t`Все параметры: listo help ${tool.id}`}`);
      }
      const again = given.has(o.field.k);
      given.set(o.field.k, o);
      put(o, o.check ? value ?? (find(name) ? 'yes' : 'no') : next(), again);
    },
    word(w) { c.files.push(w); },
  });
  if (c.what === 'help') return c;

  function put(o: Option, word: string, again: boolean): void {
    const f = o.field;
    if (f.t === 'file' || f.t === 'files' || f.t === 'asset') {
      const had = c.paths.find((p) => p.key === f.k);
      if (had) had.words = f.t === 'files' ? [...had.words, word] : [word];
      else c.paths.push({ key: f.k, words: [word], many: f.t === 'files' });
      return;
    }
    const v = valueOf(tool, o, word);
    if (f.t === 'layers') c.opts[f.k] = { ...(again ? c.opts[f.k] : {}), [word]: o.name !== 'hide' };
    else if (f.t === 'area') c.opts[f.k] = again ? `${c.opts[f.k]}\n${v}` : v;
    else if (f.t === 'place' && f.many) c.opts[f.k] = [...(again ? c.opts[f.k] : []), v];
    else c.opts[f.k] = v;
  }

  byExtension(options, c, given);
  settle(tool, c.opts, given);
  // Назвали только свои слова: телефоны и почту скрывать никто не просил
  if (tool.id === 'redact' && given.has('words') && !given.has('patterns')) c.opts.patterns = [];
  for (const f of tool.fields) {
    const v = f.t === 'password' && !given.has(f.k) ? secret(variable(nameOf(tool, f))) : undefined;
    if (v !== undefined) c.opts[f.k] = v;
  }
  sources(tool, c);
  required(tool, c);
  return c;
}

/** Разные записи одного и того же расширения */
const SAME: Record<string, string> = { jpeg: 'jpg', jfif: 'jpg', tif: 'tiff', htm: 'html', markdown: 'md' };
export const plainExt = (ext: string) => SAME[ext.toLowerCase()] ?? ext.toLowerCase();

/** -o лист.webp говорит само за себя: второй раз писать --format webp незачем */
function byExtension(options: Option[], c: Command, given: Map<string, Option>): void {
  const ext = /[^\\/]\.([^.\\/]+)$/.exec(c.out ?? '')?.[1];
  const o = options.find((x) => ['format', 'output'].includes(x.field.k));
  if (!ext || !o || given.has(o.field.k)) return;
  const hit = o.values?.find(([, v]) => plainExt(v) === plainExt(ext));
  if (hit) c.opts[o.field.k] = hit[1];
}

/** Параметр сам включает то, без чего он не работает: --ranges 1-3 значит и --mode ranges */
function settle(tool: Tool, opts: Opts, given: Map<string, Option>): void {
  const fields = fieldsOf(tool);
  const chosen = new Set(given.keys());
  for (const o of given.values()) {
    const f = o.field;
    if (!f.when || f.when(opts)) continue;
    const need = gate(fields, f, opts) ?? gate(fields, f, tool.defaults);
    if (need?.values.length === 1 && !chosen.has(need.by.k)) {
      opts[need.by.k] = need.values[0];
      chosen.add(need.by.k);
    } else {
      throw new Misuse(t`--${o.name} работает только вместе с ${ways(need?.values.map((v) => said(tool, need.by, v)) ?? o.only ?? [])}`);
    }
  }
}

/** Слова без дефисов: файлы, а для сайтов адреса */
function sources(tool: Tool, c: Command): void {
  if (tool.id === 'url-to-pdf') {
    c.opts.url = c.files.splice(0).join('\n');
    if (!c.opts.url) throw new Misuse(t`Напишите адрес страницы. Пример: ${'listo url-to-pdf https://example.com'}`);
  } else if (tool.mode === 'none') {
    if (c.files.length) throw new Misuse(t`listo ${tool.id} не берёт файлов: ${c.files[0]} лишний`);
  } else if (!c.files.length) {
    const name = `${t('Договор')}.${EXAMPLE[tool.takes[0]]}`;
    throw new Misuse(t`Напишите, какие файлы взять. Пример: ${`listo ${tool.id} ${name}${(tool.min ?? 1) > 1 ? ` ${t('Приложение')}.pdf` : ''}`}`);
  }
}

export function lacks(tool: Tool, f: Option['field']): Misuse {
  const name = `--${nameOf(tool, f)}`;
  return new Misuse(t`Не хватает ${name}: ${inline(f.label ?? '')}`);
}

/** Чего не хватает, говорим сразу, а не после получаса работы */
function required(tool: Tool, c: Command): void {
  for (const f of fieldsOf(tool)) {
    if (f.when && !f.when(c.opts)) continue;
    const missing = f.t === 'asset' || f.t === 'file' || f.t === 'files' ? !c.paths.some((p) => p.key === f.k) : f.t === 'place' && !c.opts[f.k];
    if (!missing) continue;
    // Квадрат из середины картинки рамки не требует
    if (tool.id === 'image-crop' && c.opts.ratio !== '0') c.opts.area = { x: 0, y: 0, w: 1, h: 1 };
    else throw lacks(tool, f);
  }
}
