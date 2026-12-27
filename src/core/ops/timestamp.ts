import { UserError } from '../env';
import { t } from '@/i18n';

/* Метка времени по RFC 3161. Сервер времени получает отпечаток подписи и возвращает его со своей подписью и точным временем.
   Ответ ложится в место, отведённое под подпись: подписанных кусков файла он не касается, поэтому подпись остаётся целой. */

/** Вид содержимого «сведения о метке времени» и свойство подписи, в котором лежит метка */
export const TST = '1.2.840.113549.1.9.16.1.4';
export const TIME_TOKEN = '1.2.840.113549.1.9.16.2.14';

/* ---------- DER ---------- */

interface Node {
  tag: number;
  /** Начало узла, начало содержимого и конец */
  at: number;
  from: number;
  to: number;
}

function node(b: Uint8Array, at: number): Node {
  let from = at + 2;
  let size = b[at + 1];
  if (size > 0x7f) {
    const n = size & 0x7f;
    // Длина «потом скажу» в DER запрещена
    if (!n || n > 4) throw new Error('length');
    size = 0;
    for (let i = 0; i < n; i++) size = size * 256 + b[from++];
  }
  if (!(from + size <= b.length)) throw new Error('length');
  return { tag: b[at], at, from, to: from + size };
}

const kids = (b: Uint8Array, n: Node): Node[] => {
  const out: Node[] = [];
  for (let at = n.from; at < n.to; at = out[out.length - 1].to) out.push(node(b, at));
  return out;
};

function der(tag: number, ...parts: (Uint8Array | number[])[]): Uint8Array {
  const size = parts.reduce((s, p) => s + p.length, 0);
  const head = [tag];
  if (size < 0x80) head.push(size);
  else {
    const n = size < 0x100 ? 1 : size < 0x10000 ? 2 : 3;
    head.push(0x80 | n);
    for (let i = n - 1; i >= 0; i--) head.push((size >> (i * 8)) & 0xff);
  }
  const out = new Uint8Array(head.length + size);
  out.set(head);
  let at = head.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const SHA256 = der(0x30, [0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01], [0x05, 0x00]);
const TOKEN_ID = [0x06, 0x0b, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x09, 0x10, 0x02, 0x0e];

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource));

/* ---------- Подпись внутри файла ---------- */

/** Последняя подпись файла: где под неё место и она сама */
function lastSignature(file: Uint8Array): { from: number; to: number; cms: Uint8Array } {
  let raw = '';
  for (let i = 0; i < file.length; i += 0x8000) raw += String.fromCharCode(...file.subarray(i, i + 0x8000));
  const range = [...raw.matchAll(/\/ByteRange\s*\[\s*0\s+(\d+)\s+(\d+)\s+\d+\s*\]/g)].at(-1);
  if (!range) throw new UserError(t('Электронной подписи в файле нет'));
  const [from, to] = [Number(range[1]) + 1, Number(range[2]) - 1];
  const all = new Uint8Array((to - from) >> 1);
  for (let i = 0; i < all.length; i++) all[i] = parseInt(raw.slice(from + i * 2, from + i * 2 + 2), 16);
  return { from, to, cms: all.subarray(0, node(all, 0).to) };
}

/** Дорога от начала подписи до сведений о подписавшем: каждый узел лежит в предыдущем */
function signerPath(cms: Uint8Array): Node[] {
  const root = node(cms, 0);
  const wrap = kids(cms, root)[1];
  const data = kids(cms, wrap)[0];
  const signers = kids(cms, data).at(-1)!;
  return [root, wrap, data, signers, kids(cms, signers)[0]];
}

/** Само значение подписи: последняя строка байтов в сведениях о подписавшем */
const signatureOf = (cms: Uint8Array): Uint8Array => {
  const value = kids(cms, signerPath(cms).at(-1)!).filter((n) => n.tag === 0x04).at(-1)!;
  return cms.slice(value.from, value.to);
};

/** Запрос к серверу времени о последней подписи файла. В нём только отпечаток и случайное число, о документе ни слова */
export async function timeQuery(file: Uint8Array): Promise<Uint8Array> {
  const nonce = crypto.getRandomValues(new Uint8Array(8));
  // Первый байт меньше 128 и не ноль: иначе число пришлось бы дописывать
  nonce[0] = (nonce[0] & 0x7f) | 0x01;
  return der(0x30, der(0x02, [1]), der(0x30, SHA256, der(0x04, await sha256(signatureOf(lastSignature(file).cms)))), der(0x02, nonce), der(0x01, [0xff]));
}

/* ---------- Ответ сервера ---------- */

export interface TimeInfo {
  /** Что показали часы сервера */
  at: string;
  /** Имя из сертификата сервера */
  by: string;
  /** Метка сделана для этих данных, и её не меняли */
  ok: boolean;
}

/** Прочитать метку и сверить её с тем, что она заверяет */
export async function readToken(token: Uint8Array, data: Uint8Array): Promise<TimeInfo> {
  const pk = await import('pkijs');
  const sd = new pk.SignedData({ schema: pk.ContentInfo.fromBER(token.slice().buffer).content });
  if (sd.encapContentInfo.eContentType !== TST) throw new Error('TSTInfo');
  const info = pk.TSTInfo.fromBER(sd.encapContentInfo.eContent!.getValue());
  let ok = false;
  let cert = (sd.certificates ?? []).find((c) => c instanceof pk.Certificate);
  try {
    const r = await sd.verify({ signer: 0, data: data.slice().buffer, checkChain: false, extendedMode: true });
    ok = !!r.signatureVerified;
    cert = r.signerCertificate ?? cert;
  } catch (e) {
    cert = (e as { signerCertificate?: typeof cert }).signerCertificate ?? cert;
  }
  const word = (oid: string) => cert?.subject.typesAndValues.find((x) => String(x.type) === oid)?.value.valueBlock.value as string | undefined;
  return { at: info.genTime.toISOString(), by: word('2.5.4.3') ?? word('2.5.4.10') ?? '—', ok };
}

const strange = () => new UserError(t('Сервер меток времени ответил непонятно. Проверьте адрес сервера.'));

/** Разобрать ответ: согласился ли сервер, на наш ли это запрос и цела ли метка. data — то, чей отпечаток был в запросе */
export async function readAnswer(query: Uint8Array, answer: Uint8Array, data: Uint8Array): Promise<TimeInfo & { token: Uint8Array }> {
  let token: Uint8Array;
  let info: TimeInfo;
  let mine: boolean;
  try {
    const [status, body] = kids(answer, node(answer, 0));
    const [code, why] = kids(answer, status);
    // 0 — готово, 1 — готово с оговорками, дальше отказы
    if (answer[code.to - 1] > 1 || !body) {
      const said = why?.tag === 0x30 ? kids(answer, why).map((n) => new TextDecoder().decode(answer.subarray(n.from, n.to))).join(' ') : '';
      throw new UserError(said ? t`Сервер меток времени отказал: ${said}` : t('Сервер меток времени отказал. Попробуйте другой сервер.'));
    }
    token = answer.slice(body.at, body.to);
    const pk = await import('pkijs');
    const sd = new pk.SignedData({ schema: pk.ContentInfo.fromBER(token.slice().buffer).content });
    const tst = pk.TSTInfo.fromBER(sd.encapContentInfo.eContent!.getValue());
    const ask = pk.TimeStampReq.fromBER(query.slice().buffer);
    mine = same(tst.messageImprint.hashedMessage.valueBlock.valueHexView, ask.messageImprint.hashedMessage.valueBlock.valueHexView) && !!tst.nonce?.isEqual(ask.nonce!);
    info = await readToken(token, data);
  } catch (e) {
    throw e instanceof UserError ? e : strange();
  }
  if (!mine || !info.ok) throw new UserError(t('Сервер меток времени ответил не на этот запрос. Попробуйте ещё раз или выберите другой сервер.'));
  return { ...info, token };
}

/** Вложить метку в последнюю подпись файла. Длина файла и подписанные куски остаются прежними */
export async function putTime(file: Uint8Array, query: Uint8Array, answer: Uint8Array): Promise<{ bytes: Uint8Array; at: string; by: string }> {
  const { from, to, cms } = lastSignature(file);
  const { token, at, by } = await readAnswer(query, answer, signatureOf(cms));
  const path = signerPath(cms);
  const who = path.pop()!;
  let grown = der(who.tag, cms.subarray(who.from, who.to), der(0xa1, der(0x30, TOKEN_ID, der(0x31, token))));
  // Вырос вложенный узел — вырос и каждый, в котором он лежит
  for (let child = who; path.length; ) {
    const n = path.pop()!;
    grown = der(n.tag, cms.subarray(n.from, child.at), grown, cms.subarray(child.to, n.to));
    child = n;
  }
  if (grown.length * 2 > to - from) throw new UserError(t('Слишком длинная цепочка сертификатов: подпись не поместилась'));
  const bytes = file.slice();
  bytes.fill(0x30, from, to);
  bytes.set(new TextEncoder().encode([...grown].map((v) => v.toString(16).padStart(2, '0')).join('')), from);
  return { bytes, at, by };
}
