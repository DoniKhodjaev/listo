// Сцены роликов: загружаются в страницу приложения и готовят для съёмки документы, библиотеку и окна.
import { fileById, viewOf } from '@/app/desk';
import { useEditor, showPage } from '@/editor/state';
import { lang, t } from '@/i18n';
import { READING } from '@/landing/reading';
import { setSettings } from '@/app/settings';
import { saveAsset } from '@/app/library';
import { mm } from '@/core/pages';
import { toolById } from '@/tools/registry';
import { htmlToPdf } from '@/services/dom2pdf';
import { View } from '@/worker/views';
import { setLook } from '@/viewer/state';
import * as docs from '../shots/docs';
import { SIGNATURES } from '../shots/signature';
import { library, put } from '../shots/scenes';
import { DEED } from './story/deed';

export * from '../shots/scenes';
export { docs };
export const words = () => ({ ...docs.words(), reading: READING[lang()], lang: lang(), strokes: SIGNATURES.anna });

const opened = async (id: string) => { while (!useEditor.getState().docs[id]) await new Promise((r) => setTimeout(r, 30)); };

/** Договор в просмотре, боковая панель убрана: листу всё место */
export async function reader(): Promise<string> {
  setLook({ open: false });
  setSettings({ author: docs.words().names[1] });
  const [id] = await put(docs.contract());
  location.hash = `/view/${id}`;
  await opened(id);
  return id;
}

/** Договор в редакторе, а в библиотеке уже лежат подписи и печать */
export async function editor(page = 0): Promise<string> {
  await library();
  const [id] = await put(docs.contract());
  location.hash = `/editor/${id}`;
  await opened(id);
  showPage(id, page);
  return id;
}

/** Прокрутить лист так, чтобы эти слова встали у верха окна */
export async function scrollTo(id: string, text: string, gap = 26): Promise<void> {
  const { rows } = await onScreen(id, text);
  const canvas = document.querySelector<HTMLElement>('.canvas')!;
  canvas.scrollTop += rows[0].y - canvas.getBoundingClientRect().top - gap;
}

/** Стол, на котором лежит всякое: PDF, Word и фотография. Тогда ни один инструмент не бледнеет */
export async function mixed(): Promise<void> {
  const [contract, act] = await Promise.all([docs.contract(), docs.act()]);
  const tool = toolById('to-word')!;
  const [word] = await tool.run!([act], { ...tool.defaults }, { progress() {} } as never);
  const v = await View.open(await docs.scanOf(await docs.invoice(), 2.6));
  const bmp = await v.render(0, 1.6);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  const photo = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 })).arrayBuffer());
  await put(...[contract, { name: word.name, bytes: word.bytes }, { name: lang() === 'ru' ? 'Фото счёта.jpg' : 'Invoice photo.jpg', bytes: photo }, await docs.catalog(), await docs.scanOf(await docs.proxy())].map((f) => Promise.resolve(f)));
}

/** Три скана: на них видно, сколько места убирает сжатие */
export const scans = () => put(...[docs.contract(), docs.proxy(), docs.act()].map((f) => f.then((x) => docs.scanOf(x))));

export type Rect = { x: number; y: number; w: number; h: number };
/** Рамка n-го элемента на экране */
export function rect(selector: string, n = 0): Rect {
  const el = document.querySelectorAll(selector)[n];
  if (!el) throw new Error(`Нет элемента ${selector} № ${n}`);
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

/** Середина кнопки по её русскому названию */
export function button(name: string, within = ''): [number, number] {
  const title = t(name);
  const el = [...document.querySelectorAll<HTMLElement>(`${within} :is(button, a, [role=button])`)].find((b) => b.checkVisibility() && (b.getAttribute('aria-label') === title || b.textContent?.trim() === title));
  if (!el) throw new Error(`Нет кнопки «${title}»`);
  const r = el.getBoundingClientRect();
  return [r.x + r.width / 2, r.y + r.height / 2];
}

/** Печать отдельной картинкой */
export async function sealPicture(): Promise<string> {
  const { png } = await docs.stamp(0.3, 11, 900);
  let text = '';
  for (const b of png) text += String.fromCharCode(b);
  return btoa(text);
}

const base64 = async (c: OffscreenCanvas, type: string, quality?: number) => {
  let text = '';
  for (const b of new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer())) text += String.fromCharCode(b);
  return btoa(text);
};
const canvasOf = (bmp: ImageBitmap) => { const c = new OffscreenCanvas(bmp.width, bmp.height); c.getContext('2d')!.drawImage(bmp, 0, 0); return c; };

/** Договор длинного ролика */
const deedPdf = async () => ({ name: `${DEED[lang()].title}.pdf`, bytes: await htmlToPdf(DEED[lang()].html, { paper: 'A4', landscape: false, margin: 22, font: 'times', size: 14, numbers: false }, { progress() {} } as never) });
/** Он же, переведённый самой программой: русский на английский, английский на русский или на какой попросят */
export async function tongue(to = lang() === 'ru' ? 'en' : 'ru'): Promise<string> {
  const { translatePdf } = await import('@/services/translate');
  const [out] = await translatePdf(await deedPdf(), { from: lang(), to, output: 'pdf', scans: false } as never, { progress() {} } as never);
  return base64(canvasOf(await (await View.open(out)).render(0, 6.4)), 'image/png');
}

/** Реквизит длинного ролика: договор на одной странице с местом каждого слова, его скан и дюжина разных листов на одной картинке */
export async function paper(): Promise<{ page: string; photo: string; leaves: string; words: { text: string; x: number; y: number; w: number; h: number; by: number; size: number; bold: boolean }[]; size: [number, number] }> {
  const deed = await deedPdf();
  const v = await View.open(deed);
  const { width, height } = v.pages[0];
  const page = await base64(canvasOf(await v.render(0, 6.4)), 'image/png');
  const words = (await v.lines(0)).flatMap((l) => l.words.map(({ text, x, y, w, h, by, size, bold }) => ({ text, x, y, w, h, by, size, bold })));
  const scan = await View.open(await docs.scanOf(deed, 2.4));
  const photo = await base64(canvasOf(await scan.render(0, 3)), 'image/jpeg', 0.92);
  // Шесть в ряд, два ряда
  const [cw, ch] = [660, 934];
  const sheet = new OffscreenCanvas(cw * 6, ch * 2);
  const g = sheet.getContext('2d')!;
  let n = 0;
  for (const f of [deed, await docs.invoice(), await docs.act(), await docs.catalog(), await docs.proxy(), await docs.contract(), await docs.scanOf(await docs.proxy())]) {
    const one = await View.open(f);
    for (let p = 0; p < one.pages.length && n < 12; p++, n++) {
      const bmp = await one.render(p, cw / one.pages[p].width);
      g.fillStyle = '#fff';
      g.fillRect((n % 6) * cw, Math.floor(n / 6) * ch, cw, ch);
      g.drawImage(bmp, (n % 6) * cw, Math.floor(n / 6) * ch, cw, ch);
    }
    one.close();
  }
  return { page, photo, leaves: await base64(sheet, 'image/webp', 0.95), words, size: [width, height] };
}

/** Договор в редакторе на телефоне, открыт на подписях. В библиотеке пока только печать */
export async function phoneEditor(): Promise<string> {
  const s = await docs.stamp();
  saveAsset({ type: 'stamp', name: docs.words().stampName, bytes: s.png, mime: 'image/png', width: mm(40), height: mm(40) });
  const [id] = await put(docs.contract());
  location.hash = `/editor/${id}`;
  await opened(id);
  showPage(id, 1);
  return id;
}

/** Где на экране стоят слова документа: рамка каждой строки в точках окна */
export async function onScreen(id: string, text: string, nth = 0): Promise<{ page: number; rows: { x: number; y: number; w: number; h: number }[] }> {
  const v = await viewOf(fileById(id)!);
  const hit = (await v.find(text, { matchCase: true }))[nth];
  const canvas = document.querySelector<HTMLElement>('.canvas')!;
  const z = Number(canvas.dataset.z);
  const slot = document.querySelector(`.page-slot[data-page="${hit.page}"]`)!.getBoundingClientRect();
  const rows: { x: number; y: number; w: number; h: number }[] = [];
  for (const b of hit.boxes) {
    const r = { x: slot.x + b.x * z, y: slot.y + b.y * z, w: b.w * z, h: b.h * z };
    const row = rows.find((o) => Math.abs(o.y + o.h / 2 - r.y - r.h / 2) < r.h / 2);
    if (row) row.w = r.x + r.w - row.x;
    else rows.push(r);
  }
  return { page: hit.page, rows };
}
