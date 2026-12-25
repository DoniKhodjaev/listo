import type { OutFile } from '@/core/env';
import { waiting, type Party, type SignRequest } from '@/core/signing';
import { locale, t } from '@/i18n';
import { desktop } from './desktop';

export interface Letter {
  to?: { name: string; email?: string };
  subject: string;
  text: string;
  file: OutFile;
}

const utf8 = new TextEncoder();
const base64 = (b: Uint8Array): string => {
  let out = '';
  // Кусок кратен трём байтам, поэтому половинки стыкуются без хвостов
  for (let i = 0; i < b.length; i += 28_500) out += btoa(String.fromCharCode(...b.subarray(i, i + 28_500)));
  return out.replace(/.{76}(?=.)/g, '$&\r\n');
};

/** Заголовок письма пропускает только латиницу: остальное по стандарту кодируют кусочками до 75 знаков */
export function header(s: string): string {
  const flat = s.replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(flat)) return flat;
  const parts: string[] = [];
  let part = '';
  for (const ch of flat) {
    if (utf8.encode(part + ch).length > 42) {
      parts.push(part);
      part = '';
    }
    part += ch;
  }
  return [...parts, part].map((p) => `=?UTF-8?B?${base64(utf8.encode(p))}?=`).join('\r\n ');
}

/** Письмо файлом .eml: почтовая программа откроет его черновиком, где документ уже приложен */
export function eml({ to, subject, text, file }: Letter): Uint8Array {
  const edge = `ottisk-${crypto.randomUUID()}`;
  const mail = to?.email?.replace(/[\s<>,;"]/g, '');
  const name = to?.name && (/^[\x20-\x7e]*$/.test(to.name) ? `"${to.name.replace(/["\\]/g, '')}"` : header(to.name));
  const head = [
    ...(mail ? [`To: ${name ? `${name} ` : ''}<${mail}>`] : []),
    `Subject: ${header(subject)}`, 'X-Unsent: 1', 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${edge}"`, '',
    `--${edge}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', base64(utf8.encode(text.replace(/\r?\n/g, '\r\n'))), '',
    `--${edge}`, `Content-Type: ${file.mime};\r\n name="${header(file.name)}"`, 'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment;\r\n filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`, '', '',
  ].join('\r\n');
  return utf8.encode(`${head}${base64(file.bytes)}\r\n--${edge}--\r\n`);
}

/** Адрес, по которому получатель откроет программу. У программы для Windows и у копии на своём компьютере он есть, только если сайт назвали при сборке. */
export function appLink(route = 't/sign-request'): string {
  const { protocol, hostname, origin, pathname } = location;
  const own = !desktop && /^https?:$/.test(protocol) && !/^(localhost|127\.|\[::1\])/.test(hostname);
  const app = own ? `${origin}${pathname}` : __SITE_URL__ && `${__SITE_URL__.replace(/\/$/, '')}/app.html`;
  return app && `${app}#/${route}`;
}

/** «15 января 2027» без «г.»: после него в предложении стоит точка */
export const dayOf = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '');
const person = (p: { name: string; email?: string }) => [p.name, p.email].filter(Boolean).join(', ');

/** Просьба подписать */
export function askLetter(req: SignRequest, to: Party, file: OutFile, link = appLink()): Letter {
  const next = req.queue ? waiting(req).filter((p) => p.id !== to.id)[0] : undefined;
  return {
    to, file, subject: t`Подпишите, пожалуйста: ${req.title}`,
    text: [
      t`Здравствуйте, ${to.name}!`,
      [t`Прошу подписать документ «${req.title}», он приложен к письму.`, req.due && t`Подписать нужно до ${dayOf(req.due)}.`].filter(Boolean).join(' '),
      req.note,
      [
        t('Как подписать:'),
        t('1. Сохраните файл из письма.'),
        link ? t`2. Откройте страницу ${link} и положите на неё файл. Регистрация не нужна, документ останется на вашем устройстве.` : t('2. Откройте файл в программе «Оттиск». Она бесплатная, регистрация не нужна.'),
        t('3. Заполните отмеченные места и нажмите «Подписать».'),
        next ? t`4. Готовый файл перешлите следующему подписанту: ${person(next)}.` : t('4. Готовый файл пришлите в ответ на это письмо.'),
      ].join('\n'),
      req.from.name,
    ].filter(Boolean).join('\n\n') + '\n',
  };
}

/** Подписанный файл возвращают отправителю */
export function backLetter(req: SignRequest, file: OutFile): Letter {
  const left = waiting(req);
  const last = req.people.find((p) => p.id === req.answers.at(-1)?.who);
  return {
    to: req.from, file, subject: t`Подписано: ${req.title}`,
    text: [
      req.from.name ? t`Здравствуйте, ${req.from.name}!` : t('Здравствуйте!'),
      left.length ? t`Документ «${req.title}» с моей подписью приложен к письму.` : t`Документ «${req.title}» подписан, готовый файл приложен. На последнем листе записано, кто и когда подписал.`,
      last?.name,
    ].filter(Boolean).join('\n\n') + '\n',
  };
}
