import { quoted, t } from '@/i18n';
import { toast } from './toast';

const few = (list: { name: string }[]) => `${list.slice(0, 3).map((x) => quoted(x.name)).join(', ')}${list.length > 3 ? t` и ещё ${list.length - 3}` : ''}`;

/** Прочитать то, что выбрали или принесли. Один файл не читается — остальные всё равно пригодятся, а о нём говорим: молча пропавшее ищут долго. */
export async function readFiles(files: Iterable<File>): Promise<{ file: File; name: string; bytes: Uint8Array }[]> {
  const all = await Promise.all([...files].map(async (file) => ({ file, name: file.name, bytes: await file.arrayBuffer().then((b) => new Uint8Array(b), (e: unknown) => void console.warn(file.name, e)) })));
  const lost = all.filter((x) => !x.bytes);
  const blank = all.filter((x) => x.bytes?.length === 0);
  if (lost.length) toast(t`Не удалось прочитать: ${few(lost)}. Проверьте, что файл на месте, скачан из облака и не занят другой программой.`, { kind: 'bad', ms: 12_000 });
  if (blank.length) toast(t`Открывать нечего, размер 0 байт: ${few(blank)}`, { kind: 'bad' });
  return all.flatMap(({ file, name, bytes }) => (bytes?.length ? [{ file, name, bytes }] : []));
}
