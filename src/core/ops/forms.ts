import { PDFButton, PDFCheckBox, PDFDict, PDFDropdown, PDFHexString, PDFName, PDFNumber, PDFOptionList, PDFRadioGroup, PDFSignature, PDFString, PDFTextField, type PDFDocument, type PDFField, type PDFFont, type PDFForm } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { t } from '@/i18n';
import { UserError, type OpCtx, type OutFile, type PdfFile } from '../env';
import { geometry, loadPdf, savePdf, seen, userToVisual } from '../doc';
import { apply } from '../matrix';
import { fontBytes } from '../fonts';
import { dateStyle } from '../lexicon';
import { baseName, pageSet, plural } from '../pages';
import { tongue } from '../tongue';
import { withPdfium, type Box } from '../pdfium';
import { decodeText, readTable, toCsv, writeXlsx } from '../table';
import { applyTextEdits, replacer } from './decorate';
import { DAY, findBlanks, findOnScan, MONTH_NAME, NAME, sealMarks, SIGN, YEAR, type BlankOptions } from '../blanks';
import { press } from '../press';
import { bake, type FieldObj } from './bake';
import { merge, pdfOut, plain, safeName } from './organize';

export type FieldKind = 'text' | 'check' | 'radio' | 'select' | 'list' | 'button' | 'signature';
export type FieldValue = string | string[] | boolean;

export interface FieldInfo {
  name: string;
  kind: FieldKind;
  value: FieldValue;
  options?: string[];
  readOnly: boolean;
  required: boolean;
  multiline?: boolean;
  maxLength?: number;
  /** По букве в клетку */
  comb?: boolean;
  /** Где стоит: страница с нуля и рамка в видимых координатах */
  places: { page: number; box: Box }[];
}

const kindOf = (f: PDFField): FieldKind =>
  f instanceof PDFTextField ? 'text' : f instanceof PDFCheckBox ? 'check' : f instanceof PDFRadioGroup ? 'radio' : f instanceof PDFDropdown ? 'select' : f instanceof PDFOptionList ? 'list' : f instanceof PDFSignature ? 'signature' : 'button';

const safely = <T>(fn: () => T, or: T): T => {
  try {
    return fn();
  } catch {
    return or;
  }
};

function describe(doc: PDFDocument): FieldInfo[] {
  const pageOf = new Map<unknown, number>();
  const boxes = new Map<unknown, { page: number; box: Box }>();
  doc.getPages().forEach((p, i) => {
    pageOf.set(p.ref, i);
    const g = geometry(p);
    const m = userToVisual(g);
    const annots = p.node.Annots();
    for (let k = 0; k < (annots?.size() ?? 0); k++) {
      const a = annots!.lookup(k);
      if (!(a instanceof PDFDict)) continue;
      const r = safely(() => (a.lookup(PDFName.of('Rect')) as unknown as { asRectangle(): { x: number; y: number; width: number; height: number } }).asRectangle(), null);
      if (!r) continue;
      const [ax, ay] = apply(m, r.x, r.y);
      const [bx, by] = apply(m, r.x + r.width, r.y + r.height);
      boxes.set(a, { page: i, box: { x: Math.min(ax, bx), y: g.vh - Math.max(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) } });
    }
  });
  return doc.getForm().getFields().map((f) => {
    const kind = kindOf(f);
    const info: FieldInfo = {
      name: f.getName(), kind, value: '',
      readOnly: f.isReadOnly(), required: f.isRequired(),
      places: f.acroField.getWidgets().map((w) => boxes.get(w.dict)).filter((b): b is { page: number; box: Box } => !!b),
    };
    if (f instanceof PDFTextField) {
      info.value = safely(() => f.getText() ?? '', '');
      info.multiline = f.isMultiline();
      info.maxLength = f.getMaxLength();
      info.comb = f.isCombed() || undefined;
    } else if (f instanceof PDFCheckBox) info.value = safely(() => f.isChecked(), false);
    else if (f instanceof PDFRadioGroup) {
      info.options = safely(() => f.getOptions(), []);
      info.value = safely(() => f.getSelected() ?? '', '');
    } else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
      info.options = safely(() => f.getOptions(), []);
      const v = safely(() => f.getSelected(), []);
      info.value = f instanceof PDFDropdown ? (v[0] ?? '') : v;
    }
    return info;
  });
}

export async function listFields(file: PdfFile): Promise<FieldInfo[]> {
  return describe(await loadPdf(file));
}

/** Где стоят поля открытого документа */
export const fieldPlaces = (doc: PDFDocument): Pick<FieldInfo, 'name' | 'places'>[] => describe(doc).map(({ name, places }) => ({ name, places })).filter((f) => f.places.length > 0);

/** Весь шрифт, а не выборка: заполненную форму потом могут править в другой программе */
async function formFont(doc: PDFDocument): Promise<PDFFont> {
  doc.registerFontkit(fontkit as never);
  return doc.embedFont(await fontBytes('LiberationSans-Regular.ttf'), { subset: false });
}

const YES = /^(?:да|yes|y|true|истина|1|x|х|\+|✓|✔|v|on|вкл)$/i;

/** Записать значения. Возвращает имена полей, которые нашлись. */
export function setValues(form: PDFForm, values: Record<string, FieldValue>): Set<string> {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const byName = new Map(Object.entries(values).map(([k, v]) => [norm(k), v]));
  const used = new Set<string>();
  for (const f of form.getFields()) {
    const full = norm(f.getName());
    // «анкета.фамилия» находим и по короткому имени «фамилия»
    const key = byName.has(full) ? full : full.split('.').at(-1)!;
    if (!byName.has(key)) continue;
    used.add(key);
    const v = byName.get(key)!;
    const text = seen(Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? t('да') : '') : v);
    if (f instanceof PDFTextField) {
      const max = f.getMaxLength();
      f.setText(max !== undefined && text.length > max ? text.slice(0, max) : text);
    } else if (f instanceof PDFCheckBox) {
      if (v === true || (typeof v === 'string' && YES.test(v.trim()))) f.check();
      else f.uncheck();
    } else if (f instanceof PDFRadioGroup || f instanceof PDFDropdown || f instanceof PDFOptionList) {
      const want = (Array.isArray(v) ? v : [text]).filter(Boolean);
      const known = want.map((w) => f.getOptions().find((o) => norm(o) === norm(w))).filter((o): o is string => !!o);
      if (!want.length) f.clear();
      else if (f instanceof PDFRadioGroup) {
        if (known[0]) f.select(known[0]);
      } else if (known.length) f.select(known as never);
      else if (f instanceof PDFDropdown && f.isEditable()) f.select(want[0]);
    }
  }
  return used;
}

function dropXfa(form: PDFForm): void {
  if (safely(() => form.hasXFA(), false)) form.deleteXFA();
}

export async function fillForm(file: PdfFile, o: { values: Record<string, FieldValue>; flatten: boolean }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const form = doc.getForm();
  dropXfa(form);
  setValues(form, o.values);
  form.updateFieldAppearances(await formFont(doc));
  if (o.flatten) await press(doc);
  return [pdfOut(file.name, await savePdf(doc))];
}

/* ------------------------------ Массовое заполнение ------------------------------ */

const HOLE = /\{\{\s*([^{}]{1,80}?)\s*\}\}/g;

/** Метки вида {{Фамилия}} в обычном тексте документа */
export async function placeholders(file: PdfFile): Promise<string[]> {
  return withPdfium(file, (d) => {
    const names = new Set<string>();
    for (let i = 0; i < d.pageCount; i++) for (const h of d.findRegex(i, HOLE)) names.add(holeName(h.text));
    return [...names];
  });
}

const holeName = (s: string) => s.replace(/^\{\{\s*|\s*\}\}$/g, '').replace(/\s+/g, ' ');

export interface MailMergeOptions {
  table: { name: string; bytes: Uint8Array };
  /** Шаблон имени: {Фамилия}, {номер} */
  fileName: string;
  output: 'files' | 'single';
  flatten: boolean;
}

/** Один бланк и таблица: на каждую строку готовый документ */
export async function mailMerge(file: PdfFile, o: MailMergeOptions, ctx: OpCtx): Promise<OutFile[]> {
  if (!o.table) throw new UserError(t('Добавьте таблицу с данными: XLSX или CSV'));
  const [head, ...rows] = readTable(o.table.name, o.table.bytes).filter((r) => r.some((c) => String(c).trim()));
  if (!rows.length) throw new UserError(t('В таблице должна быть строка заголовков и хотя бы одна строка данных'));
  const cols = head.map((c) => String(c).trim());
  const base = { name: file.name, bytes: await plain(file) };
  const names = (await listFields(base)).map((f) => f.name);
  const holes = await placeholders(base);
  const low = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const known = new Set([...names.flatMap((n) => [low(n), low(n.split('.').at(-1)!)]), ...holes.map(low)]);
  if (!known.size) throw new UserError(t`В «${file.name}» нет полей формы и меток вида {{Фамилия}}: заполнять нечего`);
  const matched = cols.filter((c) => known.has(low(c)));
  if (!matched.length) throw new UserError(t`Заголовки таблицы (${cols.slice(0, 5).join(', ')}) не совпали с полями документа (${[...names, ...holes].slice(0, 5).join(', ')})`);

  // Место каждой метки ищем один раз
  const found = holes.length
    ? await withPdfium(base, async (d) => {
        const pages = [];
        for (let i = 0; i < d.pageCount; i++) {
          const hits = d.findRegex(i, HOLE);
          if (hits.length) pages.push(await replacer(d, i, hits, true));
        }
        return pages;
      })
    : [];

  const out: OutFile[] = [];
  const missed = (n: number) => (n ? t`не удалось вписать: ${n}` : undefined);
  let left = 0;
  const taken = new Map<string, number>();
  for (const [n, row] of rows.entries()) {
    ctx.progress(n / rows.length, t`Документ ${n + 1} из ${rows.length}`);
    const values = Object.fromEntries(cols.map((c, i) => [c, String(row[i] ?? '')]));
    const lookup = new Map(cols.map((c, i) => [low(c), String(row[i] ?? '')]));
    let { bytes } = base;
    let lost = 0;
    if (found.length) {
      const now = await Promise.all(found.map((put) => put((h) => lookup.get(low(holeName(h.text))) ?? '')));
      lost = now.reduce((s, r) => s + r.left, 0);
      left += lost;
      bytes = await applyTextEdits({ name: file.name, bytes }, now.flatMap((r) => r.edits));
    }
    if (names.length) bytes = (await fillForm({ name: file.name, bytes }, { values, flatten: o.flatten || o.output === 'single' }))[0].bytes;
    let name = safeName((o.fileName || t('{файл} {номер}')).replace(/\{([^{}]+)\}/g, (all, k: string) => {
      const key = low(k);
      if (key === /* ru */ 'файл') return baseName(file.name);
      // Столбец с именем number или file в чужой таблице важнее английской подстановки
      if (key !== /* ru */ 'номер' && lookup.has(key)) return lookup.get(key)!;
      if (key === 'file') return baseName(file.name);
      return key === /* ru */ 'номер' || key === 'number' ? String(n + 1).padStart(String(rows.length).length, '0') : all;
    }));
    const times = (taken.get(name) ?? 0) + 1;
    taken.set(name, times);
    if (times > 1) name += ` (${times})`;
    out.push({ ...pdfOut(`${name}.pdf`, bytes), warn: missed(lost) });
  }
  const skipped = cols.filter((c) => c && !known.has(low(c)));
  const note = skipped.length ? t`не нашлось места для колонок: ${skipped.slice(0, 4).join(', ')}` : undefined;
  if (o.output === 'single') {
    const [m] = await merge(out, { bookmarks: true, padOdd: false, name: `${baseName(file.name)} — ${out.length} ${plural(out.length, 'документ', 'документа', 'документов')}.pdf` }, ctx);
    return [{ ...m, note, warn: missed(left) }];
  }
  if (note) out[0].note = note;
  return out;
}

/* ------------------------------ Данные формы ------------------------------ */

const show = (v: FieldValue) => (Array.isArray(v) ? v.join('; ') : typeof v === 'boolean' ? (v ? t('да') : t('нет')) : v);
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function exportForm(files: PdfFile[], o: { format: 'xlsx' | 'csv' | 'json' | 'xfdf' | 'fdf' }): Promise<OutFile[]> {
  const all = await Promise.all(files.map(async (f) => ({ f, fields: (await listFields(f)).filter((x) => x.kind !== 'button' && x.kind !== 'signature') })));
  if (!all.some((a) => a.fields.length)) throw new UserError(files.length > 1 ? t('Ни в одном файле нет полей формы') : t`В «${files[0].name}» нет полей формы`);
  const enc = new TextEncoder();
  if (o.format === 'xlsx' || o.format === 'csv') {
    // Сводная таблица: строка на файл, колонка на поле
    const cols = [...new Set(all.flatMap((a) => a.fields.map((f) => f.name)))];
    const rows = [[t('Файл'), ...cols], ...all.map(({ f, fields }) => [f.name, ...cols.map((c) => show(fields.find((x) => x.name === c)?.value ?? ''))])];
    const name = files.length > 1 ? t('Данные форм') : t`${baseName(files[0].name)} — данные`;
    return o.format === 'xlsx'
      ? [{ name: `${name}.xlsx`, bytes: writeXlsx([{ name: t('Данные'), rows, header: true }]), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }]
      : [{ name: `${name}.csv`, bytes: enc.encode('\ufeff' + toCsv(rows)), mime: 'text/csv' }];
  }
  return all.filter((a) => a.fields.length).map(({ f, fields }) => {
    const stem = baseName(f.name);
    if (o.format === 'json') return { name: `${stem}.json`, mime: 'application/json', bytes: enc.encode(JSON.stringify(Object.fromEntries(fields.map((x) => [x.name, x.value])), null, 2)) };
    if (o.format === 'xfdf') {
      const body = fields.map((x) => `    <field name="${xml(x.name)}">${(Array.isArray(x.value) ? x.value : [typeof x.value === 'boolean' ? (x.value ? 'Yes' : 'Off') : x.value]).map((v) => `<value>${xml(v)}</value>`).join('')}</field>`);
      return { name: `${stem}.xfdf`, mime: 'application/vnd.adobe.xfdf', bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">\n  <fields>\n${body.join('\n')}\n  </fields>\n</xfdf>\n`) };
    }
    const hex = (s: string) => PDFHexString.fromText(s).toString();
    const body = fields.map((x) => `<< /T ${hex(x.name)} /V ${typeof x.value === 'boolean' ? (x.value ? '/Yes' : '/Off') : hex(show(x.value))} >>`);
    return { name: `${stem}.fdf`, mime: 'application/vnd.fdf', bytes: enc.encode(`%FDF-1.2\n1 0 obj\n<< /FDF << /Fields [\n${body.join('\n')}\n] >> >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`) };
  });
}

/** Прочитать данные из JSON, FDF, XFDF или таблицы «поле — значение» */
export function readFormData(name: string, bytes: Uint8Array): Record<string, FieldValue> {
  const text = /\.xlsx?$/i.test(name) ? '' : decodeText(bytes);
  if (/^\s*[{[]/.test(text) && !/^\s*\{\{/.test(text)) {
    const v = JSON.parse(text) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'boolean' || Array.isArray(x) ? (x as FieldValue) : String(x ?? '')]));
  }
  if (/<xfdf/i.test(text)) {
    const un = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
    const out: Record<string, FieldValue> = {};
    const stack: string[] = [];
    for (const m of text.matchAll(/<field\b[^>]*name="([^"]*)"[^>]*>|<\/field>|<value>([\s\S]*?)<\/value>/g)) {
      if (m[0].startsWith('</')) stack.pop();
      else if (m[1] !== undefined) stack.push(un(m[1]));
      else out[stack.join('.')] = un(m[2]);
    }
    return out;
  }
  if (/^%FDF/.test(text)) {
    const raw = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    const str = (s: string) => (s.startsWith('<') ? PDFHexString.of(s.slice(1, -1)).decodeText() : s.startsWith('/') ? s.slice(1) : PDFString.of(s.slice(1, -1)).decodeText());
    const out: Record<string, FieldValue> = {};
    const val = String.raw`(<[0-9a-fA-F\s]*>|\((?:\\.|[^\\)])*\)|\/[^\s/<>()[\]]+)`;
    for (const m of raw.matchAll(/<<(?:(?!<<|>>)[\s\S])*>>/g)) {
      const t = new RegExp(String.raw`\/T\s*` + val).exec(m[0]);
      const v = new RegExp(String.raw`\/V\s*` + val).exec(m[0]);
      if (t && v) out[str(t[1])] = str(v[1]);
    }
    return out;
  }
  const rows = readTable(name, bytes).filter((r) => r.some(Boolean));
  if (!rows.length) throw new UserError(t`В «${name}» нет данных`);
  // Две колонки — это «поле, значение». Иначе первая строка — заголовки, вторая — значения.
  if (rows.length !== 2 && rows.every((r) => r.filter(Boolean).length <= 2)) return Object.fromEntries(rows.map((r) => [String(r[0]), String(r[1] ?? '')]));
  return Object.fromEntries(rows[0].map((h, i) => [String(h), String(rows[1]?.[i] ?? '')]));
}

export async function importForm(file: PdfFile, o: { data: { name: string; bytes: Uint8Array }; flatten: boolean }): Promise<OutFile[]> {
  if (!o.data) throw new UserError(t('Добавьте файл с данными: JSON, XFDF, FDF, CSV или XLSX'));
  let values: Record<string, FieldValue>;
  try {
    values = readFormData(o.data.name, o.data.bytes);
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError(t`Не удалось прочитать «${o.data.name}»`);
  }
  const names = (await listFields(file)).map((f) => f.name.toLowerCase());
  const hit = Object.keys(values).filter((k) => names.some((n) => n === k.trim().toLowerCase() || n.endsWith('.' + k.trim().toLowerCase())));
  if (!hit.length) throw new UserError(t`Ни одно поле «${file.name}» не совпало с данными из «${o.data.name}»`);
  const [r] = await fillForm(file, { values, flatten: o.flatten });
  return [{ ...r, note: t`заполнено полей: ${hit.length}` }];
}

export async function formService(file: PdfFile, o: { action: 'reset' | 'unlock' | 'lock' }): Promise<OutFile[]> {
  const doc = await loadPdf(file);
  const form = doc.getForm();
  const fields = form.getFields();
  if (!fields.length) throw new UserError(t`В «${file.name}» нет полей формы`);
  dropXfa(form);
  let n = 0;
  for (const f of fields) {
    if (o.action === 'unlock') {
      if (f.isReadOnly()) n++;
      f.disableReadOnly();
      // Защита может стоять и на самой рамке поля
      for (const w of f.acroField.getWidgets()) {
        const flags = w.dict.lookup(PDFName.of('F'));
        if (flags instanceof PDFNumber) w.dict.set(PDFName.of('F'), PDFNumber.of(flags.asNumber() & ~(64 | 128)));
      }
    } else if (o.action === 'lock') {
      if (!f.isReadOnly()) n++;
      f.enableReadOnly();
    } else if (!(f instanceof PDFButton) && !(f instanceof PDFSignature)) {
      if (f instanceof PDFTextField) f.setText('');
      else if (f instanceof PDFCheckBox) f.uncheck();
      else if (f instanceof PDFRadioGroup || f instanceof PDFDropdown || f instanceof PDFOptionList) f.clear();
      n++;
    }
  }
  if (o.action === 'reset') form.updateFieldAppearances(await formFont(doc));
  const what = { reset: t('очищено'), unlock: t('разблокировано'), lock: t('заблокировано') }[o.action];
  return [pdfOut(file.name, await savePdf(doc), t`${what} полей: ${n}`)];
}

/* ------------------------------ Поля на пустых местах бланка ------------------------------ */

export type FoundField = Pick<FieldObj, 'page' | 'type' | 'name' | 'options' | 'comb' | 'format' | 'x' | 'y' | 'w' | 'h'> & {
  /** Чья подпись: имя напечатано рядом с чертой */
  person?: string;
};

/** Ищет в бланке места для заполнения. Поля, которые уже есть, не трогает. */
export async function findFields(file: PdfFile, o: BlankOptions & { pages?: string; seals?: boolean }, ctx: OpCtx): Promise<{ fields: FoundField[]; scans: number[]; seals: (Box & { page: number })[] }> {
  const bytes = await plain(file);
  const old = describe(await loadPdf({ name: file.name, bytes })).flatMap((f) => f.places);
  const used = new Set((await listFields({ name: file.name, bytes })).map((f) => f.name));
  /** Точка в имени поля PDF означает вложенность, поэтому её меняем на пробел */
  const unique = (name: string) => {
    const base = name.replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
    let out = base;
    for (let i = 2; used.has(out); i++) out = `${base} ${i}`;
    used.add(out);
    return out;
  };
  const words: Record<string, string> = { [DAY]: t('Число||месяца'), [MONTH_NAME]: t('Месяц'), [YEAR]: t('Год'), [SIGN]: t('Подпись'), [NAME]: t('Расшифровка') };
  return withPdfium({ name: file.name, bytes }, async (d) => {
    const list = [...pageSet(o.pages, d.pageCount)];
    const fields: FoundField[] = [];
    const scans: number[] = [];
    const seals: (Box & { page: number })[] = [];
    let said = '';
    for (const [n, i] of list.entries()) {
      ctx.progress(n / list.length, t`Страница ${i + 1}`);
      const { width, height } = d.page(i);
      const glyphs = d.glyphs(i);
      said += `${glyphs.map((g) => g.c).join('')}\n`;
      const scan = d.images(i).some((m) => m.box.w * m.box.h > width * height * 0.6);
      if (scan && glyphs.length < 3) {
        scans.push(i);
        continue;
      }
      if (o.seals) seals.push(...sealMarks(glyphs).map((b) => ({ ...b, page: i })));
      if (!o.lines && !o.cells && !o.checks) continue;
      const k = Math.min(3, Math.sqrt(9_000_000 / (width * height)));
      const shot = d.render(i, k, { without: [1] });
      const groups = new Map<number, { name: string; options: Set<string> }>();
      for (const b of (scan ? findOnScan : findBlanks)(shot, k, glyphs, old.filter((x) => x.page === i).map((x) => x.box), o)) {
        const place = { page: i, x: b.x, y: b.y, w: b.w, h: b.h };
        if (b.type === 'radio') {
          let g = groups.get(b.group!);
          if (!g) groups.set(b.group!, (g = { name: unique(b.name || t('Выбор')), options: new Set() }));
          let option = b.option || t`Вариант ${g.options.size + 1}`;
          for (let q = 2; g.options.has(option); q++) option = `${b.option} ${q}`;
          g.options.add(option);
          fields.push({ ...place, type: 'radio', name: g.name, options: [option] });
        } else fields.push({ ...place, type: b.type, name: unique(b.person ? t`Подпись, ${b.person}` : words[b.name] ?? (b.name || (b.type === 'check' ? t('Галочка') : t('Поле')))), ...(b.comb ? { comb: b.comb } : {}), ...(b.person ? { person: b.person } : {}) });
      }
    }
    const format = dateStyle(said, tongue(said));
    return { fields: fields.map((f) => (f.type === 'date' ? { ...f, format } : f)), scans, seals };
  });
}

export async function makeFillable(file: PdfFile, o: BlankOptions & { pages?: string }, ctx: OpCtx): Promise<OutFile[]> {
  const { fields, scans } = await findFields(file, o, { ...ctx, progress: (d, l) => ctx.progress(d * 0.8, l) });
  if (!fields.length) {
    if (scans.length) throw new UserError(t`«${file.name}» — это скан. Сначала распознайте его: по тексту понятно, как называются поля.`, 'no-text');
    throw new UserError(t`В «${file.name}» не нашлось пустых строк, клеток и квадратиков. Поля можно поставить руками в редакторе.`);
  }
  const bytes = await bake(file, { objects: fields.map(({ person: _, ...f }, i) => ({ ...f, id: `f${i}`, kind: 'field' as const })), erase: {}, assets: {} }, ctx);
  const count = (...k: string[]) => fields.filter((f) => k.includes(f.type)).length;
  const said = [t`Полей: ${fields.length}`, count('check', 'radio') && t`из них галочек и кружков: ${count('check', 'radio')}`, count('signature') && t`мест для подписи: ${count('signature')}`].filter(Boolean).join(', ');
  const warn = scans.length ? t`Страниц-сканов пропущено: ${scans.length}. Сначала распознайте их.` : undefined;
  return [{ ...pdfOut(file.name, bytes), note: said, ...(warn ? { warn } : {}) }];
}
