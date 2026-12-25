import { PDFDict, PDFName, PDFRawStream, PDFSignature, PDFStream, PDFString, decodePDFRawStream, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { FontBook, loadPdf, placeForm, savePdf, textWidth, type Face, type PageForm } from '../doc';
import { UserError, type OpCtx, type OutFile, type PdfFile } from '../env';
import { layLines } from '../fonts';
import { NAME_WORDS, POST_WORDS, type DateStyle } from '../lexicon';
import { fingerprint, hasSeal, REQUEST } from '../marks';
import { baseName, pageList } from '../pages';
import { Painter } from '../painter';
import { withPdfium, type Box } from '../pdfium';
import { drawn, filled, fitText, moment, nextUp, partyColor, SPOT_TITLES, waiting, type AnswerInput, type Party, type RequestInput, type SignAnswer, type SignRequest, type SignSpot, type SpotKind, type SpotValue } from '../signing';
import { bake, type FieldObj } from './bake';
import { pictureForm } from './decorate';
import { fieldPlaces, findFields, type FoundField } from './forms';
import { pdfOut, plain, safeName } from './organize';

/**
 * Запрос на подпись без сервера. Кто подписывает, где и что поставить, записано в самом PDF:
 * файл обходит всех по почте, а каждая копия помнит, кто уже подписал.
 * Места стоят настоящими полями, поэтому заполнить их можно и в чужой программе.
 */

const N = (k: string) => PDFName.of(k);
const INK = '#1f2a7a';

/* ------------------------------ Хранение в файле ------------------------------ */

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
const some = (v: unknown, max?: number) => str(v, max) || undefined;
const real = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, 2000) : []);

/** Файл прислали по почте, поэтому верим только тому, что похоже на запрос */
function parse(json: string): SignRequest | null {
  const r = JSON.parse(json) as Record<string, unknown>;
  if (r?.v !== 1) return null;
  const from = (r.from ?? {}) as Record<string, unknown>;
  const people = list(r.people).map((p): Party => ({ id: str(p.id), name: str(p.name), email: some(p.email) }));
  const spots = list(r.spots).filter((s) => str(s.kind) in SPOT_TITLES && people.some((p) => p.id === s.who)).map((s): SignSpot => ({
    id: str(s.id), who: str(s.who), kind: s.kind as SpotKind, page: Math.max(0, Math.round(real(s.page))), x: real(s.x), y: real(s.y), w: Math.max(4, real(s.w)), h: Math.max(4, real(s.h)),
    label: some(s.label), must: s.must !== false, field: str(s.field),
  }));
  if (!people.length || !spots.length) return null;
  const answers = list(r.answers).filter((a) => people.some((p) => p.id === a.who) && !Number.isNaN(+new Date(str(a.at)))).map((a): SignAnswer => ({
    who: str(a.who), at: str(a.at), zone: real(a.zone),
    values: Object.fromEntries(Object.entries((a.values ?? {}) as Record<string, Record<string, unknown>>).slice(0, 2000).map(([k, v]) => [k, { text: some(v?.text, 4000), on: v?.on === true || undefined, picture: some(v?.picture) }])),
  }));
  return {
    id: str(r.id), title: str(r.title), from: { name: str(from.name), email: some(from.email) }, note: some(r.note, 4000), due: /^\d{4}-\d\d-\d\d$/.test(str(r.due)) ? str(r.due) : undefined,
    queue: r.queue === true, made: str(r.made), zone: real(r.zone), hash: str(r.hash), dates: (str(r.dates) || 'dd.mm.yyyy') as DateStyle, people, spots, answers, sheets: real(r.sheets) || undefined,
  };
}

/** Под каким именем запрос лежит в документе. Второе прежнее: так его записывала версия 1.0. */
const NAMES = [N('Listo'), N('Ottisk')];

const own = (doc: PDFDocument): PDFStream | null => {
  const piece = doc.catalog.lookup(N('PieceInfo'));
  for (const name of piece instanceof PDFDict ? NAMES : []) {
    const mine = (piece as PDFDict).lookup(name);
    const s = mine instanceof PDFDict ? mine.lookup(N('Private')) : null;
    if (s instanceof PDFStream && REQUEST.some((type) => s.dict.lookup(N('Type')) === N(type))) return s;
  }
  return null;
};

const bytesOf = (s: PDFStream) => new Uint8Array(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents());

function read(doc: PDFDocument): { req: SignRequest; pictures: Map<string, Uint8Array> } | null {
  const s = own(doc);
  if (!s) return null;
  try {
    const req = parse(new TextDecoder().decode(bytesOf(s)));
    if (!req) return null;
    const pics = s.dict.lookup(N('Pictures'));
    const pictures = new Map<string, Uint8Array>();
    if (pics instanceof PDFDict) for (const k of pics.keys()) {
      const p = pics.lookup(k);
      if (p instanceof PDFStream) pictures.set(k.decodeText(), bytesOf(p));
    }
    return { req, pictures };
  } catch {
    return null;
  }
}

function store(doc: PDFDocument, req: SignRequest, pictures: Map<string, Uint8Array>): void {
  const { context, catalog } = doc;
  const stream = context.flateStream(new TextEncoder().encode(JSON.stringify({ v: 1, ...req })), { Type: REQUEST[0] });
  if (pictures.size) stream.dict.set(N('Pictures'), context.obj(Object.fromEntries([...pictures].map(([k, b]) => [k, context.register(context.stream(b))]))));
  const mine = context.obj({ LastModified: PDFString.fromDate(new Date()), Private: context.register(stream) });
  const piece = catalog.lookup(N('PieceInfo'));
  if (piece instanceof PDFDict) {
    for (const name of NAMES) piece.delete(name);
    piece.set(NAMES[0], mine);
  } else catalog.set(N('PieceInfo'), context.obj({ Listo: mine }));
}

/** Служебные данные других программ убираем, а запрос на подпись нет: без него файл некому будет вернуть */
export function dropPieceInfo(doc: PDFDocument): void {
  const piece = doc.catalog.lookup(N('PieceInfo'));
  if (piece instanceof PDFDict && own(doc)) for (const k of piece.keys()) if (!NAMES.includes(k)) piece.delete(k);
  if (!own(doc)) doc.catalog.delete(N('PieceInfo'));
}

/** Запрос из файла. Места, где поля ещё стоят, берём с самих страниц. */
export async function readRequest(file: PdfFile): Promise<SignRequest | null> {
  const doc = await loadPdf(file);
  const got = read(doc);
  return got && fresh(doc, got.req);
}

function fresh(doc: PDFDocument, req: SignRequest): SignRequest {
  const at = new Map(fieldPlaces(doc).map((f) => [f.name, f.places[0]]));
  return { ...req, spots: req.spots.map((s) => { const p = at.get(s.field); return p ? { ...s, page: p.page, ...p.box } : s; }) };
}

/* ------------------------------ Подготовка ------------------------------ */

const pale = (c: string, k = 0.12) => `#${[1, 3, 5].map((i) => Math.round(255 - (255 - parseInt(c.slice(i, i + 2), 16)) * k).toString(16).padStart(2, '0')).join('')}`;

export async function makeRequest(file: PdfFile, o: RequestInput, ctx: OpCtx): Promise<OutFile[]> {
  if (!o.spots.length) throw new UserError(t('Отметьте на листе хотя бы одно место: выберите, что нужно, и щёлкните по странице.'));
  const idle = o.people.find((p) => !o.spots.some((s) => s.who === p.id));
  if (idle) throw new UserError(t`Для подписанта «${idle.name}» на листах нет ни одного места. Отметьте его или уберите подписанта из списка.`);
  const src = await loadPdf(file);
  const taken = new Set(fieldPlaces(src).map((f) => f.name));
  const name = (s: { kind: SpotKind; who: string; label?: string }) => {
    // Точка в имени поля PDF означает вложенность
    const base = `${s.label || SPOT_TITLES[s.kind]}, ${o.people.find((p) => p.id === s.who)?.name ?? ''}`.replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
    let out = base;
    for (let i = 2; taken.has(out); i++) out = `${base} ${i}`;
    taken.add(out);
    return out;
  };
  const spots = [...o.spots].sort((a, b) => a.page - b.page || (Math.abs(a.y + a.h - b.y - b.h) > 12 ? a.y + a.h - b.y - b.h : a.x - b.x)).map((s): SignSpot => ({ ...s, field: name(s) }));
  const objects = spots.map((s): FieldObj => {
    const color = partyColor(o.people.findIndex((p) => p.id === s.who));
    return {
      kind: 'field', id: s.id, page: s.page, x: s.x, y: s.y, w: s.w, h: s.h, name: s.field, required: s.must, fill: pale(color), border: pale(color, 0.45), color: INK,
      ...(drawn(s.kind) ? { type: 'signature', label: s.field, color } : s.kind === 'check' ? { type: 'check' } : s.kind === 'date' ? { type: 'date', format: o.dates } : { type: s.h > 34 ? 'multiline' : 'text' }),
    };
  });
  const bytes = await bake(file, { objects, erase: {}, assets: {} }, ctx);
  const doc = await loadPdf({ name: file.name, bytes });
  const now = new Date();
  const title = o.title?.trim() || baseName(file.name);
  store(doc, {
    id: crypto.randomUUID(), title, from: { name: o.from.name.trim(), email: o.from.email?.trim() || undefined }, note: o.note?.trim() || undefined, due: o.due || undefined, queue: o.queue && o.people.length > 1,
    made: now.toISOString(), zone: -now.getTimezoneOffset(), hash: await fingerprint(file.bytes), dates: o.dates, people: o.people, spots, answers: [],
  }, new Map());
  const out = pdfOut(t`${safeName(title)} — на подпись.pdf`, await savePdf(doc), t`мест: ${spots.length}, подписантов: ${o.people.length}`);
  if (hasSeal(file.bytes)) out.warn = t('электронная подпись, которая стояла в файле, больше не действует: в него добавили места');
  return [out];
}

type Loose = Omit<SignSpot, 'id' | 'field'>;
const low = (f: { y: number; h: number }) => f.y + f.h;

/**
 * Места, которые в документе уже есть: строки для подписей, а рядом с ними даты, имена, должности и «М.П.».
 * Чья строка, узнаём по фамилии, а без неё раздаём по порядку: в ряду слева направо, ряды сверху вниз.
 * Пока имён никто не вписал, берём их из самого документа.
 */
export async function findSpots(file: PdfFile, given: Party[], ctx: OpCtx): Promise<{ people: Party[]; spots: Loose[]; scans: number }> {
  const { fields, scans, seals } = await findFields(file, { lines: true, cells: true, checks: false, seals: true }, ctx);
  const signs = fields.filter((f) => f.type === 'signature').sort((a, b) => a.page - b.page || low(a) - low(b));
  const rows: FoundField[][] = [];
  for (const s of signs) {
    const row = rows.at(-1);
    if (row && row[0].page === s.page && Math.abs(low(row[0]) - low(s)) < 14) row.push(s);
    else rows.push([s]);
  }
  rows.forEach((r) => r.sort((a, b) => a.x - b.x));

  let people = given;
  if (given.every((p) => !p.name.trim())) {
    const names = [...new Set(rows.flat().map((s) => s.person ?? ''))].filter(Boolean);
    const count = Math.max(given.length, names.length || Math.max(0, ...rows.map((r) => r.length)));
    people = Array.from({ length: count }, (_, i): Party => ({ ...given[i], id: given[i]?.id ?? crypto.randomUUID(), name: names[i] ?? '' }));
  }
  const named = (text: string) => people.find((p) => p.name.toLowerCase().split(/[\s.]+/).some((w) => w.length > 2 && text.toLowerCase().includes(w)));
  const owner = new Map<FoundField, string>();
  let n = 0;
  for (const row of rows) row.forEach((s, i) => owner.set(s, (named(s.name) ?? people[(row.length > 1 ? i : n++) % people.length]).id));

  // Сначала идёт подпись, а дата и должность к ней стоят ниже: до подписи снизу «дальше»
  const nearest = (f: Loose | (Box & { page: number }), reach: number) => {
    const far = (s: FoundField) => Math.hypot(s.x + s.w / 2 - f.x - f.w / 2, Math.max(low(f) - low(s), (low(s) - low(f)) * 1.6) * 3);
    return signs.filter((s) => s.page === f.page && Math.abs(low(s) - low(f)) < reach).sort((a, b) => far(a) - far(b))[0];
  };
  const spots = fields.flatMap((f): Loose[] => {
    const at = { page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, must: true };
    if (owner.has(f)) {
      // Строка тонкая, а подпись размашистая: берём место над ней
      const h = Math.max(f.h, 30);
      return [{ ...at, kind: 'sign', who: owner.get(f)!, y: Math.max(0, f.y - (h - f.h)), h }];
    }
    const kind: SpotKind | null = f.type === 'date' ? 'date' : f.type !== 'text' ? null : NAME_WORDS.test(f.name) ? 'name' : POST_WORDS.test(f.name) ? 'text' : null;
    const near = kind && nearest(at, 90);
    return near ? [{ ...at, kind, who: owner.get(near)!, ...(kind === 'text' ? { label: f.name.replace(/ \d+$/, '') } : {}) }] : [];
  });
  const size = 110;
  for (const m of seals) {
    const s = nearest(m, 110);
    // Печать ставят не все, поэтому место не обязательное. Подпись им не закрываем.
    if (s) spots.push({ page: m.page, x: m.x + m.w / 2 - size / 2, y: Math.max(m.y + m.h / 2 - size / 2, low(s) + 2), w: size, h: size, kind: 'stamp', who: owner.get(s)!, must: false });
  }
  return { people, spots, scans: scans.length };
}

/* ------------------------------ Подпись ------------------------------ */

/** Вписать ответ в страницы: на месте полей остаётся сам текст и картинки */
class Pen {
  private book: FontBook;
  private forms = new Map<string, Promise<PageForm>>();
  constructor(readonly doc: PDFDocument, readonly req: SignRequest, readonly pictures: Map<string, Uint8Array>) {
    this.book = new FontBook(doc);
  }

  face(text: string, bold = false): Promise<Face> {
    return this.book.face('arial', { bold }).then((f) => this.book.cover(f, text));
  }

  picture(key: string): Promise<PageForm> | null {
    const bytes = this.pictures.get(key);
    if (!bytes) return null;
    if (!this.forms.has(key)) this.forms.set(key, pictureForm(this.doc, bytes));
    return this.forms.get(key)!;
  }

  async write(a: SignAnswer): Promise<void> {
    const form = this.doc.getForm();
    const pages = this.doc.getPages();
    const now = fresh(this.doc, this.req).spots;
    for (const s of now.filter((x) => x.who === a.who)) {
      const field = form.getFieldMaybe(s.field);
      if (field) form.removeField(field);
      const v = a.values[s.id];
      if (pages[s.page] && filled(v)) await this.put(pages[s.page], s, v!);
    }
    // Пустых полей для подписи не осталось: больше не обещаем их другим программам
    if (!form.getFields().some((f) => f instanceof PDFSignature)) (form.acroForm as unknown as { dict: PDFDict }).dict.delete(N('SigFlags'));
  }

  private async put(page: PDFPage, s: SignSpot, v: SpotValue): Promise<void> {
    if (v.picture) {
      const pic = await this.picture(v.picture);
      if (!pic) return;
      const k = Math.min(s.w / pic.width, s.h / pic.height);
      const [w, h] = [pic.width * k, pic.height * k];
      return placeForm(page, pic, { x: s.x + (s.w - w) / 2, y: s.y + (s.h - h) * (s.kind === 'stamp' ? 0.5 : 1), w, h });
    }
    const p = new Painter(this.doc, s.w, s.h);
    if (v.on) {
      const d = Math.min(s.w, s.h);
      const [x, y] = [(s.w - d) / 2, (s.h - d) / 2];
      p.path(`M${x + d * 0.2} ${y + d * 0.54} L${x + d * 0.42} ${y + d * 0.76} L${x + d * 0.82} ${y + d * 0.26}`, { stroke: INK, lineWidth: Math.max(1, d * 0.12), cap: 'round', join: 'round' });
    } else {
      const text = v.text!.trim();
      const face = await this.face(text);
      const { lines, size } = fitText(text, s, (x, z) => textWidth(face, x, z));
      const lead = size * 1.25;
      lines.forEach((l, i) => p.text(face, l.trimEnd(), 2, (s.h - lines.length * lead) / 2 + lead * i + size * 0.98, size, { color: INK }));
    }
    placeForm(page, p.toForm(), s);
  }
}

/** Отпечаток каждой страницы без мест для подписи. Один и тот же документ рисуется точка в точку, поэтому любая правка видна. */
async function looks(file: PdfFile, req: SignRequest): Promise<string[]> {
  return withPdfium(file, async (d) => {
    const out: string[] = [];
    for (let i = 0; i < d.pageCount - (req.sheets ?? 0); i++) {
      const r = d.render(i, 1);
      for (const s of req.spots) if (s.page === i) {
        const [x0, x1] = [Math.max(0, Math.floor(s.x) - 2), Math.min(r.width, Math.ceil(s.x + s.w) + 2)];
        for (let y = Math.max(0, Math.floor(s.y) - 2); y < Math.min(r.height, Math.ceil(s.y + s.h) + 2); y++) r.data.fill(255, (y * r.width + x0) * 4, (y * r.width + x1) * 4);
      }
      out.push(await fingerprint(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength)));
    }
    return out;
  });
}

const cleanName = (s: string) => safeName(s).slice(0, 60);

async function finish(doc: PDFDocument, pen: Pen): Promise<OutFile> {
  const { req } = pen;
  const left = waiting(req);
  if (left.length) {
    store(doc, req, pen.pictures);
    const last = req.people.find((p) => p.id === req.answers.at(-1)!.who)!;
    return pdfOut(`${cleanName(req.title)} — ${cleanName(req.answers.length > 1 ? t`подписали ${req.answers.length} из ${req.people.length}` : last.name)}.pdf`, await savePdf(doc), t`ещё не подписали: ${left.map((p) => p.name).join(', ')}`);
  }
  const before = doc.getPageCount();
  await recordSheets(pen);
  // Картинки уже на страницах, вторая копия в готовом файле не нужна
  store(doc, { ...req, sheets: doc.getPageCount() - before }, new Map());
  return pdfOut(t`${cleanName(req.title)} — подписан.pdf`, await savePdf(doc), t`подписали все: ${req.people.map((p) => p.name).join(', ')}`);
}

export async function answerRequest(file: PdfFile, o: AnswerInput): Promise<OutFile[]> {
  const doc = await loadPdf({ name: file.name, bytes: await plain(file) });
  const got = read(doc);
  if (!got) throw new UserError(t`В «${file.name}» нет запроса на подпись`);
  const { req, pictures } = got;
  const me = req.people.find((p) => p.id === o.who);
  if (!me) throw new UserError(t('Выберите, кто подписывает'));
  if (!waiting(req).includes(me)) throw new UserError(t`${me.name}: подпись в этом файле уже есть`);
  const turn = nextUp(req);
  if (!turn.includes(me)) throw new UserError(t`Файл подписывают по очереди. Сейчас очередь за другим подписантом: ${turn[0].name}.`);
  const mine = req.spots.filter((s) => s.who === me.id);
  const empty = mine.filter((s) => s.must && !filled(o.values[s.id])).length;
  if (empty) throw new UserError(t`Заполнены не все места, осталось: ${empty}`);
  const values: Record<string, SpotValue> = {};
  for (const s of mine) {
    const v = o.values[s.id];
    if (!filled(v)) continue;
    if (v.picture) {
      const key = `p${(await fingerprint(v.picture)).slice(0, 16)}`;
      pictures.set(key, v.picture);
      values[s.id] = { picture: key };
    } else values[s.id] = v.on ? { on: true } : { text: v.text!.trim() };
  }
  const answer: SignAnswer = { who: me.id, at: o.at, zone: o.zone, values };
  req.answers.push(answer);
  const pen = new Pen(doc, req, pictures);
  await pen.write(answer);
  return [await finish(doc, pen)];
}

/* ------------------------------ Сбор копий ------------------------------ */

/** Каждый подписал свою копию: переносим все подписи в один файл */
export async function gatherSignatures(files: PdfFile[], ctx: OpCtx): Promise<OutFile[]> {
  const copies: { file: PdfFile; doc: PDFDocument; req: SignRequest; pictures: Map<string, Uint8Array> }[] = [];
  const strange: string[] = [];
  for (const [i, f] of files.entries()) {
    ctx.progress((i / files.length) * 0.4, t`Читаю «${f.name}»`);
    const file = { name: f.name, bytes: await plain(f) };
    const doc = await loadPdf(file);
    const got = read(doc);
    if (got) copies.push({ file, doc, ...got });
    else strange.push(f.name);
  }
  if (!copies.length) throw new UserError(t('Среди файлов нет ни одного запроса на подпись. Положите на стол копии, которые вам вернули.'));
  const other = copies.find((c) => c.req.id !== copies[0].req.id);
  if (other) throw new UserError(t`«${copies[0].file.name}» и «${other.file.name}» — это разные документы. Оставьте на столе копии одного.`);
  // За основу берём копию, где подписей больше всего
  copies.sort((a, b) => b.req.answers.length - a.req.answers.length);
  const [base, ...rest] = copies;
  if (rest.length) {
    const seen: string[][] = [];
    for (const [i, c] of copies.entries()) {
      ctx.progress(0.4 + (i / copies.length) * 0.4, t('Сверяю копии'));
      seen.push(await looks(c.file, c.req));
      const bad = seen[0].findIndex((h, p) => h !== seen[i][p]);
      if (bad >= 0 || seen[0].length !== seen[i].length) {
        throw new UserError(t`«${base.file.name}» и «${c.file.name}» отличаются не только подписями${bad >= 0 ? t`, посмотрите страницу ${bad + 1}` : ''}. Сравните их инструментом «Сравнить два файла» и уберите со стола лишнюю копию.`);
      }
    }
  }
  const pen = new Pen(base.doc, base.req, base.pictures);
  const twice: string[] = [];
  let added = 0;
  for (const c of rest) {
    for (const a of c.req.answers) {
      const have = base.req.answers.find((x) => x.who === a.who);
      if (have) {
        if (have.at !== a.at) twice.push(base.req.people.find((p) => p.id === a.who)!.name);
        continue;
      }
      c.pictures.forEach((b, k) => base.pictures.set(k, b));
      base.req.answers.push(a);
      await pen.write(a);
      added++;
    }
  }
  if (!base.req.answers.length) throw new UserError(t('Ни одна копия ещё не подписана'));
  ctx.progress(0.9, t('Собираю файл'));
  // Одна готовая копия без добавок: переписывать нечего
  const out = base.req.sheets && !added ? pdfOut(base.file.name, base.file.bytes, t`подписали все: ${base.req.people.map((p) => p.name).join(', ')}`) : await finish(base.doc, pen);
  const left = waiting(base.req);
  const warn = [
    left.length ? t`ещё не подписали: ${left.map((p) => p.name).join(', ')}` : '',
    strange.length ? t`без запроса на подпись, в работу не попали: ${strange.join(', ')}` : '',
    twice.length ? t`подписали две копии, взята первая: ${[...new Set(twice)].join(', ')}` : '',
  ].filter(Boolean).join('; ');
  if (left.length) out.note = t`подписали: ${base.req.answers.map((a) => base.req.people.find((p) => p.id === a.who)!.name).join(', ')}`;
  if (warn) out.warn = warn;
  return [out];
}

/* ------------------------------ Лист подписания ------------------------------ */

async function recordSheets(pen: Pen): Promise<void> {
  const { doc, req } = pen;
  const [W, H, M] = [595.28, 841.89, 56];
  const everything = JSON.stringify(req);
  const face = await pen.face(everything);
  const bold = await pen.face(everything, true);
  const [ink, soft, line] = ['#1d1d1f', '#6e6e73', '#d2d2d7'];
  let p = new Painter(doc, W, H);
  let y = M;
  const close = () => {
    placeForm(doc.addPage([W, H]), p.toForm(), { x: 0, y: 0, w: W, h: H });
    p = new Painter(doc, W, H);
    y = M;
  };
  const room = (h: number) => { if (y + h > H - M) close(); };
  const say = (text: string, x: number, size: number, w: number, o: { color?: string; face?: Face } = {}) => {
    const f = o.face ?? face;
    for (const l of layLines(text, w, (s) => textWidth(f, s, size))) {
      room(size * 1.4);
      p.text(f, l.trimEnd(), x, y + size, size, { color: o.color ?? ink });
      y += size * 1.4;
    }
  };

  say(t('Лист подписания'), M, 22, W - 2 * M, { face: bold });
  y += 10;
  const pages = doc.getPageCount();
  const facts: [string, string][] = [
    [t('Документ'), req.title],
    [t('Страниц'), String(pages)],
    ...(req.from.name || req.from.email ? [[t('Отправитель'), [req.from.name, req.from.email].filter(Boolean).join(', ')] as [string, string]] : []),
    [t('Запрос создан'), moment(req.made, req.zone)],
    [t('SHA-256 исходного файла'), req.hash.replace(/(.{32})/, '$1\n')],
  ];
  for (const [k, v] of facts) {
    const top = y;
    say(k, M, 9.5, 140, { color: soft });
    const end = y;
    y = top;
    say(v, M + 150, 9.5, W - 2 * M - 150);
    y = Math.max(y, end) + 4;
  }
  y += 14;
  for (const a of req.answers) {
    const who = req.people.find((x) => x.id === a.who)!;
    const mine = req.spots.filter((s) => s.who === a.who && filled(a.values[s.id]));
    const groups = new Map<string, number[]>();
    for (const s of mine) groups.set(s.label || SPOT_TITLES[s.kind], [...(groups.get(s.label || SPOT_TITLES[s.kind]) ?? []), s.page + 1]);
    const where = [...groups].map(([k, v]) => t`${k}: стр. ${pageList([...new Set(v)])}`).join('; ');
    room(96);
    p.line(M, y, W - M, y, { stroke: line, lineWidth: 0.75 });
    y += 14;
    const top = y;
    const text = W - 2 * M - 180;
    say(who.name, M, 13, text, { face: bold });
    if (who.email) say(who.email, M, 9.5, text, { color: soft });
    y += 3;
    say(t`Подписано ${moment(a.at, a.zone)}`, M, 9.5, text);
    say(where, M, 9.5, text, { color: soft });
    const key = a.values[mine.find((s) => s.kind === 'sign' && a.values[s.id].picture)?.id ?? mine.find((s) => drawn(s.kind))?.id ?? '']?.picture;
    const pic = key ? await pen.picture(key) : null;
    if (pic) {
      const k = Math.min(160 / pic.width, 56 / pic.height);
      p.form(pic, W - M - pic.width * k, top, pic.width * k, pic.height * k);
    }
    y = Math.max(y, top + 60) + 14;
  }
  room(60);
  p.line(M, y, W - M, y, { stroke: line, lineWidth: 0.75 });
  y += 14;
  say(t('Время записано по часам устройства, на котором подписывали. Лист показывает, кто и когда заполнил места в документе, но личность подписавших не подтверждает. Свериться с исходным файлом можно по отпечатку SHA-256.'), M, 8.5, W - 2 * M, { color: soft });
  close();
}
