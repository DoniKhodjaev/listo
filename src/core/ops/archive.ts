import { PDFBool, PDFDict, PDFHexString, PDFName, PDFStream, PDFString, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { FAULTS, levelName, type ArchiveReport } from '../archive-rules';
import {
  Reader, archivedInside, attached, attachedBody, attachedName, badAction, bytesOf, dict, examine, formFields, get, hiddenMark, inherited, items, linkedFiles, looseLayers, marksOf,
  nameOf, numberOf, outline, readXmp, strangeFields, textOf, type Found, type Part,
} from '../archive';
import { loadPdf, savePdf } from '../doc';
import { eachDict, embedLoose } from '../embed';
import type { OpCtx, OutFile, PdfFile } from '../env';
import { pairs } from '../graph';
import { cmykProfile } from '../icc';
import { burnLayers } from '../layers';
import { baseName, pagesWord } from '../pages';
import { press } from '../press';
import { looksEncrypted, runQpdf } from '../qpdf';
import { tidyForm } from '../scrub';
import { pdfOut, plain } from './organize';

const N = PDFName.of;

/** Чего файлу не хватает до архивного PDF */
export async function checkPdfA(file: PdfFile, o: { level?: string }, ctx: OpCtx): Promise<ArchiveReport> {
  const doc = await loadPdf({ name: file.name, bytes: await plain(file) });
  return examine(doc, file.bytes, looksEncrypted(file.bytes), o.level, (done) => ctx.progress(done));
}

export type ArchiveLevel = '1B' | '2B' | '2U' | '3B';

/** Беды, от которых спасает только картинка на месте страницы */
const HARD = (level: ArchiveLevel) => ([rule, detail]: Found) =>
  rule === 'fonts' || rule === 'fontinfo' || rule === 'unicode' || rule === 'external' || rule === 'streams' || rule === 'profile' || (rule === 'images' && detail === 'inline') || (rule === 'transparency' && (level === '1B' ? detail !== 'group' : detail !== ''));

/**
 * Архивный PDF: всё нужное внутри файла, ничего постороннего. Шрифты, которых не хватает, вкладываем, цветам даём профиль.
 * Страницу превращаем в картинку с текстом под ней, только если иначе её под правила не подвести.
 */
export async function toPdfA(file: PdfFile, o: { level: ArchiveLevel }, ctx: OpCtx): Promise<OutFile[]> {
  const part = +o.level[0] as Part;
  const notes: string[] = [];
  const lost: string[] = [];
  let doc = await loadPdf({ name: file.name, bytes: await plain(file) });

  const bare = await pressBare(doc);
  if (bare) lost.push(t`Убраны пометки, вида которых в файле нет: ${bare}`);
  const files = tidyFiles(doc, part);
  if (files.length) lost.push(t`${levelName(o.level)} не разрешает вложения, поэтому они убраны: ${files.join(', ')}`);
  tidy(doc, part);

  let look = survey(doc, part, o.level);
  const swapped = await embedLoose(doc, look.reader.loose);
  if (swapped.length) {
    notes.push(t`вложены недостающие шрифты: ${swapped.join(', ')}`);
    look = survey(doc, part, o.level);
  }
  if (completeFonts(doc, part)) look = survey(doc, part, o.level);
  const hard = look.pages.flatMap((found, i) => (found.some(HARD(o.level)) ? [i] : []));
  if (hard.length) {
    const { rasterize } = await import('./decorate');
    const [r] = await rasterize({ name: file.name, bytes: await savePdf(doc) }, { dpi: 200, look: 'color', quality: 0.88, keepText: true, pages: hard.map((i) => i + 1).join(',') }, ctx);
    const why = [...new Set(hard.flatMap((i) => look.pages[i].filter(HARD(o.level)).map(([rule]) => FAULTS[rule])))];
    notes.push(t`${pagesWord(hard.length)} картинкой с текстом под ней: ${why.join(', ')}`);
    doc = await loadPdf({ name: file.name, bytes: r.bytes });
    completeFonts(doc, part);
  }
  if (part === 1) dropGroups(doc);
  if (look.pages.some((found) => found.some(([rule, detail]) => rule === 'color' && detail === 'CMYK'))) await giveProfile(doc);
  tidyXmp(doc);
  tidyDates(doc);
  doc.convertToPDFA({ conformance: o.level });

  const saved = await savePdf(doc);
  // LZW в архивном PDF запрещён, qpdf перепакует его в Flate. Сжатые таблицы объектов появились позже первой части стандарта.
  const q = await runQpdf([saved], ['--decode-level=generalized', '--recompress-flate', `--object-streams=${part === 1 ? 'disable' : 'generate'}`, '{0}', '{out}']);
  const bytes = q.out ?? saved;
  const left = (await checkPdfA({ name: file.name, bytes }, { level: o.level }, ctx)).checks.filter((c) => !c.ok);
  if (left.length) lost.push(t`Осталось исправить: ${left.map((c) => FAULTS[c.id]).join(', ')}`);
  return [{ ...pdfOut(`${baseName(file.name)}-PDFA.pdf`, bytes, notes.join('; ') || undefined), warn: lost.join('. ') || undefined }];
}

function survey(doc: PDFDocument, part: Part, level: ArchiveLevel): { reader: Reader; pages: Found[][] } {
  const reader = new Reader(part, level.endsWith('U'));
  return { reader, pages: doc.getPages().map((p) => reader.page(p)) };
}

/* ---------- Пометки ---------- */

/** Эти пометки PDFium умеет нарисовать сам, если рисунка у них нет */
const DRAWN = new Set(['Circle', 'Highlight', 'Ink', 'Square', 'Squiggly', 'StrikeOut', 'Text', 'Underline', 'Widget']);
const marksIn = (page: PDFPage) => items(page.node.Annots()).map(dict).filter((a): a is PDFDict => !!a);

/** Пометки и заполненные поля без готового рисунка впечатываем в страницу. Возвращает, сколько нарисовать не вышло. */
async function pressBare(doc: PDFDocument): Promise<number> {
  const form = dict(get(doc.catalog, 'AcroForm'));
  // При NeedAppearances поля рисует программа, а старые рисунки в файле могут отличаться от значений
  const fresh = get(form, 'NeedAppearances') === PDFBool.True;
  let gone = 0;
  const said = (a: PDFDict) => { const v = inherited(a, 'V'); return !!v && (!(v instanceof PDFString || v instanceof PDFHexString) || !!textOf(v).trim()); };
  const pick = (a: PDFDict) => {
    const type = nameOf(get(a, 'Subtype'));
    if (type === 'Link' || type === 'Popup' || hiddenMark(a)) return false;
    if (type === 'Widget') return said(a) && nameOf(inherited(a, 'FT')) !== 'Sig' && (!a.has(N('AP')) || (fresh && nameOf(inherited(a, 'FT')) !== 'Btn'));
    return !a.has(N('AP')) && DRAWN.has(type);
  };
  const pages: number[] = [];
  doc.getPages().forEach((page, i) => {
    const marks = marksIn(page);
    if (marks.some(pick)) pages.push(i);
    gone += marks.filter((a) => { const type = nameOf(get(a, 'Subtype')); return !DRAWN.has(type) && type !== 'Link' && type !== 'Popup' && !a.has(N('AP')) && !hiddenMark(a); }).length;
  });
  if (pages.length) await press(doc, pages, pick);
  return gone;
}

/** Пометка обязана печататься, быть видимой и иметь один готовый рисунок */
function tidyMark(doc: PDFDocument, a: PDFDict, part: Part): boolean {
  const type = nameOf(get(a, 'Subtype'));
  if (type === 'Popup') {
    a.delete(N('F'));
    return true;
  }
  if (hiddenMark(a) || !marksOf(part).includes(type) || (part < 3 && type === 'FileAttachment' && !dict(get(dict(get(a, 'FS')), 'EF')))) return false;
  a.delete(N('AA'));
  if ((part > 1 && type === 'Widget') || badAction(get(a, 'A'), part)) a.delete(N('A'));
  a.set(N('F'), doc.context.obj(4 | ((numberOf(get(a, 'F')) ?? 0) & (8 | 16 | 64 | 128 | 512))));
  const { context } = doc;
  const blank = () => context.register(context.formXObject([], { BBox: context.obj([0, 0, 1, 1]) as never }));
  const button = type === 'Widget' && nameOf(inherited(a, 'FT')) === 'Btn';
  let look = dict(get(a, 'AP'));
  if (!look) {
    if (type === 'Link') return true;
    if (type !== 'Widget') return false;
    a.set(N('AP'), (look = context.obj({ N: button ? { Off: blank() } : blank() }) as PDFDict));
    if (button) a.set(N('AS'), N('Off'));
  }
  for (const k of look.keys()) if (k !== N('N')) look.delete(k);
  const n = get(look, 'N');
  if (button && n instanceof PDFStream) {
    look.set(N('N'), context.obj({ Off: look.get(N('N')) as never }));
    a.set(N('AS'), N('Off'));
  } else if (!button && n instanceof PDFDict) {
    const state = get(a, 'AS');
    const key = state instanceof PDFName && n.has(state) ? state : n.keys()[0];
    const now = key && n.lookup(key) instanceof PDFStream ? n.get(key)! : blank();
    look.set(N('N'), now);
  } else if (!n) look.set(N('N'), button ? context.obj({ Off: blank() }) : blank());
  if (part === 1) a.delete(N('CA'));
  return true;
}

/* ---------- Вложения ---------- */

const TYPES: Record<string, string> = {
  pdf: 'application/pdf', xml: 'text/xml', txt: 'text/plain', csv: 'text/csv', json: 'application/json', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** Убрать вложения, которых уровень не разрешает, а разрешённые описать как положено. Возвращает имена убранных. */
function tidyFiles(doc: PDFDocument, part: Part): string[] {
  const { catalog, context } = doc;
  const gone = new Set<PDFDict>();
  const linked = linkedFiles(doc);
  const loose: PDFDict[] = [];
  for (const d of attached(doc)) {
    if (part === 1 || (part === 2 && !archivedInside(d))) {
      gone.add(d);
      continue;
    }
    if (part < 3) continue;
    const name = attachedName(d);
    if (!d.has(N('F'))) d.set(N('F'), PDFString.of(name.replace(/[^\x20-\x7e]|[()\\]/g, '_')));
    if (!d.has(N('UF'))) d.set(N('UF'), PDFHexString.fromText(name));
    if (!d.has(N('AFRelationship'))) d.set(N('AFRelationship'), N('Unspecified'));
    const body = attachedBody(d);
    if (body && !nameOf(get(body.dict, 'Subtype'))) body.dict.set(N('Subtype'), N(TYPES[name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'));
    if (!linked.has(d)) loose.push(d);
  }
  const names = [...gone].map(attachedName);
  for (const d of gone) for (const k of ['EF', 'RF']) d.delete(N(k));
  if (loose.length) catalog.set(N('AF'), context.obj([...items(get(catalog, 'AF')), ...loose].map((d) => context.getObjectRef(d) ?? context.register(d)) as never));
  const tree = dict(get(catalog, 'Names'));
  if (gone.size && tree?.has(N('EmbeddedFiles'))) {
    const kept = pairs(context, tree.get(N('EmbeddedFiles'))).filter(([, v]) => dict(get(dict(context.lookup(v)), 'EF')));
    if (kept.length) tree.set(N('EmbeddedFiles'), context.obj({ Names: kept.flat() as never }));
    else tree.delete(N('EmbeddedFiles'));
  }
  if (part < 3) catalog.delete(N('AF'));
  return names;
}

/* ---------- Устройство документа ---------- */

function tidy(doc: PDFDocument, part: Part): void {
  const { catalog, context } = doc;
  for (const k of ['AA', 'NeedsRendering', 'Requirements', 'Version']) catalog.delete(N(k));
  if (badAction(get(catalog, 'OpenAction'), part)) catalog.delete(N('OpenAction'));
  const names = dict(get(catalog, 'Names'));
  for (const k of ['JavaScript', 'AlternatePresentations']) names?.delete(N(k));
  for (const mark of outline(doc)) if (badAction(get(mark, 'A'), part)) mark.delete(N('A'));

  const form = dict(get(catalog, 'AcroForm'));
  for (const k of ['XFA', 'NeedAppearances']) form?.delete(N(k));
  for (const page of doc.getPages()) {
    for (const k of ['AA', 'PresSteps']) page.node.delete(N(k));
    const annots = page.node.Annots();
    for (let i = (annots?.size() ?? 0) - 1; annots && i >= 0; i--) {
      const a = dict(annots.lookup(i));
      if (!a || !tidyMark(doc, a, part)) annots.remove(i);
    }
  }
  for (const f of formFields(doc)) for (const k of ['AA', ...(part > 1 ? ['A'] : [])]) f.delete(N(k));
  tidyForm(doc);

  if (part === 1) burnLayers(doc);
  else {
    const groups = items(get(dict(get(catalog, 'OCProperties')), 'OCGs'));
    looseLayers(doc).forEach((d, i) => {
      d.set(N('Name'), PDFHexString.fromText(`${textOf(get(d, 'Name')) || t('Слои')}${i ? ` ${i + 1}` : ''}`));
      d.delete(N('AS'));
      if (d.has(N('Order'))) d.set(N('Order'), context.obj(groups.map((g) => context.getObjectRef(g)).filter((r) => !!r) as never));
    });
  }

  eachDict(doc, (d, s) => {
    const states = dict(get(d, 'ExtGState'));
    for (const [, ref] of states?.entries() ?? []) {
      const g = dict(context.lookup(ref));
      for (const k of ['TR', 'HTP']) g?.delete(N(k));
      if (g?.has(N('TR2'))) g.set(N('TR2'), N('Default'));
    }
    // Чужие описания картинок и шрифтов стандарт проверяет так же строго, как и главное
    if (d !== catalog) d.delete(N('Metadata'));
    if (!s) return;
    if (d.has(N('F'))) for (const k of ['F', 'FFilter', 'FDecodeParms']) d.delete(N(k));
    if (get(d, 'Interpolate') === PDFBool.True) d.delete(N('Interpolate'));
    for (const k of ['Alternates', 'OPI', 'Ref']) d.delete(N(k));
  });
}

/** Для первой части стандарта: группы без настоящей прозрачности ничего не меняют, но запрещены */
function dropGroups(doc: PDFDocument): void {
  eachDict(doc, (d) => { if (nameOf(get(dict(get(d, 'Group')), 'S')) === 'Transparency') d.delete(N('Group')); });
}

/** Дописать в шрифты то, что можно вывести из них самих */
function completeFonts(doc: PDFDocument, part: Part): boolean {
  let changed = false;
  eachDict(doc, (d) => {
    if (nameOf(get(d, 'Subtype')) !== 'CIDFontType2') return;
    const about = dict(get(d, 'FontDescriptor'));
    const file = get(about, 'FontFile2');
    if (!about || !(file instanceof PDFStream)) return;
    if (!d.has(N('CIDToGIDMap'))) {
      d.set(N('CIDToGIDMap'), N('Identity'));
      changed = true;
    }
    if (part !== 1 || get(about, 'CIDSet') instanceof PDFStream || !/^[A-Z]{6}\+/.test(nameOf(get(d, 'BaseFont')))) return;
    const map = get(d, 'CIDToGIDMap');
    const count = glyphCount(bytesOf(file));
    const own = map instanceof PDFStream ? bytesOf(map) : null;
    const cids = own ? Array.from({ length: own.length >> 1 }, (_, i) => i).filter((i) => !i || own[i * 2] || own[i * 2 + 1]) : Array.from({ length: count }, (_, i) => i);
    if (!cids.length) return;
    const set = new Uint8Array((cids.at(-1)! >> 3) + 1);
    for (const c of cids) set[c >> 3] |= 0x80 >> (c & 7);
    about.set(N('CIDSet'), doc.context.register(doc.context.flateStream(set)));
    changed = true;
  });
  return changed;
}

/** Сколько рисунков в шрифте TrueType */
function glyphCount(b: Uint8Array): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; b.length > 12 && i < dv.getUint16(4); i++) if (dv.getUint32(12 + i * 16) === 0x6d617870) return dv.getUint16(dv.getUint32(12 + i * 16 + 8) + 4);
  return 0;
}

/** Типографским цветам нужен профиль. Кладём один на документ и ставим его главным для CMYK везде, где рисуют. */
async function giveProfile(doc: PDFDocument): Promise<void> {
  const { context } = doc;
  const space = context.register(context.obj([N('ICCBased'), context.register(context.flateStream(await cmykProfile(), { N: 4, Alternate: 'DeviceCMYK' }))]));
  const give = (res: PDFDict) => {
    const spaces = dict(get(res, 'ColorSpace'));
    if (!spaces) res.set(N('ColorSpace'), context.obj({ DefaultCMYK: space }));
    else if (!spaces.has(N('DefaultCMYK'))) spaces.set(N('DefaultCMYK'), space);
  };
  for (const page of doc.getPages()) {
    const res = page.node.Resources();
    if (res) give(res);
    else page.node.set(N('Resources'), context.obj({ ColorSpace: { DefaultCMYK: space } }));
  }
  eachDict(doc, (d) => {
    const res = dict(get(d, 'Resources'));
    if (res) give(res);
    for (const [, ref] of dict(get(d, 'ExtGState'))?.entries() ?? []) {
      const g = dict(context.lookup(ref));
      if (g?.has(N('OPM'))) g.set(N('OPM'), context.obj(0));
    }
  });
}

/* ---------- Описание ---------- */

/** Поля, которых стандарт не знает, из описания убираем: сами сведения о документе остаются в стандартных */
function tidyXmp(doc: PDFDocument): void {
  let xmp = readXmp(doc);
  if (!xmp) return;
  for (const p of strangeFields(xmp)) {
    const name = `${p.replace(/[.\\]/g, '\\$&')}:[\\w.-]+`;
    xmp = xmp.replace(new RegExp(`<(${name})(?:\\s[^>]*)?/>`, 'g'), '').replace(new RegExp(`<(${name})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>`, 'g'), '').replace(new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*')`, 'g'), '');
    xmp = xmp.replace(new RegExp(`\\sxmlns:${p.replace(/[.\\]/g, '\\$&')}\\s*=\\s*("[^"]*"|'[^']*')`, 'g'), '');
  }
  doc.catalog.set(N('Metadata'), doc.context.register(doc.context.stream(new TextEncoder().encode(xmp), { Type: 'Metadata', Subtype: 'XML' })));
}

/** Дату в чужой записи переписываем по правилам, а непонятную убираем: в архивном файле она обязана читаться */
function tidyDates(doc: PDFDocument): void {
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  if (!(info instanceof PDFDict)) return;
  for (const key of ['CreationDate', 'ModDate'] as const) {
    try {
      if (key === 'CreationDate') doc.getCreationDate();
      else doc.getModificationDate();
    } catch {
      const said = textOf(info.lookup(N(key)));
      const m = /^\D{0,3}(\d{4})(\d\d)(\d\d)(\d\d)?(\d\d)?(\d\d)?/.exec(said);
      const when = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))) : new Date(said);
      if (Number.isNaN(+when)) info.delete(N(key));
      else info.set(N(key), PDFString.fromDate(when));
    }
  }
}
