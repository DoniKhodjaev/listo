import { PasswordError, UserError, type PdfFile } from '@/core/env';
import { mendOffice, type OfficeFile } from '@/core/mend-office';
import { concat, isOle, streams, view } from '@/core/ole';
import { t } from '@/i18n';

/**
 * DOCX, XLSX и PPTX под паролем: способы Office 2007 и Office 2010 (стандарт MS-OFFCRYPTO).
 * LibreOffice в нашей сборке пароль не принимает, поэтому расшифровываем сами и отдаём ему обычный файл.
 */

const digest = async (algo: string, ...parts: Uint8Array[]) => new Uint8Array(await crypto.subtle.digest(algo, concat(parts)));
const number = (n: number) => { const b = new Uint8Array(4); view(b).setUint32(0, n, true); return b; };
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Обрезать или дополнить до нужной длины, как велит стандарт */
const fit = (b: Uint8Array, length: number) => { const out = new Uint8Array(length).fill(0x36); out.set(b.subarray(0, length)); return out; };

/** Пароль превращают в ключ десятками тысяч повторов, чтобы его было долго подбирать */
async function stretch(algo: string, salt: Uint8Array, password: string, times: number): Promise<Uint8Array> {
  const text = new Uint8Array(password.length * 2);
  for (let i = 0; i < password.length; i++) view(text).setUint16(i * 2, password.charCodeAt(i), true);
  const first = await digest(algo, salt, text);
  const box = new Uint8Array(4 + first.length);
  const count = view(box);
  box.set(first, 4);
  for (let i = 0; i < times; i++) {
    count.setUint32(0, i, true);
    box.set(new Uint8Array(await crypto.subtle.digest(algo, box)), 4);
  }
  return box.subarray(4);
}

const aes = (key: Uint8Array) => crypto.subtle.importKey('raw', new Uint8Array(key), 'AES-CBC', false, ['encrypt', 'decrypt']);

/** AES-CBC без дополнения. Браузер так не умеет, поэтому последний блок с дополнением приписываем сами. */
async function cbc(key: CryptoKey, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const whole = data.subarray(0, data.length & ~15);
  if (!whole.length) return whole;
  const tail = await crypto.subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(whole.subarray(-16)) }, key, new Uint8Array(0));
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: new Uint8Array(iv) }, key, concat([whole, new Uint8Array(tail)])));
}

/** AES-ECB: то же самое, но без сцепления блоков */
async function ecb(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  const out = await cbc(key, new Uint8Array(16), data);
  for (let i = 16; i < out.length; i++) out[i] ^= data[i - 16];
  return out;
}

/** Office 2007. null значит, что пароль не подошёл. */
async function unlock2007(info: Uint8Array, body: Uint8Array, password: string): Promise<Uint8Array | null> {
  const v = view(info);
  const check = 12 + v.getUint32(8, true);
  const salt = info.subarray(check + 4, check + 20);
  const h = await digest('SHA-1', await stretch('SHA-1', salt, password, 50_000), number(0));
  const half = (fill: number) => digest('SHA-1', new Uint8Array(64).fill(fill).map((x, i) => x ^ (h[i] ?? 0)));
  const key = await aes(concat([await half(0x36), await half(0x5c)]).subarray(0, v.getUint32(12 + 16, true) / 8));
  const probe = await digest('SHA-1', await ecb(key, info.subarray(check + 20, check + 36)));
  if (!same(probe, (await ecb(key, info.subarray(check + 40, check + 72))).subarray(0, 20))) return null;
  return ecb(key, body);
}

/** Office 2010 и новее. null значит, что пароль не подошёл. */
async function unlock2010(info: Uint8Array, body: Uint8Array, password: string): Promise<Uint8Array | null> {
  const xml = new TextDecoder().decode(info.subarray(8));
  const read = (re: RegExp) => {
    const tag = re.exec(xml)?.[0] ?? '';
    const text = (k: string) => new RegExp(`\\s${k}="([^"]*)"`).exec(tag)?.[1] ?? '';
    return { text, number: (k: string) => +text(k), bytes: (k: string) => Uint8Array.from(atob(text(k)), (c) => c.charCodeAt(0)), algo: text('hashAlgorithm').replace(/^SHA-?/, 'SHA-') };
  };
  const data = read(/<(?:\w+:)?keyData\s[^>]*>/);
  const lock = read(/<(?:\w+:)?encryptedKey\s[^>]*spinCount[^>]*>/);
  if ([data, lock].some((x) => x.text('cipherAlgorithm') !== 'AES' || x.text('cipherChaining') !== 'ChainingModeCBC')) throw unknown();
  const salt = lock.bytes('saltValue');
  const h = await stretch(lock.algo, salt, password, lock.number('spinCount'));
  const open = async (purpose: number[], what: string) => cbc(await aes(fit(await digest(lock.algo, h, Uint8Array.from(purpose)), lock.number('keyBits') / 8)), fit(salt, lock.number('blockSize')), lock.bytes(what));
  const probe = await open([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79], 'encryptedVerifierHashInput');
  const sum = await digest(lock.algo, probe.subarray(0, lock.number('saltSize')));
  if (!same(sum, (await open([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e], 'encryptedVerifierHashValue')).subarray(0, sum.length))) return null;
  const key = await aes((await open([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6], 'encryptedKeyValue')).subarray(0, data.number('keyBits') / 8));
  // Документ зашифрован кусками по 4 КБ, у каждого свой начальный блок
  const seed = data.bytes('saltValue');
  const pieces = Array.from({ length: Math.ceil(body.length / 4096) }, async (_, i) =>
    cbc(key, fit(await digest(data.algo, seed, number(i)), data.number('blockSize')), body.subarray(i * 4096, (i + 1) * 4096)));
  return concat(await Promise.all(pieces));
}

const unknown = () => new UserError(t('Этот документ зашифрован необычным способом. Откройте его в Word или Excel, сохраните без пароля и повторите.'));

/** Снять шифр с документа Office. Файл без пароля возвращается как есть. */
export async function unlockOffice(file: PdfFile): Promise<Uint8Array> {
  const { bytes } = file;
  if (!isOle(bytes)) return bytes;
  const found = streams(bytes, ['EncryptionInfo', 'EncryptedPackage']);
  const info = found.get('EncryptionInfo');
  const pack = found.get('EncryptedPackage');
  if (!info || !pack) return bytes;
  if (!file.password) throw new PasswordError(file.name, false);
  const [major, minor] = [view(info).getUint16(0, true), view(info).getUint16(2, true)];
  const open = major === 4 && minor === 4 ? unlock2010 : minor === 2 ? unlock2007 : null;
  if (!open) throw unknown();
  const out = await open(info, pack.subarray(8), file.password);
  if (!out) throw new PasswordError(file.name, true);
  return out.slice(0, view(pack).getUint32(0, true));
}

/** Файл, который LibreOffice точно откроет: пароль снят, повреждённый архив собран заново */
export const officeInput = async (file: PdfFile): Promise<OfficeFile> => mendOffice({ name: file.name, bytes: await unlockOffice(file) });
