import type { Obj } from '@/core/ops/bake';
import type { FieldValue } from '@/core/ops/forms';
import type { Erase } from '@/core/pdfium';
import { baseName } from '@/core/pages';
import type { OutFile } from '@/core/env';
import { isSilent, quietly, soon, uid } from '@/app/db';
import { addBytes, addOutputs, dropView, editing, fileById, insist, isFresh, settling, toPdfFile, updateFile, useDesk, viewOf, whenSettled, type DeskFile } from '@/app/desk';
import { desktop } from '@/app/desktop';
import { askPlace, canSaveAs, isUnsaved, markOf, writePlace, type Spot } from '@/app/disk';
import { runJob } from '@/app/jobs';
import { saveFile, saveOver, shareFiles } from '@/app/save';
import { useSettings } from '@/app/settings';
import { toast, toastError } from '@/app/toast';
import { colon, quoted, t } from '@/i18n';
import { call } from '@/worker/client';
import type { View } from '@/worker/views';
import { settled } from './ink';
import { keep, pictureOf, type Picture } from './pictures';
import { resume } from './reading';
import { docOf, isDirty, isEdited, patch, snapOf, useEditor, type Doc, type Snap } from './state';

/** Исходник живёт под своим номером: просмотрщик держит его, даже когда на столе уже новая версия */
export const asSource = (f: Pick<DeskFile, 'name' | 'bytes' | 'password'>): DeskFile => ({ id: `src-${uid()}`, name: f.name, bytes: f.bytes, password: f.password, kind: 'pdf', added: 0 });

const loaded = new WeakMap<DeskFile, View>();

/** Открыть исходник для показа. После этого viewNow отдаёт его сразу: у отмены и повтора нет паузы. */
export async function load(source: DeskFile): Promise<View> {
  const v = await viewOf(source);
  loaded.set(source, v);
  return v;
}
export const viewNow = (source: DeskFile | undefined) => (source ? loaded.get(source) : undefined);

/* ---------- Черновики: правки переживают закрытие вкладки ---------- */

interface Kept {
  mark: string;
  source: Pick<DeskFile, 'name' | 'bytes' | 'password'>;
  objects: Obj[];
  erase: Record<number, Erase>;
  values: Record<string, FieldValue>;
  pictures: Picture[];
}

const KEEP = 'edit:';

function usedPictures(objects: Obj[]): Picture[] {
  const ids = new Set(objects.flatMap((o) => (o.kind === 'image' || o.kind === 'pdf' ? [o.asset] : o.kind === 'text' && o.font.startsWith('custom:') ? [o.font] : [])));
  return [...ids].map(pictureOf).filter((p): p is Picture => !!p);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

async function writeDraft(id: string): Promise<void> {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const d = docOf(id);
  if (!d || !useSettings.getState().remember) return;
  if (!isEdited(d) && !isDirty(d)) return void (await quietly((b) => b.delete('kv', KEEP + id)));
  const { name, bytes, password } = d.source;
  const value: Kept = { mark: markOf(d.shown), source: { name, bytes, password }, objects: d.objects, erase: d.erase, values: d.values, pictures: usedPictures(d.objects) };
  await quietly((b) => b.put('kv', value, KEEP + id));
}

function keepDraft(id: string): void {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => void writeDraft(id), 700));
}

/** Вкладку прячут или закрывают: дописываем правки, не дожидаясь паузы */
const writeAll = async () => void (await Promise.all([...timers.keys()].map(writeDraft)));
addEventListener('visibilitychange', () => { if (document.hidden) void writeAll(); });
desktop?.onClose(writeAll);

useEditor.subscribe((s, old) => {
  for (const id of Object.keys(s.docs)) if (s.docs[id] !== old.docs[id] && old.docs[id]) keepDraft(id);
});

/** Вкладку закрывают, а черновики хранить запрещено или негде: предупредим */
addEventListener('beforeunload', (e) => {
  if ((!useSettings.getState().remember || isSilent()) && Object.values(useEditor.getState().docs).some(isDirty)) e.preventDefault();
});

/* ---------- Открыть и закрыть ---------- */

/** anew: файл поменяли в другой вкладке, и живые правки надо взять оттуда же */
export async function openDoc(id: string, anew = false): Promise<Doc | undefined> {
  await whenSettled();
  const f = fileById(id);
  if (!f || f.kind !== 'pdf') return undefined;
  const now = docOf(id);
  if (now?.shown === f.bytes) return now;
  // У файла, который положили только что, черновика нет, и ждать ради него замолчавшее хранилище незачем
  const draft = () => quietly((b) => b.get('kv', KEEP + id) as Promise<Kept | undefined>);
  const kept = now && !anew ? undefined : await (isFresh(id) ? soon : insist)(draft());
  let doc: Doc;
  if (kept?.mark === markOf(f.bytes)) {
    kept.pictures.forEach(keep);
    const source = asSource(kept.source);
    const snap: Snap = { source, objects: kept.objects, erase: kept.erase, values: kept.values };
    doc = { id, ...snap, past: [], future: [], selected: [], shown: f.bytes, baked: { source, objects: [], erase: {}, values: {} } };
  } else {
    const snap: Snap = { source: asSource(f), objects: [], erase: {}, values: {} };
    doc = { id, ...snap, past: [], future: [], selected: [], shown: f.bytes, baked: snap };
    if (now && isEdited(now)) toast(t`«${f.name}» изменился на столе. Открываю новую версию.`);
  }
  await load(doc.source); // пароль, битый файл — ошибка вылетит здесь
  await resume(id, f.bytes);
  if (now) forget(now);
  useEditor.setState((s) => ({ docs: { ...s.docs, [id]: doc }, tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs, id] }));
  // Черновик только что прочитан: писать его обратно незачем, у другой вкладки он мог уже уйти вперёд
  clearTimeout(timers.get(id));
  timers.delete(id);
  return doc;
}

function forget(d: Doc): void {
  for (const s of new Set([d, ...d.past, ...d.future].map((x) => x.source.id))) dropView(s);
}

export async function closeTab(id: string): Promise<void> {
  await settle([id]);
  const d = docOf(id);
  if (d) forget(d);
  const f = fileById(id);
  // Правки не пропали, но в файл на диске сами не попадут
  if (f && isUnsaved(f)) toast(t`Правки в «${f.name}» остались на столе. В файл на диске они ещё не записаны.`, { ms: 12_000, action: { label: t('Сохранить'), run: () => void saveOver(id).catch(toastError) } });
  useEditor.setState((s) => {
    const tabs = s.tabs.filter((x) => x !== id);
    const { [id]: _, ...docs } = s.docs;
    const next = tabs[Math.min(s.tabs.indexOf(id), tabs.length - 1)] ?? null;
    return { tabs, docs, panes: s.panes.map((p) => (p === id ? (s.panes.includes(next) ? null : next) : p)) };
  });
}

/* ---------- Собрать и сохранить ---------- */

export async function build(s: Snap & { id?: string }, flatten = false, signal?: AbortSignal): Promise<Uint8Array> {
  let file = toPdfFile(s.source);
  if (Object.keys(s.values).length) file = { name: file.name, bytes: (await call('fillForm', [file, { values: s.values, flatten: false }], { signal }))[0].bytes };
  const { objects, erase } = await settled(s, signal);
  if (!flatten && !objects.length && !Object.keys(erase).length) return file.bytes;
  const assets = Object.fromEntries(usedPictures(objects).map((p) => [p.id, p.bytes]));
  return call('bake', [file, { objects, erase, assets, flatten, author: useSettings.getState().author || undefined }], { signal });
}

/** Собранный документ ложится на стол. disk — его же записали и на диск */
function put(id: string, snap: Snap, bytes: Uint8Array, disk = false): void {
  patch(id, { shown: bytes, baked: snap });
  // Черновик раньше файла: другая вкладка, увидев новый файл, возьмёт отсюда и живые правки
  void writeDraft(id);
  updateFile(id, { bytes, ...(fileById(id)?.password ? { password: '' } : {}), ...(disk ? { disk: markOf(bytes) } : {}) });
}

/**
 * Записать правки в файлы на столе. Сами правки остаются живыми: вернулись в редактор —
 * печать снова можно подвинуть.
 */
export function settle(ids = Object.keys(useEditor.getState().docs)): Promise<void> {
  const list = ids.filter((id) => { const d = docOf(id); return d && isDirty(d) && fileById(id); });
  if (!list.length) return whenSettled() as Promise<void>;
  const before = whenSettled();
  const work = (async () => {
    await before;
    for (const id of list) {
      const d = docOf(id);
      if (!d || !isDirty(d) || !fileById(id)) continue;
      const snap = snapOf(d);
      try {
        put(id, snap, await build(snap));
      } catch (e) {
        toastError(e);
      }
    }
  })();
  settling(work);
  return work;
}

editing.settle = () => settle();
editing.has = (id) => { const d = docOf(id); return !!d && isDirty(d); };
editing.changed = (id) => { if (docOf(id)) void openDoc(id, true).catch(toastError); };

const outName = (d: Doc) => fileById(d.id)?.name ?? d.source.name;

export async function result(d: Doc, flatten = false): Promise<OutFile> {
  const name = outName(d);
  if (d.source.password) toast(t('Пароль с файла снят. Поставить новый можно инструментом «Поставить пароль».'));
  const bytes = await runJob(t`Сохранение: ${name}`, `${/^#\/view/.test(location.hash) ? '/view' : '/editor'}/${d.id}`, (c) => build(d, flatten, c.signal));
  return { name, bytes, mime: 'application/pdf' };
}

/** place: поверх файла на диске, as: спросить новое место, download: в загрузки, share: в другую программу, flat: без живых пометок и полей, copy: рядом на стол */
export async function save(id: string, how: 'place' | 'as' | 'download' | 'share' | 'flat' | 'copy'): Promise<void> {
  const d = docOf(id);
  if (!d) return;
  try {
    if (how === 'copy') {
      const out = await result(d);
      const [n] = addOutputs([{ ...out, name: t`${baseName(out.name)}, копия.pdf` }]);
      return toast(t`«${n.name}» на столе`, { kind: 'good' });
    }
    if (how === 'flat') return await saveFile(await result(d, true));
    if (how === 'share') return await shareFiles([await result(d)]);
    if (how === 'place') {
      let now = d;
      return await saveOver(id, { make: async () => (await result((now = docOf(id) ?? d))).bytes, done: (bytes) => put(id, snapOf(now), bytes, true) });
    }
    // Дальше файл живёт на новом месте, как в любой программе: следующее сохранение ляжет туда же
    const moved = (spot: Spot, name: string, bytes: Uint8Array) => {
      updateFile(id, { ...spot, name });
      put(id, snapOf(d), bytes, true);
    };
    if (desktop) {
      const { name, bytes } = await result(d);
      const path = await desktop.saveAs(name, bytes);
      if (!path) return;
      moved({ path }, path.split(/[\\/]/).pop()!, bytes);
      return toast(t`Сохранено: ${path}`, { kind: 'good', action: { label: t('Показать в папке'), run: () => desktop!.reveal(path) } });
    }
    if (how === 'as' && canSaveAs()) {
      // Место спрашиваем до сборки: браузер помнит о щелчке всего несколько секунд
      const handle = await askPlace(outName(d));
      if (!handle) return;
      const { bytes } = await result(d);
      await writePlace({ handle }, bytes);
      moved({ handle }, handle.name, bytes);
      return toast(t`Сохранено: ${handle.name}`, { kind: 'good' });
    }
    await saveFile(await result(d));
    void settle([id]);
  } catch (e) {
    toastError(e);
  }
}

/** Картинка или документ Word становится PDF и сразу открывается */
export async function openAny(f: DeskFile): Promise<string | null> {
  if (f.kind === 'pdf') return f.id;
  const [{ runTool }, { toolById }] = await Promise.all([import('@/app/run'), import('@/tools/registry')]);
  const tool = toolById(f.kind === 'image' ? 'images-to-pdf' : f.kind === 'office' ? 'office-to-pdf' : 'web-to-pdf')!;
  const r = await runJob(t`Преобразование в PDF: ${f.name}`, '/editor', (c) => runTool(tool, [toPdfFile(f)], tool.defaults, c));
  if (r.errors.length) throw new Error(r.errors[0].text);
  for (const x of r.files) if (x.warn) toast(colon(quoted(f.name), x.warn), { ms: 12_000 });
  return addBytes(r.files.map((x) => ({ name: x.name, bytes: x.bytes })))[0]?.id ?? null;
}

/** Черновики файлов, которых на столе больше нет, не храним */
export async function sweepDrafts(): Promise<void> {
  await quietly(async (b) => {
    // Файл мог появиться в соседней вкладке, и здесь о нём ещё не знают
    const known = new Set([...useDesk.getState().files.map((f) => f.id), ...(await b.getAllKeys('files'))].map((id) => KEEP + id));
    for (const k of await b.getAllKeys('kv')) if (k.startsWith(KEEP) && !known.has(k)) await b.delete('kv', k);
  });
}
