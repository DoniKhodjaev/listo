import { strFromU8, strToU8, zipSync, type Zippable } from 'fflate';
import { t } from '@/i18n';
import { UserError } from './env';
import { openZip } from './zip';

/** Таблицы: чтение CSV и XLSX, запись XLSX. Без тяжёлых библиотек, только zip. */

export type Cell = string | number;
export interface Sheet {
  name: string;
  rows: Cell[][];
  /** Первая строка — заголовок: жирная и закреплённая */
  header?: boolean;
}

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function columnName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** «1 250,50», «-3.2», «15%» → число. Номера договоров, телефоны и коды с нуля остаются текстом. */
export function toNumber(s: string): { value: number; style: number } | null {
  const t = s.trim().replace(/[\s\u00a0\u202f]/g, '').replace(/[−–]/g, '-');
  if (!/^-?\d{1,15}(?:[.,]\d{1,6})?%?$/.test(t) || /^-?0\d/.test(t) || (/^\d{11,}$/.test(t) && !/[.,]/.test(t))) return null;
  const pct = t.endsWith('%');
  const value = +t.replace('%', '').replace(',', '.');
  const dec = /[.,](\d+)/.exec(t)?.[1].length ?? 0;
  return pct ? { value: value / 100, style: dec ? 5 : 4 } : { value, style: dec === 2 ? 3 : dec ? 0 : /[\s\u00a0\u202f]/.test(s.trim()) ? 2 : 0 };
}

export function writeXlsx(sheets: Sheet[], opts: { numbers?: boolean } = {}): Uint8Array {
  if (!sheets.length) throw new UserError(t('Нечего записывать в таблицу'));
  const used = new Set<string>();
  const names = sheets.map((s, i) => {
    const base = s.name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 28) || t`Лист ${i + 1}`;
    let n = base;
    for (let k = 2; used.has(n.toLowerCase()); k++) n = `${base.slice(0, 25)} ${k}`;
    used.add(n.toLowerCase());
    return n;
  });
  const files: Zippable = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    // 0 обычный, 1 заголовок, 2 «1 250», 3 «1 250,50», 4 «15%», 5 «15,5%», 6 перенос строк
    'xl/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs></styleSheet>'),
  };
  sheets.forEach((s, i) => {
    const cols = Math.max(1, ...s.rows.map((r) => r.length));
    const widths = Array.from({ length: cols }, (_, c) => Math.min(60, Math.max(9, ...s.rows.slice(0, 400).map((r) => Math.max(...String(r[c] ?? '').split('\n').map((x) => x.length)) + 2))));
    const rows = s.rows.map((r, y) => {
      const cells = r.map((v, x) => {
        const ref = `${columnName(x)}${y + 1}`;
        if (v === '' || v === undefined || v === null) return '';
        const head = s.header && y === 0;
        const n = typeof v === 'number' ? { value: v, style: 0 } : opts.numbers !== false && !head ? toNumber(v) : null;
        if (n) return `<c r="${ref}"${n.style ? ` s="${n.style}"` : ''}><v>${n.value}</v></c>`;
        const t = String(v);
        const st = head ? 1 : t.includes('\n') || t.length > 58 ? 6 : 0;
        return `<c r="${ref}" t="inlineStr"${st ? ` s="${st}"` : ''}><is><t xml:space="preserve">${esc(t)}</t></is></c>`;
      });
      return `<row r="${y + 1}">${cells.join('')}</row>`;
    });
    const pane = s.header && s.rows.length > 1 ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${pane}<cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData></worksheet>`);
  });
  return zipSync(files, { level: 6 });
}

/** CSV с автоматическим выбором разделителя: запятая, точка с запятой, табуляция */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const sep = delimiter ?? guess(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((x) => x.trim()));
}

function guess(s: string): string {
  const head = s.split('\n').slice(0, 8).join('\n').replace(/"[^"]*"/g, '');
  const count = (d: string) => head.split(d).length;
  return [';', ',', '\t', '|'].sort((a, b) => count(b) - count(a))[0];
}

export function toCsv(rows: Cell[][], sep = ';'): string {
  const q = (v: Cell) => {
    const s = String(v ?? '');
    return /["\n\r]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM нужен, чтобы Excel узнал UTF-8 и показал кириллицу
  return '\ufeff' + rows.map((r) => r.map(q).join(sep)).join('\r\n');
}

const unesc = (s: string) =>
  s.replace(/&(?:lt|gt|quot|apos|amp|#(\d+)|#x([\da-f]+));/gi, (m, d?: string, h?: string) =>
    d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ({ '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' })[m] ?? m);

const texts = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => unesc(m[1])).join('');

/** Первый (или указанный) лист XLSX как таблица строк */
export function readXlsx(bytes: Uint8Array, sheet = 0): string[][] {
  const { files: zip, whole } = openZip(bytes, (n) => /^xl\/(?:sharedStrings|styles|workbook)\.xml$|^xl\/worksheets\/|^xl\/_rels\//.test(n));
  // По уцелевшей половине списка письма разошлись бы не всем, поэтому часть таблицы не берём
  if (!whole) throw new UserError(t('Таблица повреждена. Откройте её в Excel: он предложит восстановить содержимое. Сохраните копию и выберите её.'), 'broken');
  const read = (p: string) => (zip[p] ? strFromU8(zip[p]) : '');
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => texts(m[1].replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '')));
  const ids = [...read('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\s[^>]*r:id="([^"]+)"/g)].map((m) => m[1]);
  const rel = new Map([...read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => [/Id="([^"]+)"/.exec(m[0])?.[1] ?? '', /Target="([^"]+)"/.exec(m[0])?.[1] ?? '']));
  const target = rel.get(ids[sheet] ?? '')?.replace(/^\/?(?:xl\/)?/, 'xl/') ?? `xl/worksheets/sheet${sheet + 1}.xml`;
  const xml = read(target) || read('xl/worksheets/sheet1.xml');
  if (!xml) throw new UserError(t('В таблице нет листов'));

  // Даты в Excel — это числа с особым форматом, их надо узнать по стилю
  const styles = read('xl/styles.xml');
  const custom = new Map([...styles.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)].map((m) => [/numFmtId="(\d+)"/.exec(m[0])?.[1] ?? '', /formatCode="([^"]*)"/.exec(m[0])?.[1] ?? '']));
  const xfs = /<(?:\w+:)?cellXfs[\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(styles)?.[0] ?? '';
  const dates = [...xfs.matchAll(/<(?:\w+:)?xf\s[^>]*>/g)].map((m) => {
    const id = /numFmtId="(\d+)"/.exec(m[0])?.[1] ?? '0';
    return (+id >= 14 && +id <= 22) || (custom.has(id) && /[dy]/i.test(custom.get(id)!.replace(/"[^"]*"|\[[^\]]*\]/g, '')));
  });
  const rows: string[][] = [];
  for (const r of xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const row: string[] = [];
    let next = 0;
    for (const c of r[1].matchAll(/<(?:\w+:)?c((?:\s[^>]*?)?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = /\sr="([A-Z]+)\d+"/.exec(c[1])?.[1];
      const col = ref ? [...ref].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
      next = col + 1;
      const type = /\st="(\w+)"/.exec(c[1])?.[1];
      const style = +(/\ss="(\d+)"/.exec(c[1])?.[1] ?? 0);
      const body = c[2] ?? '';
      const v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1] ?? '';
      let value = type === 's' ? shared[+v] ?? '' : type === 'inlineStr' ? texts(body) : type === 'b' ? (v === '1' ? t('да') : t('нет')) : unesc(v);
      if (!type && v && dates[style]) value = excelDate(+v);
      else if ((!type || type === 'n') && /\d\.\d{9,}/.test(value)) value = String(+(+value).toPrecision(12));
      while (row.length < col) row.push('');
      row[col] = value;
    }
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x?.trim()));
}

function excelDate(n: number): string {
  const d = new Date(Math.round((n - 25569) * 86400000));
  const p = (x: number) => String(x).padStart(2, '0');
  const day = `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
  return n % 1 ? `${day} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` : day;
}

/** Таблица из файла любого из двух видов */
export function readTable(name: string, bytes: Uint8Array): string[][] {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new UserError(/\.xls$/i.test(name) ? t('Старый формат XLS не читается напрямую. Пересохраните таблицу как XLSX или CSV.') : t('Таблица защищена паролем. Сохраните её в Excel без пароля и выберите снова.'));
  }
  return parseCsv(decodeText(bytes));
}

/** Текст в UTF-8, UTF-16 или Windows-1251: старые русские файлы встречаются постоянно */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    const cp1251 = new TextDecoder('windows-1251').decode(b);
    // В КОИ-8 буквы идут в другом порядке: «привет» в чужой кодировке превращается в кашу из заглавных
    const koi = new TextDecoder('koi8-r').decode(b);
    const score = (s: string) => (s.match(/[а-яё ]/g) ?? []).length - (s.match(/[А-ЯЁ]/g) ?? []).length;
    return score(koi) > score(cp1251) ? koi : cp1251;
  }
}
