import { ASCENT, DESCENT, FONT_FAMILIES } from '@/core/fonts';

/**
 * Шрифты, которыми пишем в PDF, доступны и на экране: то, что видно в редакторе, попадёт в файл.
 * Высота строки задана явно, чтобы браузер и движок ставили буквы на одно место.
 */
export function pdfFontFaces(base = new URL('./', document.baseURI).href): string {
  const face = (css: string, file: string, bold: boolean, italic: boolean) =>
    `@font-face{font-family:'${css}';src:url('${base}fonts/pdf/${file}') format('truetype');font-weight:${bold ? 700 : 400};font-style:${italic ? 'italic' : 'normal'};font-display:block;ascent-override:${ASCENT * 100}%;descent-override:${DESCENT * 100}%;line-gap-override:0%}`;
  return FONT_FAMILIES.flatMap((f) => [
    face(f.css, f.files.regular, false, false),
    f.files.bold && face(f.css, f.files.bold, true, false),
    f.files.italic && face(f.css, f.files.italic, false, true),
    f.files.boldItalic && face(f.css, f.files.boldItalic, true, true),
  ]).filter(Boolean).join('\n');
}

let ready = false;

export function usePdfFonts(): void {
  if (ready) return;
  ready = true;
  const s = document.createElement('style');
  s.textContent = pdfFontFaces();
  document.head.append(s);
}
