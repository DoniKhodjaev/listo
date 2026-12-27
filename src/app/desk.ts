import { uniqueNames } from './names';
import { create } from 'zustand';
import { PasswordError, type OutFile, type PdfFile, type UserError } from '@/core/env';
import { extOf, kindOf, type FileKind } from '@/core/kinds';
import { sniffImage } from '@/core/light';
import { hasRequest } from '@/core/marks';
import { waiting } from '@/core/signing';
import { lang, quoted, t } from '@/i18n';
import { bitmapUrl } from '@/ui/bitmap';
import { View, type Haste } from '@/worker/views';
import { call, rasterizeSvg } from '@/worker/client';
import { awake, quietly, stay, uid } from './db';
import { desktop, type DiskFile } from './desktop';
import { hasPlace, markOf, pickFiles, type Spot } from './disk';
import { brought, type Brought } from './drop';
import { readFiles } from './read';
import { go } from './router';
import { useSettings } from './settings';
import { hear, tell } from './tabs';
import { explain, toast, toastError } from './toast';

export { extOf, kindOf, type FileKind };

/**
 * Рабочий стол: все открытые файлы. Один и тот же набор видят инструменты,
 * редактор и сборка страниц, поэтому файл не приходится открывать дважды.
 */

export interface DeskFile extends Spot {
  id: string;
  name: string;
  bytes: Uint8Array;
  kind: FileKind;
  added: number;
  pages?: number;
  /** Ширина к высоте первой страницы */
  ratio?: number;
  thumb?: string;
  /** Первая страница не нарисовалась, хотя сам файл открылся */
  bare?: boolean;
  password?: string;
  locked?: boolean;
  broken?: string;
  /** Файл был повреждён, и на столе лежит починенная копия: её отпечаток */
  healed?: string;
  /** Отпечаток того, что лежит на диске. Не совпал с содержимым — правки туда ещё не записаны. */
  disk?: string;
}

interface Desk {
  files: DeskFile[];
  /** Выбранные файлы. Пусто — считаем, что выбраны все подходящие */
  picked: string[];
  loading: number;
  ready: boolean;
}

export const useDesk = create<Desk>()(() => ({ files: [], picked: [], loading: 0, ready: false }));

export const toPdfFile = (f: DeskFile): PdfFile => ({ name: f.name, bytes: f.bytes, password: f.password });

const patch = (id: string, p: Partial<DeskFile>) => useDesk.setState((s) => ({ files: s.files.map((f) => (f.id === id ? { ...f, ...p } : f)) }));
export const fileById = (id: string) => useDesk.getState().files.find((f) => f.id === id);

/* ---------- Просмотр ---------- */

interface Shown {
  bytes: Uint8Array;
  password?: string;
  view: Promise<View>;
  haste: Haste;
  /** Номера файлов, которым он нужен: стол, редактор и раскладка страниц открывают одно и то же */
  users: Set<string>;
}

const views = new Map<string, Shown>();

/** Открытый для показа документ. Пока байты те же, он один на все экраны: тяжёлый файл не лежит в памяти трижды. */
export function viewOf(f: DeskFile, rank = 5): Promise<View> {
  const fits = (s: Shown | undefined): s is Shown => !!s && s.bytes === f.bytes && s.password === f.password;
  const mine = views.get(f.id);
  let s = fits(mine) ? mine : [...views.values()].find(fits);
  // Файл ждал картинки для стола, а понадобился на экране: пропускаем вперёд
  if (s) s.haste.rank = Math.max(s.haste.rank, rank);
  if (s && s === mine) return s.view;
  if (!s) {
    const haste = { rank };
    s = { bytes: f.bytes, password: f.password, view: View.open(toPdfFile(f), haste), haste, users: new Set() };
    s.view.catch(() => views.forEach((x, id) => x === s && views.delete(id)));
  }
  dropView(f.id);
  s.users.add(f.id);
  views.set(f.id, s);
  return s.view;
}

export function dropView(id: string): void {
  const s = views.get(id);
  if (!s) return;
  views.delete(id);
  s.users.delete(id);
  if (!s.users.size) void s.view.then((v) => v.close(), () => {});
}

const THUMB = 360;

/** Записать, что увидели. Пока смотрели, содержимое могли поменять: о новом расскажет его собственный осмотр */
const note = (f: DeskFile, seen: Partial<DeskFile>): void => { if (fileById(f.id)?.bytes === f.bytes) patch(f.id, seen); };

/** Осмотреть файл: сколько страниц, нужен ли пароль, как выглядит. Из пачки первыми идут верхние. */
async function examine(f: DeskFile, place = 0): Promise<void> {
  const rank = -1 - place / 1e6;
  let cut = false;
  try {
    if (f.kind === 'pdf') {
      const view = await viewOf(f, rank).catch((e) => heal(f, e));
      if (!view) return;
      const p = view.pages[0];
      if (!p) return note(f, { broken: t('В файле нет страниц') });
      note(f, { pages: view.pages.length, ratio: p.width / p.height, locked: false, broken: undefined });
      await view.render(0, Math.min(THUMB / p.width, THUMB / p.height, 4), {}, rank).then(bitmapUrl).then((url) => setThumb(f, url), () => note(f, { bare: true }));
    } else if (f.kind === 'image') await imageThumb(f);
    else if (f.kind === 'office') {
      // Под паролем DOCX и XLSX лежат в контейнере старого образца, а без пароля это обычный архив
      if (f.bytes[0] === 0xd0) await call('unlockOffice', [toPdfFile(f)]);
      note(f, { locked: false });
    }
  } catch (e) {
    cut = isCut(e);
    if (cut) lookLater(f.id, e);
    else if (e instanceof PasswordError) note(f, { locked: true });
    else note(f, { broken: explain(e) });
  } finally {
    if (!cut) unseen.delete(f.id);
  }
}

/** Не загрузился сам Listo: см. notLoaded */
const isCut = (e: unknown) => (e as UserError).code === 'load';

/** Файлы, которые осмотреть не вышло: пропала связь, и программа не догрузила свой движок. Сами файлы ни при чём. */
const unseen = new Set<string>();
let clock = 0;

function lookLater(id: string, why: unknown): void {
  if (!unseen.size) toastError(why);
  unseen.add(id);
  // О том, что связь вернулась, браузер говорит не всегда
  clearTimeout(clock);
  clock = window.setTimeout(lookAgain, 30_000);
  addEventListener('online', lookAgain, { once: true });
}

function lookAgain(): void {
  [...unseen].forEach((id, i) => {
    const f = fileById(id);
    if (f) void examine(f, i);
    else unseen.delete(id);
  });
}

/** Повреждённый файл чиним сразу: дальше всё работает с исправной копией, а на диске ничего не меняется */
async function heal(f: DeskFile, e: Error & { code?: string }): Promise<null> {
  if (e.code !== 'broken' || f.healed === markOf(f.bytes)) throw e;
  const [out] = await call('repair', [toPdfFile(f)]).catch(() => { throw e; });
  // Пока чинили, файл могли убрать или заменить
  if (fileById(f.id)?.bytes !== f.bytes) return null;
  patch(f.id, { healed: markOf(out.bytes) });
  updateFile(f.id, { bytes: out.bytes, password: undefined });
  const now = out.note === t('повреждений нет, файл переписан начисто') ? t('починен') : out.note;
  toast(t`«${f.name}» был повреждён, теперь ${now}.${out.warn ? ` ${out.warn[0].toUpperCase()}${out.warn.slice(1)}.` : ''} Файл на диске не изменился.`, { ms: 15_000 });
  return null;
}

async function imageThumb(f: DeskFile): Promise<void> {
  const kind = sniffImage(f.bytes);
  if (kind === 'svg') {
    const r = await rasterizeSvg(f.bytes, THUMB);
    const bmp = await createImageBitmap(new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height));
    note(f, { ratio: r.width / r.height });
    return bitmapUrl(bmp).then((url) => setThumb(f, url), () => {});
  }
  const open = (b: Uint8Array) => createImageBitmap(new Blob([b as BlobPart]));
  try {
    // Оборванный снимок браузер не покажет, пока не допишешь ему конец
    const full = await open(f.bytes).catch(async () => open((await import('@/core/picture')).mendImage(f.bytes)));
    const k = Math.min(1, THUMB / Math.max(full.width, full.height));
    note(f, { ratio: full.width / full.height });
    // Уменьшаем рисованием: у готовой картинки Chrome при уменьшении забывает, что снимок с телефона лежит на боку
    setThumb(f, await bitmapUrl(full, { size: [Math.max(1, Math.round(full.width * k)), Math.max(1, Math.round(full.height * k))] }));
  } catch {
    // TIFF и HEIC браузер сам не покажет: просим движок. Архив с картинками останется листом с названием формата.
    if (extOf(f.name) === 'cbz') return;
    const v = await call('viewImage', [toPdfFile(f), { side: THUMB }]).catch((e) => { if (isCut(e)) throw e; });
    if (!v) return;
    note(f, { ratio: v.width / v.height });
    setThumb(f, URL.createObjectURL(new Blob([v.bytes as BlobPart], { type: v.mime })));
  }
}

function setThumb(f: DeskFile, url: string): void {
  const now = fileById(f.id);
  if (now?.bytes !== f.bytes) return URL.revokeObjectURL(url);
  if (now.thumb) URL.revokeObjectURL(now.thumb);
  patch(f.id, { thumb: url });
}

const redrawn = new WeakMap<Uint8Array, number>();
/** Браузер потерял уже готовую картинку. Рисуем её заново, а если и со второго раза не вышло, на листе остаётся название формата. */
export function redraw(id: string): void {
  const f = fileById(id);
  if (!f) return;
  const n = (redrawn.get(f.bytes) ?? 0) + 1;
  redrawn.set(f.bytes, n);
  if (f.thumb) URL.revokeObjectURL(f.thumb);
  patch(id, { thumb: undefined, bare: n > 2 });
  if (n <= 2) void examine(f);
}

/* ---------- Правки, которые редактор ещё не дописал в файл ---------- */

let pending: Promise<unknown> = Promise.resolve();
export const settling = (work: Promise<unknown>) => void (pending = work.catch(() => {}));
/** Дождаться, пока правки из редактора окажутся в файлах на столе */
export const whenSettled = () => pending;
/** Что стол должен знать о правках. Редактор загружается позже и сам вписывает сюда свои ответы. */
export const editing = {
  /** Дописать правки в файлы на столе */
  settle: (): Promise<unknown> => pending,
  /** Есть ли у файла правки, которых на столе ещё нет */
  has: (_id: string): boolean => false,
  /** Файл поменяли в другой вкладке */
  changed: (_id: string): void => {},
};

/* ---------- Изменение набора ---------- */

const lasts = (f: DeskFile) => useSettings.getState().remember && f.bytes.length < 150e6;
async function store(f: DeskFile): Promise<void> {
  if (!lasts(f)) return;
  const { id, name, bytes, added, path, handle, disk, healed } = f;
  const put = (place?: FileSystemFileHandle) => quietly((d) => d.put('files', { id, name, bytes, added, path, handle: place, disk, healed }));
  // Не всякий браузер согласен хранить место на диске. Сам файл сохранится и без него.
  if (!(await put(handle)) && handle) await put();
  tell('files', id);
  stay();
}
/** Вернётся ли всё на стол, если страницу перезагрузить */
export const deskLasts = () => useDesk.getState().files.every(lasts);

let storing: Promise<void> = Promise.resolve();
/** Дождаться, пока новые файлы сохранятся */
export const whenStored = () => storing;

type Given = Spot & { id?: string; name: string; bytes: Uint8Array; password?: string };

/** Положено на стол при этой странице: в хранилище о таком файле нет ничего, чего не было бы здесь */
const fresh = new Set<string>();
export const isFresh = (id: string) => fresh.has(id);

/** Положить на стол. Возвращает новые файлы в том же порядке. */
export function addBytes(list: Given[], pick = true): DeskFile[] {
  const now = Date.now();
  const added = list.map((x, i): DeskFile => ({ id: x.id ?? uid(), name: x.name, bytes: x.bytes, kind: kindOf(x.name, x.bytes), added: now + i, path: x.path, handle: x.handle, password: x.password, disk: hasPlace(x) ? markOf(x.bytes) : undefined }));
  for (const f of added) fresh.add(f.id);
  useDesk.setState((s) => ({ files: [...s.files, ...added], picked: pick && s.picked.length ? [...s.picked, ...added.map((f) => f.id)] : s.picked }));
  added.forEach((f, i) => void examine(f, i));
  storing = Promise.all([storing, ...added.map(store)]).then(() => {});
  void noticeRequests(added);
  const zips = added.filter((f) => extOf(f.name) === 'zip');
  if (zips.length) {
    toast(zips.length === 1 ? t`«${zips[0].name}» это архив. Инструменты работают с файлами, которые лежат внутри.` : t`Архивов: ${zips.length}. Инструменты работают с файлами, которые лежат внутри.`, {
      action: { label: t('Распаковать'), run: () => zips.forEach((f) => void unpack(f.id)) },
    });
  }
  return added;
}

/** Прислали файл, в котором ждут подписи, или вернулись подписанные копии: подсказываем, что делать дальше */
async function noticeRequests(added: DeskFile[]): Promise<void> {
  const asks = (f: DeskFile) => f.kind === 'pdf' && hasRequest(f.bytes);
  if (!added.some(asks) || /^#\/?t\/(ask|sign|gather)-/.test(location.hash)) return;
  const all = await Promise.all(useDesk.getState().files.filter(asks).map(async (f) => ({ f, req: await call('readRequest', [toPdfFile(f)]).catch(() => null) })));
  const { f, req } = all.findLast((x) => x.req && added.includes(x.f)) ?? {};
  if (!f || !req) return;
  const left = waiting(req);
  const copies = all.filter((x) => x.req?.id === req.id && x.req.answers.length);
  const next = (ids: string[], tool: string) => () => { pickOnly(ids); go(`/t/${tool}`); };
  if (!left.length) return;
  if (copies.length > 1) toast(t`Подписанных копий «${req.title}»: ${copies.length}. Подписи из них можно собрать в один файл.`, { ms: 15_000, action: { label: t('Собрать подписи'), run: next(copies.map((x) => x.f.id), 'gather-signatures') } });
  else toast(t`В «${f.name}» ждут подписи: ${left.map((p) => p.name).join(', ')}.`, { ms: 15_000, action: { label: t('Подписать'), run: next([f.id], 'sign-request') } });
}

/** Содержимое архива ложится на стол отдельными файлами, сам он остаётся на месте */
export async function unpack(id: string): Promise<void> {
  const f = fileById(id);
  if (!f) return;
  try {
    const got = await call('unpack', [toPdfFile(f)]);
    addOutputs(got);
    const bad = got.filter((x) => x.warn);
    toast(t`Из «${f.name}» достали файлов: ${got.length}.${bad.length ? t` Повреждены: ${bad.slice(0, 3).map((x) => `${quoted(x.name)} (${x.warn})`).join(', ')}${bad.length > 3 ? t` и ещё ${bad.length - 3}` : ''}.` : ''}`, { ms: bad.length ? 15_000 : undefined });
  } catch (e) {
    toastError(e);
  }
}

/** Тот же файл с диска, который уже лежит на столе */
async function twin(x: Given): Promise<DeskFile | undefined> {
  for (const f of useDesk.getState().files) if (x.path ? f.path === x.path : x.handle && (await f.handle?.isSameEntry(x.handle).catch(() => false))) return f;
}

/**
 * Документ открывают, чтобы смотреть. Если он уже на столе, вторая копия ни к чему: показываем ту, что есть, вместе с правками.
 * Файл с тех пор поменяли в другой программе — берём новое содержимое, а если правки есть и здесь, кладём рядом.
 */
export async function openOnce(list: Given[]): Promise<DeskFile[]> {
  await editing.settle();
  const out: string[] = [];
  for (const x of list) {
    const old = await twin(x);
    const mark = markOf(x.bytes);
    if (old && old.disk !== mark && markOf(old.bytes) === old.disk) updateFile(old.id, { bytes: x.bytes, password: x.password ?? '', disk: mark });
    out.push(old && fileById(old.id)?.disk === mark ? old.id : addBytes([x])[0].id);
  }
  return out.map(fileById).filter((f) => !!f);
}

/** Прочитать и положить на стол. once — открыть для просмотра: см. openOnce */
export async function addFiles(files: Iterable<File | Brought>, { pick = true, once = false } = {}): Promise<DeskFile[]> {
  const list = [...files].map((f): Brought => (f instanceof File ? { file: f } : f));
  if (!list.length) return [];
  useDesk.setState((s) => ({ loading: s.loading + list.length }));
  try {
    const read = (await readFiles(list.map((x) => x.file))).map(({ file, name, bytes }) => ({ name, bytes, path: desktop?.pathOf(file) || undefined, handle: list.find((x) => x.file === file)?.handle }));
    return once ? await openOnce(read) : addBytes(read, pick);
  } catch (e) {
    toastError(e);
    return [];
  } finally {
    useDesk.setState((s) => ({ loading: s.loading - list.length }));
  }
}

/** Принять то, что бросили в окно или вставили из буфера: файлы и целые папки. Вызывать прямо из события. */
export async function addDropped(data: DataTransfer, once = false): Promise<DeskFile[]> {
  const drop = brought(data);
  useDesk.setState((s) => ({ loading: s.loading + 1 }));
  try {
    const { list, folders, cut } = await drop;
    if (cut) toast(t`Файлов слишком много. Взяты первые ${list.length}, остальные положите отдельно.`, { ms: 12_000 });
    else if (folders && !list.length) toast(t('В папке нет файлов, которые открывает Listo.'));
    return await addFiles(list, { once });
  } catch (e) {
    toast(t`Не удалось прочитать папку. ${(e as Error).message}`, { kind: 'bad' });
    return [];
  } finally {
    useDesk.setState((s) => ({ loading: s.loading - 1 }));
  }
}

const fromDisk = (f: DiskFile): Given => ({ name: f.name, bytes: new Uint8Array(f.bytes), path: f.path });
export const addDisk = (list: DiskFile[]) => addBytes(list.map(fromDisk));
export const openDisk = (list: DiskFile[]) => openOnce(list.map(fromDisk));
/** Готовое кладём рядом с исходным: если имя занято, новый файл получает номер */
export const addOutputs = (list: OutFile[]) => addBytes(uniqueNames(list.map((f) => ({ name: f.name, bytes: f.bytes })), useDesk.getState().files.map((f) => f.name)));

export function removeFiles(ids: string[]): void {
  const was = useDesk.getState().files;
  const gone = was.filter((f) => ids.includes(f.id));
  if (!gone.length) return;
  useDesk.setState((s) => ({ files: s.files.filter((f) => !ids.includes(f.id)), picked: s.picked.filter((x) => !ids.includes(x)) }));
  for (const f of gone) {
    dropView(f.id);
    void quietly((d) => d.delete('files', f.id)).then(() => tell('files', f.id));
  }
  toast(gone.length === 1 ? t`«${gone[0].name}» убран со стола` : t`Со стола убрано файлов: ${gone.length}`, {
    action: {
      label: t('Вернуть'),
      run: () => {
        // Каждый возвращается на своё место, а положенное позже остаётся в конце
        const at = (f: DeskFile) => { const i = was.findIndex((x) => x.id === f.id); return i < 0 ? was.length : i; };
        useDesk.setState((s) => ({ files: [...s.files, ...gone].sort((a, b) => at(a) - at(b)) }));
        gone.forEach((f) => void store(f));
      },
    },
  });
}

export function updateFile(id: string, p: Spot & { bytes?: Uint8Array; name?: string; password?: string; disk?: string }): void {
  // Снимок из HEIC стал JPG: писать его поверх прежнего файла уже нельзя
  const other = p.name && !hasPlace(p) && extOf(p.name) !== extOf(fileById(id)?.name ?? '');
  patch(id, other ? { ...p, path: undefined, handle: undefined, disk: undefined } : p);
  const f = fileById(id);
  if (!f) return;
  if (p.bytes || p.password !== undefined) void examine(f);
  if (p.bytes || p.name || p.disk) void store(f);
}

/** Порядок листов на столе. В нём же файлы склеиваются, поэтому «Скан 2» идёт раньше, чем «Скан 10». */
export function sortFiles(by: 'name' | 'back' | 'added'): void {
  const names = new Intl.Collator(lang(), { numeric: true, sensitivity: 'base' });
  const way = by === 'back' ? -1 : 1;
  useDesk.setState((s) => ({ files: [...s.files].sort((a, b) => (by === 'added' ? 0 : way * names.compare(a.name, b.name)) || a.added - b.added) }));
  keepOrder();
}

export function moveFile(id: string, before: string | null): void {
  useDesk.setState((s) => {
    const f = s.files.find((x) => x.id === id);
    if (!f || id === before) return s;
    const rest = s.files.filter((x) => x.id !== id);
    const at = before ? rest.findIndex((x) => x.id === before) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, f);
    return { files: rest };
  });
  keepOrder();
}

/** Порядок, который навёл человек, тоже переживает перезагрузку */
function keepOrder(): void {
  // Пока прежние файлы не вернулись, порядок без них записывать рано
  if (useSettings.getState().remember) void back.then(() => quietly((d) => d.put('kv', useDesk.getState().files.map((f) => f.id), 'order')));
}

export const togglePick = (id: string) => useDesk.setState((s) => ({ picked: s.picked.includes(id) ? s.picked.filter((x) => x !== id) : [...s.picked, id] }));
export const pickOnly = (ids: string[]) => useDesk.setState({ picked: ids });

/** Без этого ответа хранилища не обойтись, поэтому ждём сколько нужно. Если оно замолчало, говорим, что делать. */
export async function insist<T>(answer: Promise<T>): Promise<T> {
  const late = setTimeout(async () => {
    if (!desktop && !(await awake())) toast(t('Хранилище браузера не отвечает. Скорее всего, его держит другая вкладка с Listo. Закройте её, и всё, что вы сохранили раньше, появится.'), { kind: 'bad', ms: 20_000 });
  }, 7000);
  return answer.finally(() => clearTimeout(late));
}

/** Исполнится, когда на столе снова будет всё, что лежало в прошлый раз */
const back = new Promise<void>((ok) => { useDesk.subscribe((s) => { if (s.ready) ok(); }); });
/** Дождаться файлов с прошлого раза. Хранилище молчит — не ждать: они лягут на стол, когда оно ответит. */
export const whenBack = async (): Promise<void> => { if (!useDesk.getState().ready && (await awake())) await back; };

/** Вернуть на стол то, что лежало в прошлый раз */
export async function restoreDesk(): Promise<void> {
  if (useSettings.getState().remember) {
    const saved = (await quietly((d) => d.getAll('files'))) ?? [];
    const order = ((await quietly((d) => d.get('kv', 'order'))) ?? []) as string[];
    // Положенные позже в списке не упомянуты и идут в конце
    const at = (f: { id: string }) => (order.includes(f.id) ? order.indexOf(f.id) : order.length);
    const files = saved.sort((a, b) => at(a) - at(b) || a.added - b.added).map((x): DeskFile => ({ ...x, kind: kindOf(x.name, x.bytes) }));
    useDesk.setState((s) => ({ files: [...files.filter((f) => !s.files.some((x) => x.id === f.id)), ...s.files] }));
    files.forEach((f, i) => void examine(f, i));
  }
  useDesk.setState({ ready: true });
}

export async function forgetFiles(): Promise<void> {
  await quietly(async (d) => {
    await d.clear('files');
    // Черновики правок и место, где остановились, тоже говорят о файлах
    for (const k of await d.getAllKeys('kv')) if (/^(edit:|(places|order)$)/.test(k)) await d.delete('kv', k);
  });
}

/** Другая вкладка положила, поменяла или убрала файлы */
hear('files', async (ids) => {
  if (!useSettings.getState().remember) return;
  for (const id of ids) {
    const got = await quietly(async (d) => ({ file: await d.get('files', id) }));
    if (!got) continue;
    const { file } = got;
    const mine = fileById(id);
    const other = !!mine && !!file && markOf(mine.bytes) !== markOf(file.bytes);
    // Здесь есть правки, которых в хранилище ещё нет: они важнее
    if (editing.has(id)) {
      if (other) toast(t`«${mine!.name}» изменили и в другой вкладке. Здесь остались ваши правки.`);
      continue;
    }
    if (!file) {
      if (!mine) continue;
      dropView(id);
      useDesk.setState((s) => ({ files: s.files.filter((f) => f.id !== id), picked: s.picked.filter((x) => x !== id) }));
    } else if (!mine) {
      const f: DeskFile = { ...file, kind: kindOf(file.name, file.bytes) };
      useDesk.setState((s) => ({ files: [...s.files, f] }));
      void examine(f);
    } else {
      patch(id, { ...file, ...(other ? { password: undefined } : { bytes: mine.bytes }) });
      if (!other) continue;
      void examine(fileById(id)!);
      editing.changed(id);
    }
  }
});

/** Диалог выбора файлов */
export function chooseFiles(accept = '', multiple = true): Promise<File[]> {
  return new Promise((ok) => {
    const i = document.createElement('input');
    Object.assign(i, { type: 'file', multiple, accept });
    i.style.display = 'none';
    i.onchange = () => {
      ok([...(i.files ?? [])]);
      i.remove();
    };
    i.oncancel = () => {
      ok([]);
      i.remove();
    };
    document.body.append(i);
    i.click();
  });
}

/** Выбрать файлы на диске. once — чтобы открыть, а не чтобы добавить на стол: см. openOnce */
export async function openDialog(accept?: string, once = false): Promise<DeskFile[]> {
  if (desktop && !accept) return (once ? openDisk : addDisk)(await desktop.openFiles());
  return addFiles((await pickFiles(accept)) ?? (await chooseFiles(accept)), { once });
}
