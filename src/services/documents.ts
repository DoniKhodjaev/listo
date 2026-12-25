import DOMPurify from 'dompurify';
import { strFromU8 } from 'fflate';
import { marked } from 'marked';
import PostalMime from 'postal-mime';
import { UserError, type OutFile } from '@/core/env';
import { extOf } from '@/core/kinds';
import { sniffImage } from '@/core/light';
import { baseName, humanSize } from '@/core/pages';
import { decodeText, parseCsv } from '@/core/table';
import { closeXml, gone, hurt } from '@/core/mend-office';
import { openZip } from '@/core/zip';
import { locale, t } from '@/i18n';
import { call } from '@/worker/client';
import { htmlToPdf, type PageOptions } from './dom2pdf';
import type { Ctx } from './ocr';

/** Письма, книги, таблицы и веб-страницы: всё сводим к HTML, а его раскладываем в PDF */
export interface DocOptions extends PageOptions {
  /** Текстовый файл моноширинным шрифтом */
  mono?: boolean;
  /** Письмо: вложить файлы из письма в PDF */
  keepFiles?: boolean;
}

/** Файлы рядом: картинки, на которые ссылается HTML или Markdown */
export type Siblings = Map<string, Uint8Array>;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

class Blobs {
  private list: string[] = [];
  url(bytes: Uint8Array, mime?: string): string {
    const kind = sniffImage(bytes);
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime ?? (kind === 'svg' ? 'image/svg+xml' : `image/${kind === 'jpg' ? 'jpeg' : kind ?? 'png'}`) }));
    this.list.push(u);
    return u;
  }
  free(): void {
    this.list.forEach((u) => URL.revokeObjectURL(u));
  }
}

function clean(html: string, own = false): string {
  return DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: own, ADD_TAGS: own ? ['style'] : [], FORCE_BODY: !own,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', ...(own ? [] : ['style'])],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|blob:|data:image\/|#|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  });
}

/** Подставить картинки, которые человек добавил вместе с файлом */
function adopt(html: string, near: Siblings, blobs: Blobs): string {
  if (!near.size) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const img of doc.querySelectorAll('img[src]')) {
    const name = decodeURIComponent(img.getAttribute('src')!.split(/[?#]/)[0].split(/[\\/]/).pop() ?? '').toLowerCase();
    const b = near.get(name);
    if (b) img.setAttribute('src', blobs.url(b));
  }
  return doc.documentElement.outerHTML;
}

export async function documentToPdf(name: string, bytes: Uint8Array, o: DocOptions, near: Siblings, ctx: Ctx): Promise<OutFile[]> {
  const ext = extOf(name);
  const blobs = new Blobs();
  const opts: PageOptions = { ...o, title: o.title || baseName(name) };
  const zip = (ext === 'epub' || ext === 'fb2') && bytes[0] === 0x50 && bytes[1] === 0x4b ? openZip(bytes) : null;
  let warn = zip && !zip.whole ? hurt() : undefined;
  const spoiled = () => void (warn = hurt());
  try {
    let html: string;
    if (ext === 'md' || ext === 'markdown') html = clean(adopt(await marked.parse(decodeText(bytes), { gfm: true, breaks: false }), near, blobs));
    else if (/^x?html?$/.test(ext)) html = clean(adopt(decodeText(bytes), near, blobs), !!o.own);
    else if (ext === 'eml') html = await mail(bytes, blobs, o, opts);
    else if (ext === 'epub') html = epub(zip?.files ?? {}, blobs, opts);
    else if (ext === 'fb2') {
      const text = decodeText(zip ? Object.values(zip.files)[0] ?? new Uint8Array(0) : bytes);
      if (!/<(?:\w+:)?body[\s>]/.test(text)) throw warn || /<(?:\w+:)?FictionBook[\s>]/.test(text) ? gone(name) : new UserError(t('Это не похоже на книгу FB2'));
      html = fb2(text, blobs, opts, spoiled);
    }
    else if (ext === 'csv' || ext === 'tsv') html = table(parseCsv(decodeText(bytes), ext === 'tsv' ? '\t' : undefined));
    else html = `<div class="txt"${o.mono ? ' style="font-family:\'PDF Mono\'"' : ''}>${esc(decodeText(bytes))}</div>`;
    const pdf = await htmlToPdf(html, opts, ctx);
    if (warn && (await call('isEmpty', [{ name, bytes: pdf }]))) throw gone(name);
    return [{ name: `${baseName(name.replace(/\.fb2\.zip$/i, '.fb2'))}.pdf`, bytes: pdf, mime: 'application/pdf', warn }];
  } finally {
    blobs.free();
  }
}

export const table = (rows: string[][]) =>
  `<table>${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`)).join('')}</tr>`).join('')}</table>`;

/* ---------- Письма ---------- */

async function mail(bytes: Uint8Array, blobs: Blobs, o: DocOptions, opts: PageOptions): Promise<string> {
  const m = await PostalMime.parse(bytes);
  const who = (l?: { name?: string; address?: string }[] | { name?: string; address?: string }) =>
    (Array.isArray(l) ? l : l ? [l] : []).map((a) => (a.name ? `${a.name} <${a.address}>` : a.address ?? '')).join(', ');
  opts.title = m.subject || t('Письмо');
  opts.author = m.from ? who(m.from) : undefined;
  const files = m.attachments.map((a) => ({ name: a.filename || t('вложение'), bytes: typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content), mime: a.mimeType, cid: a.contentId?.replace(/^<|>$/g, ''), inline: a.related || a.disposition === 'inline' }));
  let body = m.html ? clean(m.html) : `<div class="txt">${esc(m.text ?? '')}</div>`;
  if (m.html) {
    const doc = new DOMParser().parseFromString(m.html, 'text/html');
    for (const img of doc.querySelectorAll('img[src]')) {
      const f = files.find((x) => x.cid && img.getAttribute('src') === `cid:${x.cid}`);
      if (f) img.setAttribute('src', blobs.url(f.bytes, f.mime));
      // Чужие картинки не загружаем: по ним отправитель узнаёт, что письмо открыли
      else if (/^https?:/i.test(img.getAttribute('src')!)) img.remove();
    }
    body = clean(doc.body.innerHTML);
  }
  const extra = files.filter((f) => !f.inline || !f.cid);
  if (o.keepFiles && extra.length) opts.attachments = extra.map(({ name, bytes: b, mime }) => ({ name, bytes: b, mime }));
  const row = (k: string, v?: string) => (v ? `<tr><td style="border:0;padding:.1em 1em .1em 0;width:7em;color:#4a5551">${k}</td><td style="border:0;padding:.1em 0">${esc(v)}</td></tr>` : '');
  const date = m.date ? new Date(m.date) : null;
  return `<h1>${esc(m.subject || t('Без темы'))}</h1><table>${row(t('От'), who(m.from))}${row(t('Кому'), who(m.to))}${row(t('Копия'), who(m.cc))}${row(t('Дата'), date && !Number.isNaN(+date) ? date.toLocaleString(locale(), { dateStyle: 'long', timeStyle: 'short' }) : m.date)}${row(t('Вложения'), extra.map((f) => `${f.name} (${humanSize(f.bytes.length)})`).join(', '))}</table><hr>${body}`;
}

/* ---------- Книги ---------- */

/** Разметку с ошибками или оборванную сначала закрываем как следует, и только потом читаем как придётся */
function parseXml(text: string, spoiled = () => {}): Document {
  for (const read of [() => text, () => { spoiled(); return closeXml(text) ?? text; }]) {
    const d = new DOMParser().parseFromString(read(), 'application/xml');
    if (!d.querySelector('parsererror')) return d;
  }
  return new DOMParser().parseFromString(text, 'text/html');
}
const byName = (root: Document | Element, name: string) => [...root.getElementsByTagName('*')].filter((e) => e.localName === name);

function epub(zip: Record<string, Uint8Array>, blobs: Blobs, opts: PageOptions): string {
  const get = (p: string) => zip[p] ?? zip[decodeURIComponent(p)];
  const container = get('META-INF/container.xml');
  const listed = container && byName(parseXml(strFromU8(container)), 'rootfile')[0]?.getAttribute('full-path');
  const opfPath = (listed && get(listed) ? listed : Object.keys(zip).find((k) => k.endsWith('.opf'))) ?? '';
  const opf = parseXml(opfPath ? strFromU8(get(opfPath)) : '<package/>');
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const join = (from: string, rel: string) => {
    const parts = (from + rel.split('#')[0]).split('/');
    const out: string[] = [];
    for (const p of parts) p === '..' ? out.pop() : p !== '.' && out.push(p);
    return out.join('/');
  };
  const meta = (n: string) => byName(opf, n)[0]?.textContent?.trim();
  opts.title = meta('title') || opts.title;
  opts.author = meta('creator') || opts.author;
  if (get('META-INF/encryption.xml') && /EncryptedData[\s\S]*(?:xhtml|html)/i.test(strFromU8(get('META-INF/encryption.xml')))) throw new UserError(t('Книга защищена от копирования издателем (DRM). Открыть её может только программа магазина.'));
  const items = new Map(byName(opf, 'item').map((i) => [i.getAttribute('id'), join(dir, i.getAttribute('href') ?? '')]));
  let chapters = byName(opf, 'itemref').map((r) => items.get(r.getAttribute('idref')) ?? '').filter((x) => x && get(x));
  // Список глав мог пропасть вместе с концом файла: тогда берём все страницы книги по порядку имён
  if (!chapters.length) chapters = Object.keys(zip).filter((k) => /\.x?html?$/i.test(k)).sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
  if (!chapters.length) throw new UserError(t('Не удалось найти в файле ни одной главы. Если это книга EPUB, скачайте или скопируйте её заново.'), 'broken');
  const ids = new Map(chapters.map((c, i) => [c, `ch${i}`]));
  return chapters.map((href) => {
    const doc = new DOMParser().parseFromString(strFromU8(get(href)).replace(/<\?xml[^>]*\?>/, ''), 'text/html');
    const here = href.includes('/') ? href.slice(0, href.lastIndexOf('/') + 1) : '';
    for (const img of doc.querySelectorAll('img, image')) {
      const src = img.getAttribute('src') ?? img.getAttribute('xlink:href') ?? img.getAttribute('href');
      const b = src && get(join(here, src));
      if (!b) continue;
      const pic = doc.createElement('img');
      pic.src = blobs.url(b);
      (img.localName === 'image' ? img.closest('svg') ?? img : img).replaceWith(pic);
    }
    const id = ids.get(href)!;
    for (const el of doc.body.querySelectorAll('[id]')) el.id = `${id}-${el.id}`;
    for (const a of doc.querySelectorAll('a[href]')) {
      const raw = a.getAttribute('href')!;
      if (/^[a-z]+:/i.test(raw)) continue;
      const to = raw.startsWith('#') ? id : ids.get(join(here, raw));
      const hash = raw.split('#')[1];
      if (to) a.setAttribute('href', `#${to}${hash ? `-${hash}` : ''}`);
    }
    return `<section class="page" id="${id}">${clean(doc.body.innerHTML)}</section>`;
  }).join('');
}

function fb2(text: string, blobs: Blobs, opts: PageOptions, spoiled: () => void): string {
  const doc = parseXml(text, spoiled);
  const pics = new Map(byName(doc, 'binary').map((b) => [b.getAttribute('id'), b.textContent ?? '']));
  const picture = (el: Element) => {
    const id = [...el.attributes].find((a) => a.localName === 'href')?.value.replace(/^#/, '');
    const data = id && pics.get(id);
    if (!data) return '';
    const raw = atob(data.replace(/\s+/g, ''));
    return `<figure class="center"><img src="${blobs.url(Uint8Array.from(raw, (c) => c.charCodeAt(0)))}"></figure>`;
  };
  const kids = (el: Element, depth: number): string => [...el.childNodes].map((n) => (n.nodeType === 3 ? esc(n.textContent ?? '') : n.nodeType === 1 ? node(n as Element, depth) : '')).join('');
  const node = (el: Element, depth: number): string => {
    const inner = () => kids(el, depth);
    const id = el.getAttribute('id') ? ` id="${esc(el.getAttribute('id')!)}"` : '';
    switch (el.localName) {
      case 'section': return `<section${id}${depth <= 1 ? ' class="page"' : ''}>${kids(el, depth + 1)}</section>`;
      case 'title': {
        const h = Math.min(4, Math.max(1, depth));
        return `<h${h}>${[...el.children].map((p) => kids(p, depth)).filter((t) => t.trim()).join('<br>')}</h${h}>`;
      }
      case 'subtitle': return `<h4>${inner()}</h4>`;
      case 'p': return `<p${id}>${inner()}</p>`;
      case 'v': return `<p>${inner()}</p>`;
      case 'empty-line': return '<p>&nbsp;</p>';
      case 'emphasis': return `<em>${inner()}</em>`;
      case 'strong': return `<strong>${inner()}</strong>`;
      case 'strikethrough': return `<s>${inner()}</s>`;
      case 'sub': case 'sup': case 'code': return `<${el.localName}>${inner()}</${el.localName}>`;
      case 'poem': return `<div class="poem">${inner()}</div>`;
      case 'stanza': return `<div style="margin-bottom:.8em">${inner()}</div>`;
      case 'epigraph': case 'cite': return `<blockquote>${inner()}</blockquote>`;
      case 'text-author': return `<p class="small">${inner()}</p>`;
      case 'a': { const to = [...el.attributes].find((a) => a.localName === 'href')?.value ?? ''; return `<a href="${esc(to)}">${inner()}</a>`; }
      case 'image': return picture(el);
      case 'binary': return '';
      case 'table': return `<table>${inner()}</table>`;
      case 'tr': return `<tr>${inner()}</tr>`;
      case 'td': case 'th': return `<${el.localName}>${inner()}</${el.localName}>`;
      default: return inner();
    }
  };
  const info = byName(doc, 'title-info')[0];
  const title = info && byName(info, 'book-title')[0]?.textContent?.trim();
  const authors = info ? byName(info, 'author').map((a) => ['first-name', 'middle-name', 'last-name'].map((k) => byName(a, k)[0]?.textContent?.trim()).filter(Boolean).join(' ')).filter(Boolean).join(', ') : '';
  opts.title = title || opts.title;
  opts.author = authors || opts.author;
  const cover = info && byName(info, 'coverpage')[0];
  const note = info && byName(info, 'annotation')[0];
  const bodies = byName(doc, 'body');
  const head = `${cover ? kids(cover, 0) : ''}<div class="center"><h1>${esc(title ?? '')}</h1><p>${esc(authors)}</p></div>${note ? `<div class="small">${kids(note, 1)}</div>` : ''}`;
  return clean(head + bodies.map((b) => (b.getAttribute('name') ? `<section class="page"><h1>${esc(/note|comment/i.test(b.getAttribute('name')!) ? t('Примечания') : b.getAttribute('name')!)}</h1>${kids(b, 3)}</section>` : kids(b, 1))).join(''));
}
