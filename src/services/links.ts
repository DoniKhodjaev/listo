import { desktop } from '@/app/desktop';
import { UserError } from '@/core/env';
import { extOf } from '@/core/kinds';
import { sniffImage } from '@/core/light';
import { t } from '@/i18n';

/** Файл по ссылке из интернета. Ссылки «поделиться» ведут на страницу просмотра: здесь они превращаются в ссылки на сам файл. */

const LIMIT = 1024 * 2 ** 20;

/** Адрес самого файла. own: программа для компьютера, ей ответит и сервис, который не пускает к себе чужие страницы. */
export function direct(raw: string, own = !!desktop): URL {
  const text = raw.trim();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    throw new UserError(t('Это не похоже на адрес. Скопируйте ссылку целиком: она начинается с https://'));
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new UserError(t('Это не похоже на адрес. Скопируйте ссылку целиком: она начинается с https://'));
  const host = u.hostname.replace(/^www\./, '');
  const path = u.pathname;
  if (host === 'docs.google.com') {
    const [, kind, id] = /^\/(document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(path) ?? [];
    // Опубликованная страница (/d/e/…) отдаёт только саму себя
    if (id && id !== 'e' && !/\/(export|pub)/.test(path)) return new URL(kind === 'presentation' ? `https://docs.google.com/presentation/d/${id}/export/pdf` : `https://docs.google.com/${kind}/d/${id}/export?format=pdf`);
  }
  if (host === 'drive.google.com') {
    const id = /^\/file\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(path)?.[1] ?? (/^\/(open|uc)$/.test(path) ? u.searchParams.get('id') : null);
    if (/^\/drive\/(u\/\d+\/)?folders\//.test(path)) throw new UserError(t('Это ссылка на папку. Откройте её и скопируйте ссылку на сам файл.'));
    if (id) {
      const to = new URL('https://drive.usercontent.google.com/download?export=download&confirm=t');
      to.searchParams.set('id', id);
      const lock = u.searchParams.get('resourcekey');
      if (lock) to.searchParams.set('resourcekey', lock);
      return to;
    }
  }
  if (host === 'dropbox.com') {
    u.searchParams.delete('dl');
    u.searchParams.delete('raw');
    if (own) u.searchParams.set('dl', '1');
    else u.hostname = 'dl.dropboxusercontent.com';
  }
  if (host.endsWith('.sharepoint.com') && /^\/:[a-z]:\//.test(path)) u.searchParams.set('download', '1');
  if (host === 'github.com') {
    const [, repo, file] = /^\/([^/]+\/[^/]+)\/(?:blob|raw)\/(.+)$/.exec(path) ?? [];
    if (file) return new URL(`https://raw.githubusercontent.com/${repo}/${file}`);
  }
  return u;
}

/** Яндекс Диск выдаёт ссылку на файл только через свой открытый справочник */
const yandex = (u: URL) => /^(disk\.yandex\.\w+|yadi\.sk)$/.test(u.hostname.replace(/^www\./, '')) && /^\/[di]\//.test(u.pathname);

const TYPES: Record<string, string> = {
  'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt', 'application/rtf': 'rtf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx', 'application/epub+zip': 'epub', 'application/zip': 'zip', 'text/plain': 'txt', 'text/markdown': 'md', 'text/csv': 'csv',
};

/** Имя из заголовка ответа или из адреса, с расширением по содержимому */
export function nameOf(url: string, disposition: string | null, type: string, bytes: Uint8Array): string {
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition ?? '')?.[1];
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/.exec(disposition ?? '');
  const last = new URL(url).pathname.split('/').findLast(Boolean) ?? '';
  const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const name = ((star && decode(star)) || (plain && (plain[1]?.replace(/\\(.)/g, '$1') ?? plain[2].trim())) || decode(last)).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || t('Файл');
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  const ext = head.includes('%PDF-') ? 'pdf' : (sniffImage(bytes) ?? TYPES[type]);
  const now = extOf(name);
  return !ext || now === ext || (now && ext !== 'pdf') ? name : `${name}.${ext}`;
}

const page = (type: string, bytes: Uint8Array) => type === 'text/html' || /^\s*(<!doctype html|<html)/i.test(new TextDecoder().decode(bytes.subarray(0, 300)));

async function load(url: string, on: (share: number) => void, signal: AbortSignal): Promise<{ url: string; disposition: string | null; type: string; bytes: Uint8Array }> {
  if (desktop) {
    const stop = () => void desktop!.stopFetch();
    signal.addEventListener('abort', stop);
    try {
      return await desktop.fetchFile(url, on);
    } catch (e) {
      signal.throwIfAborted();
      throw new UserError((e as Error).message);
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }
  let r: Response;
  try {
    r = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch (e) {
    signal.throwIfAborted();
    // Браузер не говорит, пропал интернет или сайт не пускает к себе чужие страницы
    throw new UserError(navigator.onLine ? t('Этот сайт не отдаёт файлы другим страницам. Скачайте файл по ссылке и перетащите его сюда.') : t('Нет интернета. Проверьте подключение и попробуйте ещё раз.'), 'closed');
  }
  if (!r.ok) throw new UserError(status(r.status));
  const total = +(r.headers.get('Content-Length') ?? 0);
  if (total > LIMIT) throw new UserError(t('Файл больше 1 ГБ. Скачайте его браузером и положите на стол.'));
  const parts: Uint8Array[] = [];
  let n = 0;
  const from = r.body!.getReader();
  for (;;) {
    const { done, value } = await from.read();
    if (done) break;
    parts.push(value);
    n += value.length;
    if (n > LIMIT) throw new UserError(t('Файл больше 1 ГБ. Скачайте его браузером и положите на стол.'));
    if (total) on(Math.min(1, n / total));
  }
  return { url: r.url || url, disposition: r.headers.get('Content-Disposition'), type: r.headers.get('Content-Type') ?? '', bytes: new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer()) };
}

function status(code: number): string {
  if (code === 401 || code === 403) return t('Доступ к файлу закрыт. Откройте его для всех, у кого есть ссылка, и попробуйте снова.');
  if (code === 404 || code === 410) return t('По этой ссылке файла нет. Проверьте, не удалили ли его и целиком ли скопирован адрес.');
  if (code === 429) return t('Сервис просит подождать: слишком много скачиваний. Попробуйте позже.');
  return t`Сайт ответил ошибкой ${code}. Попробуйте позже.`;
}

export async function fromLink(raw: string, on: (share: number) => void, signal: AbortSignal): Promise<{ name: string; bytes: Uint8Array }> {
  let url = direct(raw).href;
  if (yandex(new URL(url))) {
    const r = await load(`https://cloud-api.yandex.net/v1/disk/public/resources/download?public_key=${encodeURIComponent(url)}`, () => {}, signal);
    url = (JSON.parse(new TextDecoder().decode(r.bytes)) as { href?: string }).href ?? url;
  }
  const r = await load(url, on, signal);
  const type = r.type.split(';')[0].trim().toLowerCase();
  if (!r.bytes.length) throw new UserError(t('По этой ссылке пришёл пустой файл.'));
  if (page(type, r.bytes) && !/\.html?$/i.test(new URL(r.url).pathname)) throw new UserError(t('По этой ссылке открывается страница, а не файл. Если это файл в облаке, откройте к нему доступ по ссылке.'), 'page');
  return { name: nameOf(r.url, r.disposition, type, r.bytes), bytes: r.bytes };
}
