import { zip, type Zippable } from 'fflate';
import type { OutFile } from '@/core/env';
import { t } from '@/i18n';
import { desktop } from './desktop';
import { canPickFolder, choosePlace, placeName, writeTo } from './folders';
import { uniqueNames } from './names';
import { toast } from './toast';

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
