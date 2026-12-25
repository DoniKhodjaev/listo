import type { Obj } from '@/core/ops/bake';
import type { FieldValue } from '@/core/ops/forms';
import type { Erase } from '@/core/pdfium';
import { baseName } from '@/core/pages';
import type { OutFile } from '@/core/env';
import { quietly, uid } from '@/app/db';
import { addBytes, addOutputs, dropView, fileById, settling, toPdfFile, updateFile, useDesk, viewOf, whenSettled, type DeskFile } from '@/app/desk';
import { desktop } from '@/app/desktop';
import { runJob } from '@/app/jobs';
import { saveFile } from '@/app/save';
import { useSettings } from '@/app/settings';
import { toast, toastError } from '@/app/toast';
import { quoted, t } from '@/i18n';
import { call } from '@/worker/client';
import type { View } from '@/worker/views';
import { keep, pictureOf, type Picture } from './pictures';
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

/** Отпечаток файла: длина и сумма по выборке байтов. Хватает, чтобы не перепутать версии. */
function markOf(b: Uint8Array): string {
  let h = 2166136261;
  const step = Math.max(1, Math.floor(b.length / 8192));
  for (let i = 0; i < b.length; i += step) h = Math.imul(h ^ b[i], 16777619);
  return `${b.length}.${h >>> 0}`;
}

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

/** Вкладку закрывают, а черновики хранить запрещено: предупредим */
addEventListener('beforeunload', (e) => {
  if (!useSettings.getState().remember && Object.values(useEditor.getState().docs).some(isDirty)) e.preventDefault();
});

/* ---------- Открыть и закрыть ---------- */

export async function openDoc(id: string): Promise<Doc | undefined> {
  await whenSettled();
  const f = fileById(id);
  if (!f || f.kind !== 'pdf') return undefined;
  const now = docOf(id);
  if (now?.shown === f.bytes) return now;
  const kept = now ? undefined : ((await quietly((b) => b.get('kv', KEEP + id))) as Kept | undefined);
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
  if (now) forget(now);
  useEditor.setState((s) => ({ docs: { ...s.docs, [id]: doc }, tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs, id] }));
  return doc;
}

function forget(d: Doc): void {
  for (const s of new Set([d, ...d.past, ...d.future].map((x) => x.source.id))) dropView(s);
}

export async function closeTab(id: string): Promise<void> {
  await settle([id]);
  const d = docOf(id);
  if (d) forget(d);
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
  if (!flatten && !s.objects.length && !Object.keys(s.erase).length) return file.bytes;
  const assets = Object.fromEntries(usedPictures(s.objects).map((p) => [p.id, p.bytes]));
  return call('bake', [file, { objects: s.objects, erase: s.erase, assets, flatten, author: useSettings.getState().author || undefined }], { signal });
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
        const bytes = await build(snap);
        patch(id, { shown: bytes, baked: snap });
        updateFile(id, { bytes, ...(fileById(id)?.password ? { password: '' } : {}) });
      } catch (e) {
        toastError(e);
      }
    }
  })();
  settling(work);
  return work;
}

const outName = (d: Doc) => fileById(d.id)?.name ?? d.source.name;

export async function result(d: Doc, flatten = false): Promise<OutFile> {
  const name = outName(d);
  if (d.source.password) toast(t('Пароль с файла снят. Поставить новый можно инструментом «Поставить пароль».'));
  const bytes = await runJob(t`Сохранение: ${name}`, `/editor/${d.id}`, (c) => build(d, flatten, c.signal));
  return { name, bytes, mime: 'application/pdf' };
}

export async function save(id: string, how: 'download' | 'flat' | 'copy' | 'path'): Promise<void> {
  const d = docOf(id);
  if (!d) return;
  try {
    const out = await result(d, how === 'flat');
    const f = fileById(id);
    if (how === 'copy') {
      const [n] = addOutputs([{ ...out, name: t`${baseName(out.name)}, копия.pdf` }]);
      toast(t`«${n.name}» на столе`, { kind: 'good' });
    } else if (how === 'path' && desktop && f?.path) {
      await desktop.writeFile(f.path, out.bytes);
      toast(t`Сохранено: ${f.path}`, { kind: 'good' });
      void settle([id]);
    } else {
      await saveFile(out);
      if (how === 'download') void settle([id]);
    }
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
  for (const x of r.files) if (x.warn) toast(`${quoted(f.name)}: ${x.warn}`, { ms: 12_000 });
  return addBytes(r.files.map((x) => ({ name: x.name, bytes: x.bytes })))[0]?.id ?? null;
}

/** Черновики файлов, которых на столе больше нет, не храним */
export async function sweepDrafts(): Promise<void> {
  await quietly(async (b) => {
    const known = new Set(useDesk.getState().files.map((f) => KEEP + f.id));
    for (const k of await b.getAllKeys('kv')) if (k.startsWith(KEEP) && !known.has(k)) await b.delete('kv', k);
  });
}
