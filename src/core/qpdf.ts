import createQpdf from '@neslinesli93/qpdf-wasm';
import { t } from '@/i18n';
import { env, notLoaded, PasswordError, UserError, type PdfFile } from './env';

/** qpdf: пароли, шифрование, восстановление, сборка страниц из нескольких файлов */

interface Qpdf {
  callMain(args: string[]): number;
  FS: {
    writeFile(path: string, data: Uint8Array, o?: { canOwn: boolean }): void;
    readFile(path: string): Uint8Array;
    unlink(path: string): void;
    readdir(path: string): string[];
  };
}

/** Каждый запуск навсегда занимает немного стека, и на шестой сотне qpdf падает. Берём новый заранее. */
const RUNS = 200;
/** После больших файлов память движка не сжимается сама */
const HEAVY = 96 * 1024 * 1024;
let runs = 0;
let instance: Promise<Qpdf> | null = null;
let log: string[] = [];

/**
 * Эта сборка qpdf берёт вывод прямо из console в момент запуска и не даёт передать свой.
 * Подменяем console на одно мгновение, пока она себя собирает: дальше сообщения идут к нам.
 */
function start(): Promise<Qpdf> {
  const { log: out, error: err } = console;
  console.log = console.error = (...a: unknown[]) => void log.push(a.join(' '));
  try {
    return (createQpdf as unknown as (o: object) => Promise<Qpdf>)({ locateFile: () => env().qpdfWasm(), noInitialRun: true });
  } finally {
    console.log = out;
    console.error = err;
  }
}

function qpdf(): Promise<Qpdf> {
  instance ??= start().catch((e: unknown) => {
    instance = null;
    // Файла движок ещё не видел. Если дело не в памяти, значит, не загрузился он сам
    throw /memory|allocation/i.test(String(e)) ? e : notLoaded();
  });
  return instance;
}

let seq = 0;

/** Больше объектов в PDF не бывает */
const MOST = 8_388_607;
/**
 * Номерам объектов больше трети размера файла qpdf не верит и молча теряет такие объекты: шрифты, страницы.
 * А у выписки из большого документа номера часто остаются прежними. Такому файлу дописываем в конец пустые строки.
 */
export function roomy(b: Uint8Array): Uint8Array {
  if (b.length > MOST * 4) return b;
  const text = new TextDecoder('latin1').decode(b);
  const end = text.lastIndexOf('startxref');
  const start = /^startxref\s+(\d+)/.exec(text.slice(end, end + 40))?.[1];
  if (end < 0 || !start) return b;
  const table = text.slice(+start, end);
  const count = +(/\/Size\s+(\d+)/.exec(table)?.[1] ?? 0);
  if (count > MOST || count * 3 < b.length) return b;
  const tail = new TextEncoder().encode(`startxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(count * 4 + 1000 + tail.length).fill(10);
  out.set(b);
  out.set(tail, out.length - tail.length);
  return out;
}

export interface QpdfResult {
  /** 0 — чисто, 3 — готово, но были предупреждения */
  code: number;
  out: Uint8Array | null;
  /** Все результаты по порядку: при разрезании их много */
  outs: Uint8Array[];
  log: string;
}

/**
 * Запустить qpdf. Аргументы {0}, {1}… заменяются входными файлами, {out} — результатом.
 */
export async function runQpdf(inputs: Uint8Array[], args: string[], again = true): Promise<QpdfResult> {
  if (++runs > RUNS) {
    runs = 0;
    instance = null;
  }
  const q = await qpdf();
  const id = ++seq;
  const names = inputs.map((_, i) => `/in${id}_${i}.pdf`);
  const outName = `/out${id}.pdf`;
  const argsName = `/args${id}.txt`;
  inputs.forEach((b, i) => q.FS.writeFile(names[i], roomy(b), { canOwn: true }));
  // Аргументы qpdf читает из файла, по одному в строке: на стеке длинный список не поместится
  const line = (a: string) => (a === '{out}' ? outName : /^\{\d+\}$/.test(a) ? names[+a.slice(1, -1)] : a);
  q.FS.writeFile(argsName, new TextEncoder().encode(args.map(line).join('\n')));
  log = [];
  let code: number;
  try {
    code = q.callMain([`@${argsName}`]);
  } catch (e) {
    // После аварии экземпляр ненадёжен. Пробуем ещё раз на новом, и только потом виним файл
    instance = null;
    if (again) return runQpdf(inputs, args, false);
    throw new UserError(t('qpdf не справился с файлом: ') + (log.at(-1) ?? String(e)), 'broken');
  }
  const outs = q.FS.readdir('/').filter((n) => n.startsWith(`out${id}.`) || n.startsWith(`out${id}-`)).sort().map((n) => {
    const b = q.FS.readFile(`/${n}`);
    q.FS.unlink(`/${n}`);
    return b;
  });
  for (const n of [...names, argsName]) q.FS.unlink(n);
  if ([...inputs, ...outs].reduce((s, b) => s + b.length, 0) > HEAVY) instance = null;
  return { code, out: outs[0] ?? null, outs, log: log.join('\n') };
}

/** Документ помечен как PDF/A-1. Его описание по стандарту лежит в файле открытым текстом. */
export function isArchive1(bytes: Uint8Array): boolean {
  const mark = [...'pdfaid:part'].map((c) => c.charCodeAt(0));
  outer: for (let i = bytes.indexOf(mark[0]); i !== -1; i = bytes.indexOf(mark[0], i + 1)) {
    for (let k = 1; k < mark.length; k++) if (bytes[i + k] !== mark[k]) continue outer;
    return /^\s*(>|=\s*["'])\s*1\b/.test(String.fromCharCode(...bytes.subarray(i + mark.length, i + mark.length + 12)));
  }
  return false;
}

/** Мелкие объекты собираем в сжатые потоки, так файл легче. PDF/A-1 этого не разрешает, такой документ пишем по-старому. */
export const packing = (bytes: Uint8Array): string => `--object-streams=${isArchive1(bytes) ? 'disable' : 'generate'}`;

const ENCRYPT = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74]; // "/Encrypt"

export function looksEncrypted(bytes: Uint8Array): boolean {
  outer: for (let i = bytes.indexOf(0x2f); i !== -1; i = bytes.indexOf(0x2f, i + 1)) {
    for (let k = 1; k < ENCRYPT.length; k++) if (bytes[i + k] !== ENCRYPT[k]) continue outer;
    const next = bytes[i + ENCRYPT.length];
    // /EncryptMetadata — это не признак шифрования
    if (next !== 0x4d) return true;
  }
  return false;
}

/** Снять шифрование. Пустой пароль подходит для файлов, где запрещены только печать или правка. */
export async function decrypt(file: PdfFile): Promise<Uint8Array> {
  const r = await runQpdf([file.bytes], [`--password=${file.password ?? ''}`, '--decrypt', '{0}', '{out}']);
  if (/invalid password/i.test(r.log)) throw new PasswordError(file.name, !!file.password);
  if (!r.out) throw new UserError(t`Не удалось расшифровать «${file.name}»`, 'broken');
  return r.out;
}

export async function repairBytes(bytes: Uint8Array): Promise<QpdfResult> {
  return runQpdf([bytes], [packing(bytes), '{0}', '{out}']);
}

/** Переписать файл начисто: всё, на что никто не ссылается (старые версии, удалённые объекты), исчезает */
export async function compact(bytes: Uint8Array): Promise<Uint8Array> {
  const r = await runQpdf([bytes], [packing(bytes), '--remove-unreferenced-resources=yes', '--compress-streams=y', '{0}', '{out}']);
  return r.out ?? bytes;
}

export async function checkPdf(bytes: Uint8Array): Promise<{ ok: boolean; log: string }> {
  const r = await runQpdf([bytes], ['--check', '{0}']);
  return { ok: r.code === 0, log: r.log.replace(/\/in\d+_\d+\.pdf/g, t('файл')) };
}

/** Причина отказа без предупреждений, которые qpdf пишет перед ней, и без имён его временных файлов */
export const reason = (log: string): string => (log.split('\n').find((l) => l && !l.startsWith('WARNING')) ?? t('неизвестная ошибка')).replace(/^qpdf: /, '').replace(/\/in\d+_\d+\.pdf/g, t('файл'));

/** Собрать документ из страниц разных файлов. Поля форм и ссылки сохраняются. */
export async function assemble(parts: { bytes: Uint8Array; pages: number[] }[]): Promise<Uint8Array> {
  if (!parts.some((p) => p.pages.length)) throw new UserError(t('В документе не осталось ни одной страницы'));
  const unique = [...new Set(parts.map((p) => p.bytes))];
  // Первый файл — основа: от него остаются свойства и структура документа
  const args = ['{0}', packing(unique[0]), '--remove-unreferenced-resources=yes', '--pages'];
  for (const p of parts) if (p.pages.length) args.push(`{${unique.indexOf(p.bytes)}}`, compactRange(p.pages));
  args.push('--', '{out}');
  const r = await runQpdf(unique, args);
  if (!r.out) throw new UserError(t('Не удалось собрать документ: ') + reason(r.log), 'broken');
  return r.out;
}

/** Разрезать на куски по step страниц. Сколько бы их ни вышло, файл читается один раз. only — номера страниц, если нужны не все. */
export async function splitEvery(bytes: Uint8Array, step: number, only?: number[]): Promise<Uint8Array[]> {
  const pages = only ? ['--pages', '{0}', compactRange(only), '--'] : [];
  const r = await runQpdf([bytes], ['{0}', packing(bytes), '--remove-unreferenced-resources=yes', ...pages, `--split-pages=${step}`, '{out}']);
  if (!r.outs.length) throw new UserError(t('Не удалось разрезать документ: ') + reason(r.log), 'broken');
  return r.outs;
}

/** [0,1,2,5] → "1-3,6" */
export function compactRange(pages: number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < pages.length) {
    const start = pages[i];
    let step = 0;
    let j = i;
    while (j + 1 < pages.length) {
      const d = pages[j + 1] - pages[j];
      if ((d !== 1 && d !== -1) || (step && d !== step)) break;
      step = d;
      j++;
    }
    out.push(j > i ? `${start + 1}-${pages[j] + 1}` : `${start + 1}`);
    i = j + 1;
  }
  return out.join(',');
}
