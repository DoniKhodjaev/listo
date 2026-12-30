/**
 * Сверяет тексты программы со словарями src/i18n/en.ts, es.ts и так далее.
 *
 *   node scripts/i18n.mjs            сколько строк переведено на каждый язык и что осталось
 *   node scripts/i18n.mjs --check    то же и ошибка, если что-то не сходится (для CI)
 *   node scripts/i18n.mjs --todo     непереведённые строки в JSON, по файлам (--keys: все строки)
 *   node scripts/i18n.mjs de fr      только эти языки
 *
 * Ключ словаря это русский текст из t('…'), t`…`, texts(…) и plural(…). Русская строка в коде вне этих вызовов считается
 * забытой. Если она нужна именно такой (её сравнивают с данными, или это слово из документа), перед ней пишут пометку: ru в комментарии.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'rolldown/utils';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CYR = /[а-яё]/i;
/** Сайт и страница для телефона написаны на двух языках сразу, phrases.ts состоит из правил русского языка, labels.ts из подписей на всех языках перевода, tongue.ts из примет разных языков, lexicon.ts из словариков для разбора документов, а core/ocr из таблиц похожих букв: переводить их не нужно */
const SKIP = /src\/(landing|phone|i18n|core\/ocr)\/|src\/core\/(phrases|labels|tongue|lexicon)\.ts$/;
/** Кирпичики настроек: русские строки отсюда попадают в таблицу TOOLS и переводятся вместе с ней */
const RAW = /src\/tools\/registry\.ts$/;

export function sources(dir = path.join(ROOT, 'src'), out = []) {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n).replaceAll('\\', '/');
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(n) && !SKIP.test(p)) out.push(p);
  }
  return out;
}

const isFn = (n) => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(n.type);
function walk(node, visit, up = []) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((x) => walk(x, visit, up));
  if (typeof node.type !== 'string' || visit(node, up) === false) return;
  const next = [...up, node];
  for (const k in node) if (!['type', 'start', 'end'].includes(k) && node[k] && typeof node[k] === 'object') walk(node[k], visit, next);
}

const joined = (n) => n.quasis.map((q) => q.value.cooked).reduce((a, x, i) => `${a}{${i - 1}}${x}`);

let found;
/** Все ключи словаря и русские строки, которые в него не попали */
export const collect = () => (found ??= read());
function read() {
  const keys = new Map();
  const loose = [];
  for (const file of sources()) {
    const code = readFileSync(file, 'utf8');
    const { program } = parseSync(path.basename(file), code, { lang: file.endsWith('x') ? 'tsx' : 'ts' });
    const name = path.relative(ROOT, file).replaceAll('\\', '/');
    const line = (at) => code.slice(0, at).split('\n').length;
    const add = (key, at) => { if (!keys.has(key)) keys.set(key, `${name}:${line(at)}`); };
    const callee = (n) => (n?.type === 'CallExpression' ? code.slice(n.callee.start, n.callee.end) : '');
    walk(program, (n, up) => {
      if (/^TS/.test(n.type) && !/^TS(As|Satisfies|NonNull)Expression$/.test(n.type)) return false;
      if (n.type === 'TaggedTemplateExpression' && code.slice(n.tag.start, n.tag.end) === 't') {
        add(joined(n.quasi), n.start);
        walk(n.quasi.expressions, (x, u) => scan(x, [...up, n, ...u]));
        return false;
      }
      return scan(n, up);
    });
    function scan(n, up) {
      if (n.type === 'TaggedTemplateExpression' && code.slice(n.tag.start, n.tag.end) === 't') {
        add(joined(n.quasi), n.start);
        walk(n.quasi.expressions, (x, u) => scan(x, [...up, n, ...u]));
        return false;
      }
      if (callee(n) === 'plural' && n.arguments.length === 4 && n.arguments.slice(1).every((a) => a.type === 'Literal')) {
        add(n.arguments.slice(1).map((a) => a.value).join('|'), n.start);
        walk(n.arguments[0], (x, u) => scan(x, [...up, n, ...u]));
        return false;
      }
      const text = n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'JSXText' ? n.value : n.type === 'TemplateLiteral' ? joined(n) : '';
      if (!CYR.test(text)) return;
      const p = up.at(-1);
      if (/\/\*\s*ru\s*\*\/\s*$/.test(code.slice(Math.max(0, n.start - 12), n.start))) return;
      if (callee(p) === 't' && p.arguments[0] === n) return add(text, n.start);
      // Внутри таблицы ключом служит каждая строка, кроме тех, что лежат в функциях: их переводит t
      const table = up.findLastIndex((x) => callee(x) === 'texts');
      if ((table >= 0 && !up.slice(table).some(isFn)) || (RAW.test(file) && n.type === 'Literal')) return add(text, n.start);
      loose.push(`${name}:${line(n.start)}  ${text.trim().slice(0, 90).replace(/\s+/g, ' ')}`);
    }
  }
  return { keys, loose };
}

const all = (s, re) => (s.match(re) ?? []).sort().join('');
const holes = (s) => all(s, /\{\d\}/g);
/** Метки, которые программа заменяет сама: {page}, {number:3}. Они на всех языках одни и те же. */
const marks = (s) => all(s, /\{(?:page|total|roman|file|title|date|time|number|line|pages|n|text)(?=[:}])/g);
/** Кавычки, которых в этом языке не бывает */
const FOREIGN = { en: /[«»„]/, es: /[«»„]/, pt: /[«»„]/, de: /[«»”]/, fr: /[“”„]/ };
const count = (s, c) => s.split(c).length;

export function verify(dict, lang = 'en') {
  const { keys, loose } = collect();
  const en = dictionary('en');
  const todo = [...keys].filter(([k]) => dict[k] === undefined);
  const wrong = [];
  for (const [k, where] of keys) {
    const v = dict[k];
    if (v === undefined) continue;
    if (holes(k) !== holes(v)) wrong.push(`${where}  подстановки: «${k}» → “${v}”`);
    if (marks(en[k] ?? '') !== marks(v)) wrong.push(`${where}  метки: “${en[k]}” → “${v}”`);
    if (CYR.test(v)) wrong.push(`${where}  русские буквы в переводе: “${v}”`);
    if (k.split('|').length === 3 && !/[|]{2}/.test(k) && v.split('|').length !== 2) wrong.push(`${where}  нужны две формы: “${v}”`);
    if (FOREIGN[lang].test(v) || (['es', 'pt', 'en'].includes(lang) && count(v, '“') !== count(v, '”')) || (lang === 'de' && count(v, '„') !== count(v, '“')) || count(v, '«') !== count(v, '»')) wrong.push(`${where}  кавычки: ${v}`);
  }
  return { keys, loose, todo, wrong, extra: Object.keys(dict).filter((k) => !keys.has(k)) };
}

const FOLDER = path.join(ROOT, 'src/i18n');
export const languages = () => readdirSync(FOLDER).filter((n) => /^[a-z]{2}\.ts$/.test(n)).map((n) => n.slice(0, 2));

const books = new Map();
/** Словарь это простой список пар, поэтому читаем его без сборки */
export function dictionary(lang = 'en') {
  if (books.has(lang)) return books.get(lang);
  const { program } = parseSync(`${lang}.ts`, readFileSync(path.join(FOLDER, `${lang}.ts`), 'utf8'), { lang: 'ts' });
  const out = {};
  walk(program, (n) => { if (n.type === 'Property') out[n.key.value ?? n.key.name] = n.value.type === 'TemplateLiteral' ? joined(n.value) : n.value.value; });
  books.set(lang, out);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const own = args.filter((x) => /^[a-z]{2}$/.test(x));
  let bad = 0;
  for (const lang of own.length ? own : languages()) {
    const r = verify(dictionary(lang), lang);
    if (args.includes('--todo')) {
      console.log(JSON.stringify(r.todo));
    } else if (args.includes('--keys')) {
      console.log(JSON.stringify([...r.keys]));
      break;
    } else {
      const show = (title, list, map = (x) => x) => { if (list.length) console.log(`\n${title}: ${list.length}\n${list.slice(0, 60).map((x) => `  ${map(x)}`).join('\n')}`); };
      console.log(`${lang}  строк: ${r.keys.size}, переведено: ${r.keys.size - r.todo.length}`);
      show('Нет перевода', r.todo, ([k, w]) => `${w}  ${k.slice(0, 100).replace(/\n/g, ' ')}`);
      show('Русский текст мимо словаря', r.loose);
      show('Лишнее в словаре', r.extra);
      show('Ошибки в переводе', r.wrong);
      bad += r.todo.length + r.loose.length + r.extra.length + r.wrong.length;
    }
  }
  if (args.includes('--check') && bad) process.exit(1);
}
