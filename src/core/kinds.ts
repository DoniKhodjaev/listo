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

const OPEN = 'application/vnd.openxmlformats-officedocument.';
const MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', xml: 'text/xml', json: 'application/json', zip: 'application/zip', epub: 'application/epub+zip',
  docx: `${OPEN}wordprocessingml.document`, xlsx: `${OPEN}spreadsheetml.sheet`, pptx: `${OPEN}presentationml.presentation`,
};
/** Как тип файла зовут браузер и другие программы */
export const mimeOf = (name: string): string => MIME[extOf(name)] ?? 'application/octet-stream';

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
