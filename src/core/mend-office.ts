import { strFromU8, strToU8, zipSync } from 'fflate';
import { t } from '@/i18n';
import { UserError, type PdfFile } from './env';
import { isOle, mendOle } from './ole';
import { isZip, openZip } from './zip';

export const hurt = () => t('исходный файл повреждён, в PDF вошло то, что удалось прочитать');

/** Закрыть всё, что в оборванной разметке осталось открытым, и выбросить испорченные метки. null — разметка цела. */
export function closeXml(source: string): string | null {
  const text = source.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\ufffe\uffff]/g, '');
  const mark = /<(?:\?[\s\S]*?\?|!--[\s\S]*?--|!\[CDATA\[[\s\S]*?\]\]|![A-Z][^>]*|(\/?)([A-Za-z_][\w.:-]*)(?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*(\/?))>|<|&(?!#\d+;|#x[\da-fA-F]+;|\w+;)/g;
  const known = new Set(['xml', 'xmlns', ...[...text.matchAll(/\sxmlns:([\w.-]+)\s*=/g)].map((m) => m[1])]);
  /** Имя с приставкой, которую никто не объявил: буква в нём испорчена */
  const alien = (tag: string) => [...tag.matchAll(/(?:<|\s)([\w.-]+):[\w.-]+(?=[\s=/>])/g)].some((m) => !known.has(m[1]));
  const open: string[] = [];
  let out = '';
  let from = 0;
  /** Выбросить кусок и вписать вместо него своё */
  const swap = (at: number, to: number, own = '') => {
    out += text.slice(from, at) + own;
    from = mark.lastIndex = to;
  };
  const close = (keep: number) => open.splice(keep).reverse().map((n) => `</${n}>`).join('');
  for (let m = mark.exec(text); m; m = mark.exec(text)) {
    const [whole, slash, name, single] = m;
    const end = m.index + whole.length;
    if (whole === '&') swap(m.index, end, '&amp;');
    else if (whole === '<') {
      const [a, b] = [text.indexOf('<', end), text.indexOf('>', end)];
      swap(m.index, b >= 0 && (a < 0 || b < a) ? b + 1 : a < 0 ? text.length : a);
    } else if (slash) {
      const at = open.lastIndexOf(name);
      if (at < 0) swap(m.index, end);
      else if (at < open.length - 1) swap(m.index, end, close(at));
      else open.pop();
    } else if (name && alien(whole)) swap(m.index, end);
    else if (name && !single) open.push(name);
  }
  if (!out && !from && !open.length) return text === source ? null : text;
  return out + text.slice(from) + close(0);
}

const OOXML = 'application/vnd.openxmlformats-officedocument.';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPES: [RegExp, string][] = [
  [/^word\/document\d*\.xml$/, 'wordprocessingml.document.main'], [/^word\/(styles|numbering|settings|fontTable|footnotes|endnotes|comments)\.xml$/, 'wordprocessingml.$1'],
  [/^word\/(header|footer)\d*\.xml$/, 'wordprocessingml.$1'], [/^xl\/workbook\.xml$/, 'spreadsheetml.sheet.main'], [/^xl\/worksheets\/[^/]+\.xml$/, 'spreadsheetml.worksheet'],
  [/^xl\/(styles|sharedStrings)\.xml$/, 'spreadsheetml.$1'], [/^ppt\/presentation\.xml$/, 'presentationml.presentation.main'],
  [/^ppt\/(slide|slideLayout|slideMaster|notesSlide|notesMaster)s\/[^/]+\.xml$/, 'presentationml.$1'], [/^\w+\/theme\/[^/]+\.xml$/, 'theme'],
];
const PICTURES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', emf: 'image/x-emf', wmf: 'image/x-wmf', svg: 'image/svg+xml' };
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function typesOf(names: string[]): string {
  const own = names.flatMap((n) => {
    const t = TYPES.find(([re]) => re.test(n));
    return t ? [`<Override PartName="/${n}" ContentType="${OOXML}${n.replace(t[0], t[1])}+xml"/>`] : [];
  });
  const base = Object.entries({ rels: 'application/vnd.openxmlformats-package.relationships+xml', xml: 'application/xml', ...PICTURES }).map(([k, v]) => `<Default Extension="${k}" ContentType="${v}"/>`);
  return `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${base.join('')}${own.join('')}</Types>`;
}

/** Где у документа само содержимое */
const BODY = /^(?:word\/document\d*|xl\/worksheets\/[^/]+|ppt\/slides\/[^/]+|visio\/pages\/page\d+|content)\.(?:xml|bin)$/;
/** С этой части LibreOffice начинает читать документ */
const MAIN = /^(?:word\/document\d*\.xml|xl\/workbook\.(?:xml|bin)|ppt\/presentation\.xml|visio\/document\.xml|content\.xml)$/;
const ODF: Record<string, string> = { odt: 'text', ott: 'text-template', ods: 'spreadsheet', ots: 'spreadsheet-template', odp: 'presentation', otp: 'presentation-template', odg: 'graphics' };

export interface OfficeFile {
  bytes: Uint8Array;
  /** Только целые части и сам текст: если bytes LibreOffice всё же не примет */
  spare?: Uint8Array;
  /** Что сказать человеку о повреждённом файле */
  warn?: string;
}

export const gone = (name: string) => new UserError(t`«${name}» повреждён, и прочитать в нём ничего не удалось. Скачайте или скопируйте файл заново.`, 'broken');

/**
 * Повреждённый документ собрать заново из того, что уцелело.
 * LibreOffice на таком файле не ругается, а встаёт насовсем: внутри он спрашивает, чинить ли файл, а ответить некому.
 */
export async function mendOffice({ name, bytes }: PdfFile): Promise<OfficeFile> {
  const rtf = strFromU8(bytes.subarray(0, 5), true) === '{\\rtf';
  if (!isOle(bytes) && !rtf) return isZip(bytes) ? mendPackage(name, bytes) : { bytes };
  const whole = rtf ? mendRtf(bytes) : mendOle(bytes);
  if (!whole) throw gone(name);
  return whole === bytes ? { bytes } : { bytes: whole, warn: hurt() };
}

/** RTF держится на скобках: закрываем те, что остались открытыми */
function mendRtf(b: Uint8Array): Uint8Array {
  const text = strFromU8(b, true);
  // Внутри \bin лежат сырые байты картинки, скобки в них ничего не значат
  const mark = /\\bin(\d+) ?|\\[^]|[{}]/g;
  let depth = 0;
  for (let m = mark.exec(text); m; m = mark.exec(text)) {
    if (m[1]) mark.lastIndex += +m[1];
    else if (m[0] === '{') depth++;
    else if (m[0] === '}' && !--depth) return b;
  }
  return depth > 0 ? strToU8(text + '}'.repeat(depth), true) : b;
}

/** DOCX, XLSX, PPTX, ODT и родственные им: архивы с разметкой внутри */
function mendPackage(name: string, bytes: Uint8Array): OfficeFile {
  const { files, whole, torn } = openZip(bytes);
  const names = Object.keys(files);
  let spoiled = !whole;
  for (const n of names) {
    // Целым частям верим. Исключение одно: на ошибке в тексте Word встаёт и LibreOffice
    if (!/\.(?:xml|rels)$/i.test(n) || !(torn.includes(n) || /^word\/document\d*\.xml$/.test(n))) continue;
    const closed = closeXml(strFromU8(files[n]));
    if (closed === null) continue;
    files[n] = strToU8(closed);
    spoiled = true;
  }
  if (!spoiled) return { bytes };
  // Побитый список частей хуже, чем никакого: напишем свой
  if (torn.includes('[Content_Types].xml')) delete files['[Content_Types].xml'];
  const main = names.find((n) => MAIN.test(n));
  // Хоть одно слово, число или картинка должны остаться: пустой лист вместо документа хуже отказа
  const alive = names.some((n) => BODY.test(n) && (n.endsWith('.bin') || />[^<]*[^\s<][^<]*<\/|<\w+:(?:pic|imagedata|image)\b/.test(strFromU8(files[n]))));
  if (!main || !alive) throw gone(name);
  if (main === 'content.xml') {
    const type = files.mimetype && !torn.includes('mimetype') ? strFromU8(files.mimetype) : `application/vnd.oasis.opendocument.${ODF[name.slice(-3).toLowerCase()] ?? 'text'}`;
    const entry = (path: string, t: string) => `<manifest:file-entry manifest:full-path="${path}" manifest:media-type="${t}"/>`;
    const list = `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">${entry('/', type)}${names.filter((n) => n.endsWith('.xml')).map((n) => entry(n, 'text/xml')).join('')}</manifest:manifest>`;
    // Стандарт просит, чтобы вид документа был записан первым и без сжатия
    delete files.mimetype;
    return { bytes: zipSync({ mimetype: [strToU8(type), { level: 0 }], 'META-INF/manifest.xml': strToU8(list), ...files }, { level: 1 }), warn: hurt() };
  }
  // Дата или автор с ошибкой, и LibreOffice отказывается от всего документа. Сведения о файле для PDF не нужны.
  for (const n of names) if (n.startsWith('docProps/')) delete files[n];
  files['_rels/.rels'] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="${main}"/></Relationships>`);
  files['[Content_Types].xml'] ??= strToU8(typesOf(Object.keys(files)));
  const sure = Object.fromEntries(Object.entries(files).filter(([n]) => n === main || !torn.includes(n)));
  return { bytes: zipSync(files, { level: 1 }), spare: zipSync({ ...sure, '[Content_Types].xml': strToU8(typesOf(Object.keys(sure))) }, { level: 1 }), warn: hurt() };
}
