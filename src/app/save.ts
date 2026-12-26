import { zip, type Zippable } from 'fflate';
import type { OutFile } from '@/core/env';
import { t } from '@/i18n';
import { fileById, updateFile } from './desk';
import { desktop } from './desktop';
import { isChanged, markOf, mayWrite, writePlace } from './disk';
import { canPickFolder, choosePlace, placeName, writeTo } from './folders';
import { uniqueNames } from './names';
import { toast, toastError } from './toast';

export function download(name: string, bytes: Uint8Array | Blob, mime = 'application/octet-stream'): void {
  const url = URL.createObjectURL(bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function saveFile(f: OutFile): Promise<void> {
  if (!desktop) {
    download(f.name, f.bytes, f.mime);
    return;
  }
  const path = await desktop.saveAs(f.name, f.bytes);
  if (path) saved(t`Сохранено: ${path}`, path);
}

interface Over {
  /** Собрать документ. Без этого на диск уйдёт то, что лежит на столе. */
  make?(): Promise<Uint8Array>;
  done?(bytes: Uint8Array): void;
}

/** Записать поверх файла на диске, откуда он пришёл */
export async function saveOver(id: string, o: Over = {}, force = false): Promise<void> {
  const f = fileById(id);
  if (!f) return;
  const make = o.make ?? (async () => f.bytes);
  if (!(await mayWrite(f))) {
    const copy = async () => download(f.name, await make(), f.kind === 'pdf' ? 'application/pdf' : undefined);
    return toast(t('Браузер не разрешил изменить файл на диске.'), { kind: 'bad', action: { label: t('Скачать копию'), run: () => void copy().catch(toastError) } });
  }
  if (!force && (await isChanged(f))) {
    return toast(t`«${f.name}» на диске изменила другая программа. Чтобы не потерять те правки, сохраните документ под другим именем.`, { kind: 'bad', ms: 15_000, action: { label: t('Записать поверх'), run: () => void saveOver(id, o, true).catch(toastError) } });
  }
  const bytes = await make();
  const where = await writePlace(f, bytes);
  if (o.done) o.done(bytes);
  else updateFile(id, { disk: markOf(bytes) });
  toast(t`Сохранено: ${where}`, { kind: 'good' });
}

const saved = (text: string, path: string) => toast(text, { kind: 'good', action: { label: t('Показать в папке'), run: () => desktop?.reveal(path) } });

export function zipFiles(files: OutFile[]): Promise<Uint8Array> {
  const tree: Zippable = {};
  // Картинки и PDF уже сжаты: второй раз не жмём, так быстрее
  for (const f of uniqueNames(files)) tree[f.name] = [f.bytes, { level: /\.(pdf|jpe?g|png|webp|docx|xlsx|pptx|epub|cbz|zip)$/i.test(f.name) ? 0 : 6 }];
  return new Promise((ok, no) => zip(tree, (e, d) => (e ? no(e) : ok(d))));
}

export async function saveAll(files: OutFile[], zipName: string): Promise<void> {
  if (files.length === 1) return saveFile(files[0]);
  if (desktop) return saveToFolder(files);
  download(zipName, await zipFiles(files), 'application/zip');
}

export { canPickFolder };

export async function saveToFolder(files: OutFile[]): Promise<void> {
  const place = await choosePlace(true);
  if (!place) return;
  const paths = await writeTo(place, uniqueNames(files));
  if (desktop) saved(t`Файлов сохранено: ${paths.length}`, paths[0]);
  else toast(t`Файлов сохранено в папку «${placeName(place)}»: ${paths.length}`, { kind: 'good' });
}
