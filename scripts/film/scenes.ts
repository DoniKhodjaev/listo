// Сцены роликов: загружаются в страницу приложения и готовят для съёмки документы, библиотеку и окна.
import { fileById, viewOf } from '@/app/desk';
import { useEditor, showPage } from '@/editor/state';
import { lang, t } from '@/i18n';
import { READING } from '@/landing/reading';
import { setSettings } from '@/app/settings';
import { saveAsset } from '@/app/library';
import { mm } from '@/core/pages';
import { toolById } from '@/tools/registry';
import { View } from '@/worker/views';
import { setLook } from '@/viewer/state';
import * as docs from '../shots/docs';
import { SIGNATURES } from '../shots/signature';
import { library, put } from '../shots/scenes';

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
