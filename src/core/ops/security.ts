import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFRef, PDFStream, PDFString, type PDFObject } from '@cantoo/pdf-lib';
import { colon, locale, t } from '@/i18n';
import { UserError, type OutFile, type PdfFile } from '../env';
import { dropAllFiles, dropAnnots } from '../carry';
import { FontBook, geometry, loadPdf, savePdf, sound, textWidth, visualRect, widgetLook } from '../doc';
import { pictureForm } from './decorate';
import { Painter } from '../painter';
import { baseName, mm, plural } from '../pages';
import { compact, decrypt, looksEncrypted, reason, runQpdf } from '../qpdf';
import { rework } from '../rework';
import { pdfOut, plain } from './organize';
import { readToken, TIME_TOKEN, TST, type TimeInfo } from './timestamp';

const N = (k: string) => PDFName.of(k);

/* ------------------------------ Пароли ------------------------------ */

export interface ProtectOptions {
  openPassword?: string;
  /** Пароль, который снимает запреты */
  ownerPassword?: string;
  allowPrint: 'full' | 'low' | 'none';
  allowCopy: boolean;
  allowEdit: boolean;
  allowComments: boolean;
  allowForms: boolean;
  allowAssemble: boolean;
  algorithm: 'aes256' | 'aes128';
}

export async function protect(file: PdfFile, o: ProtectOptions): Promise<OutFile[]> {
  const limits = o.allowPrint !== 'full' || !o.allowCopy || !o.allowEdit || !o.allowComments || !o.allowForms || !o.allowAssemble;
  if (!o.openPassword && !o.ownerPassword && !limits) throw new UserError(t('Придумайте пароль на открытие или запретите что-нибудь'));
  if (limits && o.ownerPassword && o.ownerPassword === o.openPassword) throw new UserError(t('Пароль на открытие и пароль для снятия запретов должны отличаться, иначе запреты не сработают'));
  // Запреты держатся на втором пароле. Не задан — придумываем сами и показываем человеку.
  const owner = o.ownerPassword || (limits ? randomPassword() : o.openPassword) || '';
  const yn = (v: boolean) => (v ? 'y' : 'n');
  const args = ['--encrypt', `--user-password=${o.openPassword ?? ''}`, `--owner-password=${owner}`, `--bits=${o.algorithm === 'aes128' ? '128' : '256'}`];
  if (o.algorithm === 'aes128') args.push('--use-aes=y');
  args.push(`--print=${o.allowPrint}`, `--extract=${yn(o.allowCopy)}`, `--annotate=${yn(o.allowComments)}`, `--form=${yn(o.allowForms)}`, `--modify-other=${yn(o.allowEdit)}`, `--assemble=${yn(o.allowAssemble)}`, '--', '{0}', '{out}');
  const r = await runQpdf([await sound(file)], args);
  if (!r.out) throw new UserError(t('Не удалось поставить пароль: ') + reason(r.log), 'broken');
  return [pdfOut(file.name, r.out, limits && !o.ownerPassword ? t`запреты снимает пароль ${owner}, сохраните его` : undefined)];
}

/** Без похожих символов: его будут переписывать глазами */
function randomPassword(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint32Array(12))].map((n) => abc[n % abc.length]).join('');
}

export async function unlock(file: PdfFile): Promise<OutFile[]> {
  if (!looksEncrypted(file.bytes)) return [pdfOut(file.name, file.bytes, t('защиты и так не было'))];
  return [pdfOut(file.name, await decrypt(file), t('пароль и запреты сняты'))];
}

/* ------------------------------ Очистка ------------------------------ */

export interface SanitizeOptions {
  scripts: boolean;
  metadata: boolean;
  attachments: boolean;
  comments: boolean;
  links: boolean;
  hiddenText: boolean;
  structure: boolean;
}

/** Убрать всё, чего не видно на странице, но что уходит вместе с файлом */
export async function sanitize(file: PdfFile, o: SanitizeOptions): Promise<OutFile[]> {
  const found: string[] = [];
  const add = (n: number, what: string) => {
    if (n) found.push(colon(what, n));
  };
  const doc = await loadPdf({ name: file.name, bytes: await plain(file) });
  if (o.hiddenText) {
    let n = 0;
    await rework(doc, doc.getPageIndices(), (d, at) => {
      const removed = d.removeInvisibleText(at);
      n += removed;
      return removed > 0;
    });
    add(n, t('невидимый текст'));
  }
  const { catalog } = doc;
  const names = catalog.lookup(N('Names'));
  if (o.scripts) {
    let n = 0;
    if (names instanceof PDFDict && names.has(N('JavaScript'))) {
      names.delete(N('JavaScript'));
      n++;
    }
    for (const k of ['OpenAction', 'AA']) {
      if (k === 'OpenAction' && !(catalog.lookup(N(k)) instanceof PDFDict)) continue; // просто «открыть на странице 1»
      if (catalog.has(N(k))) {
        catalog.delete(N(k));
        n++;
      }
    }
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      if (obj.has(N('AA'))) {
        obj.delete(N('AA'));
        n++;
      }
      const a = obj.lookup(N('A'));
      if (a instanceof PDFDict && /^\/(JavaScript|Launch|SubmitForm|ImportData|Rendition|Movie|Sound)$/.test(String(a.lookup(N('S'))))) {
        obj.delete(N('A'));
        n++;
      }
    }
    const form = catalog.lookup(N('AcroForm'));
    if (form instanceof PDFDict && form.has(N('XFA'))) {
      form.delete(N('XFA'));
      n++;
    }
    add(n, t('сценарии и автодействия'));
  }
  if (o.attachments) {
    add(dropAllFiles(doc), t('вложения'));
  }
  if (o.comments) add(dropAnnots(doc, (t) => !['/Link', '/Widget', '/FileAttachment'].includes(t)), t('комментарии'));
  if (o.links) add(dropAnnots(doc, (t) => t === '/Link'), t('ссылки'));
  if (o.metadata) {
    let n = 0;
    const { trailerInfo } = doc.context;
    if (trailerInfo.Info) n++;
    trailerInfo.Info = undefined;
    trailerInfo.ID = undefined;
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      const d = obj instanceof PDFStream ? obj.dict : obj;
      if (!(d instanceof PDFDict)) continue;
      for (const k of ['Metadata', 'PieceInfo', 'LastModified']) {
        if (d.has(N(k))) {
          d.delete(N(k));
          n++;
        }
      }
    }
    add(n, t('свойства'));
  }
  if (o.structure) {
    let n = 0;
    if (catalog.has(N('StructTreeRoot'))) {
      for (const k of ['StructTreeRoot', 'MarkInfo']) catalog.delete(N(k));
      n++;
    }
    // Миниатюра хранит прежний вид страницы: на ней видно то, что вы уже убрали
    for (const p of doc.getPages()) if (p.node.has(N('Thumb'))) {
      p.node.delete(N('Thumb'));
      n++;
    }
    add(n, t('описание структуры'));
  }
  return [pdfOut(file.name, await compact(await savePdf(doc)), found.length ? t`убрано — ${found.join(', ')}` : t('лишнего не нашлось'))];
}

/* ------------------------------ Сертификат ------------------------------ */

const loadForge = async () => {
  const m = await import('node-forge');
  return (m as unknown as { default?: typeof m }).default ?? m;
};
type Forge = Awaited<ReturnType<typeof loadForge>>;

const toBin = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const fromBin = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};

export async function createCertificate(o: { name: string; organization?: string; email?: string; years: number; password: string }): Promise<OutFile[]> {
  if (!o.name.trim()) throw new UserError(t('Укажите имя владельца'));
  if (o.password.length < 4) throw new UserError(t('Пароль к сертификату — не короче 4 символов'));
  const forge = await loadForge();
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  // WebCrypto отдаёт ключ в обёртке PKCS#8, forge ждёт само содержимое
  const pkcs8 = forge.asn1.fromDer(toBin(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))));
  const key = forge.pki.privateKeyFromAsn1(pkcs8) as Pfx['key'];
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = '00' + forge.util.bytesToHex(forge.random.getBytesSync(15));
  cert.validity.notBefore = new Date(Date.now() - 3600_000);
  cert.validity.notAfter = new Date(cert.validity.notBefore);
  cert.validity.notAfter.setFullYear(cert.validity.notAfter.getFullYear() + Math.min(30, Math.max(1, o.years)));
  const utf = (name: string, value: string) => ({ name, value, valueTagClass: forge.asn1.Type.UTF8 as never });
  const attrs = [utf('commonName', o.name.trim())];
  if (o.organization?.trim()) attrs.push(utf('organizationName', o.organization.trim()));
  if (o.email?.trim()) attrs.push({ name: 'emailAddress', value: o.email.trim() } as never);
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    { name: 'extKeyUsage', emailProtection: true, clientAuth: true, '1.3.6.1.4.1.311.10.3.12': true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(key, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(key, [cert], o.password, { algorithm: '3des', friendlyName: 'Listo' });
  return [{ name: `${o.name.trim().replace(/[\\/:*?"<>|]/g, ' ')}.pfx`, bytes: fromBin(forge.asn1.toDer(p12).getBytes()), mime: 'application/x-pkcs12', note: t`действует до ${cert.validity.notAfter.toLocaleDateString(locale())}` }];
}

export interface CertInfo {
  subject: string;
  organization?: string;
  issuer: string;
  serial: string;
  from: Date;
  to: Date;
  selfSigned: boolean;
}

interface Pfx {
  key: import('node-forge').pki.rsa.PrivateKey;
  cert: import('node-forge').pki.Certificate;
  chain: import('node-forge').pki.Certificate[];
  info: CertInfo;
}

async function openPfx(forge: Forge, bytes: Uint8Array, password: string): Promise<Pfx> {
  let p12;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(toBin(bytes)), false, password);
  } catch (e) {
    if (/password|MAC/i.test(String(e))) throw new UserError(t('Пароль к сертификату не подошёл'), 'password-wrong');
    throw new UserError(t('Не удалось прочитать сертификат. Нужен файл PFX или P12 с ключом RSA. Ключи КриптоПро и токены здесь не работают.'));
  }
  const { oids } = forge.pki;
  const bags = [...(p12.getBags({ bagType: oids.pkcs8ShroudedKeyBag })[oids.pkcs8ShroudedKeyBag] ?? []), ...(p12.getBags({ bagType: oids.keyBag })[oids.keyBag] ?? [])];
  const key = bags.find((b) => b.key)?.key as Pfx['key'] | undefined;
  const chain = (p12.getBags({ bagType: oids.certBag })[oids.certBag] ?? []).map((b) => b.cert).filter((c): c is Pfx['cert'] => !!c);
  if (!key || !chain.length) throw new UserError(t('В этом файле нет закрытого ключа: подписывать нечем'));
  const cert = chain.find((c) => (c.publicKey as unknown as Pfx['key']).n?.equals(key.n)) ?? chain[0];
  // forge читает имена как байты, а записывает как текст: без этого кириллица в имени издателя
  // кодируется дважды, и подпись перестаёт находить свой сертификат
  for (const who of [cert.issuer, cert.subject]) {
    for (const a of who.attributes) {
      if ((a.valueTagClass as unknown) !== forge.asn1.Type.UTF8 || typeof a.value !== 'string') continue;
      try {
        a.value = forge.util.decodeUtf8(a.value);
      } catch {
        /* уже текст */
      }
    }
  }
  const field = (who: 'subject' | 'issuer', f: string) => {
    const a = cert[who].getField(f) as { value?: string; valueTagClass?: number } | null;
    // BMPString: по два байта на букву
    if (a?.valueTagClass === forge.asn1.Type.BMPSTRING && a.value) return [...a.value.matchAll(/([^])([^])/g)].map((m) => String.fromCharCode((m[1].charCodeAt(0) << 8) | m[2].charCodeAt(0))).join('');
    return a?.value || undefined;
  };
  const subject = field('subject', 'CN') ?? field('subject', 'O') ?? t('без имени');
  return {
    key, cert, chain,
    info: { subject, organization: field('subject', 'O'), issuer: field('issuer', 'CN') ?? field('issuer', 'O') ?? '—', serial: cert.serialNumber, from: cert.validity.notBefore, to: cert.validity.notAfter, selfSigned: cert.issuer.hash === cert.subject.hash },
  };
}

/* ------------------------------ Подпись ------------------------------ */

export interface SignOptions {
  pfx: Uint8Array;
  password: string;
  reason?: string;
  location?: string;
  /** Видимая отметка на странице */
  visible: 'none' | 'stamp' | 'image';
  image?: Uint8Array;
  /** Номер страницы с единицы, 0 — последняя */
  page: number;
  corner: 'tl' | 'tr' | 'bl' | 'br';
  /** Миллиметры */
  width: number;
  margin: number;
}

/** Место под подпись: хватает на длинную цепочку сертификатов */
const ROOM = 24_000;

export async function sign(file: PdfFile, o: SignOptions): Promise<OutFile[]> {
  if (!o.pfx?.length) throw new UserError(t('Выберите файл сертификата PFX или P12'));
  const forge = await loadForge();
  const pfx = await openPfx(forge, o.pfx, o.password);
  const now = new Date();
  if (pfx.info.to < now) throw new UserError(t`Срок сертификата истёк ${pfx.info.to.toLocaleDateString(locale())}`);
  let bytes = await plain(file);
  // Дописываем в конец, а не пересохраняем: иначе сломались бы подписи, которые уже стоят
  let doc = await PDFDocument.load(bytes, { updateMetadata: false, forIncrementalUpdate: true }).catch(() => null);
  if (!doc?.getPageCount()) {
    bytes = await savePdf(await loadPdf({ name: file.name, bytes }));
    doc = await PDFDocument.load(bytes, { updateMetadata: false, forIncrementalUpdate: true });
  }
  const { context, catalog } = doc;
  const pageCount = doc.getPageCount();
  const page = doc.getPage(Math.min(pageCount, o.page > 0 ? o.page : pageCount) - 1);

  const hex = (s: string) => PDFHexString.fromText(s).toString();
  const pad = (n: number) => String(n).padStart(2, '0');
  const zone = -now.getTimezoneOffset();
  const stampTime = `D:${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${zone < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(zone) / 60))}'${pad(Math.abs(zone) % 60)}'`;
  const dict = `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 0000000000 0000000000 0000000000] /Contents <${'0'.repeat(ROOM * 2)}> /M (${stampTime}) /Name ${hex(pfx.info.subject)}${o.reason?.trim() ? ` /Reason ${hex(o.reason.trim())}` : ''}${o.location?.trim() ? ` /Location ${hex(o.location.trim())}` : ''} >>`;
  // «Сырой» объект: так pdf-lib не спрячет его внутрь сжатого потока
  const sigRef = context.register(PDFInvalidObject.of(new TextEncoder().encode(dict)) as unknown as PDFObject);

  let form = catalog.lookup(N('AcroForm'));
  if (!(form instanceof PDFDict)) {
    form = context.obj({ Fields: [] });
    catalog.set(N('AcroForm'), context.register(form));
  }
  const acro = form as PDFDict;
  let fields = acro.lookup(N('Fields'));
  if (!(fields instanceof PDFArray)) {
    fields = context.obj([]);
    acro.set(N('Fields'), fields);
  }
  const taken = new Set((fields as PDFArray).asArray().map((r) => context.lookup(r)).map((d) => (d instanceof PDFDict ? text(d.lookup(N('T'))) : '')));
  let title = t('Подпись 1');
  for (let i = 2; taken.has(title); i++) title = t`Подпись ${i}`;
  const widget = context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFHexString.fromText(title), V: sigRef, P: page.ref, F: 132, Rect: [0, 0, 0, 0] } as never) as unknown as PDFDict;
  if (o.visible !== 'none') await appearance(doc, page, widget, pfx.info, now, o);
  const widgetRef = context.register(widget);
  (fields as PDFArray).push(widgetRef);
  acro.set(N('SigFlags'), PDFNumber.of(3));
  const annots = page.node.Annots();
  if (annots) annots.push(widgetRef);
  else page.node.set(N('Annots'), context.obj([widgetRef]));

  // Изменённые старые объекты надо назвать явно, иначе они не попадут в дописанный хвост
  const mark = (r: unknown) => {
    if (r instanceof PDFRef) context.snapshot?.markRefForSave(r);
  };
  [page.ref, page.node.get(N('Annots')), context.trailerInfo.Root, catalog.get(N('AcroForm')), acro.get(N('Fields'))].forEach(mark);
  const out = await doc.commit();

  const marker = new TextEncoder().encode('/ByteRange [0 0000000000 0000000000 0000000000] /Contents <');
  const at = lastIndexOf(out, marker);
  if (at < 0) throw new UserError(t('Не удалось подготовить файл к подписи'), 'broken');
  const from = at + marker.length - 1; // «<»
  const to = from + ROOM * 2 + 2; // за «>»
  const n10 = (v: number) => String(v).padEnd(10, ' ');
  out.set(new TextEncoder().encode(`/ByteRange [0 ${n10(from)} ${n10(to)} ${n10(out.length - to)}]`), at);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(toBin(out.subarray(0, from)) + toBin(out.subarray(to)));
  p7.addCertificate(pfx.cert);
  for (const c of pfx.chain) if (c !== pfx.cert) p7.addCertificate(c);
  p7.addSigner({
    key: pfx.key, certificate: pfx.cert, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [{ type: forge.pki.oids.contentType, value: forge.pki.oids.data }, { type: forge.pki.oids.messageDigest }, { type: forge.pki.oids.signingTime, value: now as never }],
  });
  p7.sign({ detached: true });
  const der = forge.asn1.toDer(p7.toAsn1()).toHex();
  if (der.length > ROOM * 2) throw new UserError(t('Слишком длинная цепочка сертификатов: подпись не поместилась'));
  out.set(new TextEncoder().encode(der), from + 1);
  return [pdfOut(t`${baseName(file.name)}-подписан.pdf`, out, t`подписал(а): ${pfx.info.subject}`)];
}

function lastIndexOf(b: Uint8Array, what: Uint8Array): number {
  outer: for (let i = b.length - what.length; i >= 0; i--) {
    for (let k = 0; k < what.length; k++) if (b[i + k] !== what[k]) continue outer;
    return i;
  }
  return -1;
}

async function appearance(doc: PDFDocument, page: ReturnType<PDFDocument['getPage']>, widget: PDFDict, info: CertInfo, now: Date, o: SignOptions): Promise<void> {
  const w = mm(o.width);
  const g = geometry(page);
  let h: number;
  let p: Painter;
  if (o.visible === 'image') {
    if (!o.image?.length) throw new UserError(t('Выберите картинку подписи'));
    const pic = await pictureForm(doc, o.image);
    h = (w * pic.height) / pic.width;
    p = new Painter(doc, w, h).form(pic, 0, 0, w, h);
  } else {
    const book = new FontBook(doc);
    const face = await book.cover(await book.face('arial'), info.subject + (info.organization ?? ''));
    const bold = await book.cover(await book.face('arial', { bold: true }), info.subject);
    const s = w / 210;
    const rows: [string, string][] = [
      [t('Владелец'), info.subject],
      ...(info.organization && info.organization !== info.subject ? [[t('Организация'), info.organization] as [string, string]] : []),
      [t('Сертификат'), info.serial.replace(/^0+/, '').toUpperCase().slice(0, 32)],
      [t('Действует'), t`с ${info.from.toLocaleDateString(locale())} по ${info.to.toLocaleDateString(locale())}`],
      [t('Подписано'), now.toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })],
    ];
    h = (30 + rows.length * 10) * s;
    p = new Painter(doc, w, h);
    const ink = '#2b3fa8';
    p.rect(1 * s, 1 * s, w - 2 * s, h - 2 * s, { stroke: ink, lineWidth: 1.4 * s, radius: 7 * s });
    const head = t('Документ подписан электронной подписью');
    p.text(bold, head, (w - textWidth(bold, head, 8.6 * s)) / 2, 15 * s, 8.6 * s, { color: ink });
    p.line(10 * s, 20 * s, w - 10 * s, 20 * s, { stroke: ink, lineWidth: 0.6 * s });
    rows.forEach(([k, v], i) => {
      const y = (30 + i * 10) * s;
      p.text(face, k, 10 * s, y, 6.6 * s, { color: ink });
      const size = 6.8 * s;
      const room = w - 70 * s;
      const real = textWidth(face, v, size);
      p.text(face, v, 60 * s, y, size, { color: ink, hscale: real > room ? Math.max(0.55, room / real) : 1 });
    });
  }
  const m = mm(o.margin);
  const x = o.corner[1] === 'l' ? m : g.vw - w - m;
  const y = o.corner[0] === 't' ? m : g.vh - h - m;
  const rect = visualRect(g, x, y, w, h);
  widget.set(N('Rect'), doc.context.obj(rect));
  widget.set(N('AP'), widgetLook(page, p.toForm()));
}

const text = (v: unknown): string => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : '');

/* ------------------------------ Проверка подписи ------------------------------ */

export interface SignatureInfo {
  field: string;
  signer: CertInfo | null;
  date?: string;
  reason?: string;
  location?: string;
  algorithm: string;
  /** ok — подписанная часть не менялась; broken — менялась; unknown — алгоритм нам не по силам */
  integrity: 'ok' | 'broken' | 'unknown';
  /** Подпись покрывает файл до самого конца */
  whole: boolean;
  /** Сертификат действовал в момент подписи */
  inTime: boolean | null;
  /** Почему проверить не получилось. Если получилось, пусто */
  note: string;
  /** Метка времени: когда подпись уже точно стояла */
  time?: TimeInfo;
  /** Это метка времени на весь документ, а не чья-то подпись */
  clock?: boolean;
}

const HASHES: Record<string, string> = { '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512' };

export async function verifySignatures(file: PdfFile): Promise<SignatureInfo[]> {
  const raw = toBin(file.bytes);
  const ranges = [...raw.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)].map((m) => m.slice(1, 5).map(Number));
  if (!ranges.length) return [];
  // Имя, причину и дату берём из словаря подписи
  const meta = new Map<string, { field: string; dict: PDFDict }>();
  try {
    const doc = await loadPdf(file);
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      const v = obj.lookup(N('V'));
      const own = v instanceof PDFDict && v.has(N('ByteRange')) ? v : null;
      if (own) meta.set(key(own), { field: text(obj.lookup(N('T'))), dict: own });
      else if (obj.has(N('ByteRange')) && !meta.has(key(obj))) meta.set(key(obj), { field: '', dict: obj });
    }
  } catch {
    /* проверим и без описания */
  }
  const out: SignatureInfo[] = [];
  const seen = new Set<string>();
  for (const [i, r] of ranges.entries()) {
    const [a, b, c, d] = r;
    const id = r.join(',');
    if (seen.has(id) || a !== 0 || b <= 0 || c <= b || c + d > file.bytes.length) continue;
    seen.add(id);
    const m = meta.get(id);
    const hex = raw.slice(b, c).replace(/[^0-9a-f]/gi, '');
    const der = new Uint8Array(hex.length >> 1);
    for (let k = 0; k < der.length; k++) der[k] = parseInt(hex.substr(k * 2, 2), 16);
    const signed = new Uint8Array(b + d);
    signed.set(file.bytes.subarray(0, b));
    signed.set(file.bytes.subarray(c, c + d), b);
    const rest = raw.slice(c + d).trim();
    const base = {
      field: m?.field || t`Подпись ${i + 1}`,
      reason: text(m?.dict.lookup(N('Reason'))) || undefined,
      location: text(m?.dict.lookup(N('Location'))) || undefined,
      date: pdfDate(text(m?.dict.lookup(N('M')))),
      whole: rest === '',
    };
    try {
      out.push({ ...base, ...(await checkCms(der, signed, base.date)) });
    } catch (e) {
      out.push({ ...base, signer: null, algorithm: '—', integrity: 'unknown', inTime: null, note: t`Подпись не удалось разобрать: ${(e as Error).message}` });
    }
  }
  return out;

  function key(d: PDFDict): string {
    const r = d.lookup(N('ByteRange'));
    return r instanceof PDFArray ? r.asArray().map((v) => String(d.context.lookup(v))).join(',') : '';
  }
}

async function checkCms(der: Uint8Array, signed: Uint8Array, date?: string): Promise<Pick<SignatureInfo, 'signer' | 'algorithm' | 'integrity' | 'inTime' | 'note' | 'date' | 'time' | 'clock'>> {
  const pk = await import('pkijs');
  const asn = await import('asn1js');
  const parsed = asn.fromBER(der.slice().buffer);
  if (parsed.offset === -1) throw new Error(t('внутри не CMS'));
  const info = new pk.ContentInfo({ schema: parsed.result });
  const sd = new pk.SignedData({ schema: info.content });
  const who = sd.signerInfos[0];
  const certs = (sd.certificates ?? []).filter((c): c is InstanceType<typeof pk.Certificate> => c instanceof pk.Certificate);
  const sid = who.sid as { serialNumber?: { valueBlock: { valueHexView: Uint8Array } } };
  const same = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((v, i) => v === y[i]);
  const cert = certs.find((c) => sid.serialNumber && same(c.serialNumber.valueBlock.valueHexView, sid.serialNumber.valueBlock.valueHexView)) ?? certs[0];
  const name = (rdn: InstanceType<typeof pk.Certificate>['subject'], oid: string) => rdn.typesAndValues.find((t) => String(t.type) === oid)?.value.valueBlock.value as string | undefined;
  const signer: CertInfo | null = cert ? {
    subject: name(cert.subject, '2.5.4.3') ?? name(cert.subject, '2.5.4.10') ?? t('без имени'),
    organization: name(cert.subject, '2.5.4.10'),
    issuer: name(cert.issuer, '2.5.4.3') ?? name(cert.issuer, '2.5.4.10') ?? '—',
    serial: [...cert.serialNumber.valueBlock.valueHexView].map((v) => v.toString(16).padStart(2, '0')).join(''),
    from: cert.notBefore.value, to: cert.notAfter.value,
    selfSigned: cert.issuer.isEqual(cert.subject),
  } : null;
  const clock = sd.encapContentInfo.eContentType === TST;
  const attr = who.signedAttrs?.attributes.find((a) => a.type === '1.2.840.113549.1.9.5');
  const said = (attr?.values[0] as { toDate?: () => Date } | undefined)?.toDate?.() ?? (date ? new Date(date) : null);
  const when = clock ? pk.TSTInfo.fromBER(sd.encapContentInfo.eContent!.getValue()).genTime : said;
  const token = (who.unsignedAttrs?.attributes.find((a) => a.type === TIME_TOKEN)?.values[0] as { valueBeforeDecodeView?: Uint8Array } | undefined)?.valueBeforeDecodeView;
  const time = token && (await readToken(token, who.signature.valueBlock.valueHexView).catch((): TimeInfo => ({ at: '', by: '—', ok: false })));
  // Часы подписавшего могли врать, часам сервера верим больше
  const sure = time?.ok ? new Date(time.at) : when;
  const inTime = signer && sure ? sure >= signer.from && sure <= signer.to : null;
  const more = { ...(time && { time }), ...(clock && { clock }) };
  const digest = who.digestAlgorithm.algorithmId;
  if (digest.startsWith('1.2.643')) {
    return { signer, algorithm: t('ГОСТ Р 34.10-2012'), integrity: 'unknown', inTime, ...more, date: when?.toISOString() ?? date, note: t('Подпись по ГОСТ. Владельца и срок показываем, а целостность проверяйте в КриптоАРМ или на Госуслугах.') };
  }
  const alg = `${HASHES[digest] ?? digest}`;
  let ok = false;
  let why = '';
  try {
    const r = await sd.verify({ signer: 0, data: signed.slice().buffer, checkChain: false, extendedMode: true });
    ok = !!r.signatureVerified;
    // Подпись может нести свой текст внутри себя: тогда она верна для него, и его ещё надо сверить с документом.
    // У метки времени внутри лежит время, а с документом её уже сверила библиотека
    const inside = clock ? undefined : sd.encapContentInfo.eContent?.getValue();
    if (ok && inside) ok = [signed, new Uint8Array(await crypto.subtle.digest('SHA-1', signed as BufferSource))].some((x) => same(x, new Uint8Array(inside)));
  } catch (e) {
    why = (e as { message?: string }).message ?? '';
    ok = false;
    if (/unsupported|not support|unknown/i.test(why)) return { signer, algorithm: alg, integrity: 'unknown', inTime, ...more, date: when?.toISOString() ?? date, note: t('Этот алгоритм подписи браузер не поддерживает') };
  }
  return { signer, algorithm: alg, integrity: ok ? 'ok' : 'broken', inTime, date: when?.toISOString() ?? date, note: '', ...more };
}

function pdfDate(s: string): string | undefined {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([+-Z])(\d{2})?'?(\d{2})?)?/.exec(s);
  if (!m) return undefined;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00', sign, zh = '00', zm = '00'] = m;
  const t = new Date(`${y}-${mo}-${d}T${h}:${mi}:${se}${!sign || sign === 'Z' ? 'Z' : `${sign}${zh}:${zm}`}`);
  return Number.isNaN(+t) ? undefined : t.toISOString();
}

export const signaturesWord = (n: number) => `${n} ${plural(n, 'подпись', 'подписи', 'подписей')}`;
