import { sniffImage } from './light';

export type FileKind = 'pdf' | 'image' | 'office' | 'text' | 'data' | 'other';

const EXT: Record<string, FileKind> = {};
const put = (kind: FileKind, list: string) => list.split(' ').forEach((e) => (EXT[e] = kind));
put('pdf', 'pdf');
put('image', 'jpg jpeg jfif png webp gif bmp tif tiff heic heif avif svg cbz');
put('office', 'doc docx docm dot dotx rtf odt ott xls xlsx xlsm xlsb ods ots ppt pptx pptm pps ppsx odp otp odg vsd vsdx pub wpd');
put('text', 'txt md markdown html htm xhtml mhtml eml epub fb2 log');
put('data', 'csv tsv json xml fdf xfdf pfx p12 ttf otf');

/** Книги FB2 принято раздавать сжатыми, и zip в конце имени ничего не меняет */
export const extOf = (name: string) => (/\.(fb2)\.zip$/i.exec(name)?.[1] ?? /\.([^.]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/** Что за файл: сначала по содержимому, потом по расширению */
export function kindOf(name: string, bytes?: Uint8Array): FileKind {
  if (bytes && bytes.length > 4) {
    // Заголовок PDF по стандарту может стоять не с первого байта
    const head = String.fromCharCode(...bytes.subarray(0, 1024));
    if (head.includes('%PDF-')) return 'pdf';
    if (EXT[extOf(name)] !== 'text' && sniffImage(bytes)) return 'image';
  }
  return EXT[extOf(name)] ?? 'other';
}
