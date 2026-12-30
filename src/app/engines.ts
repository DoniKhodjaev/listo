/** Открытые проекты, на которых всё держится. Список виден в настройках, на сайте и в документации. */
import { texts } from '@/i18n';

export interface Engine {
  name: string;
  what: string;
  license: string;
  url: string;
}

export const ENGINES: Engine[] = texts([
  { name: 'PDFium', what: 'показывает страницы, находит и стирает текст', license: 'BSD, Apache 2.0', url: 'https://pdfium.googlesource.com/pdfium/' },
  { name: 'pdf-lib', what: 'меняет страницы, вставляет вырезки и поля', license: 'MIT', url: 'https://github.com/cantoo-scribe/pdf-lib' },
  { name: 'qpdf', what: 'собирает и чинит файлы, ставит и снимает пароли', license: 'Apache 2.0', url: 'https://github.com/qpdf/qpdf' },
  { name: 'Tesseract', what: 'распознаёт текст на сканах', license: 'Apache 2.0', url: 'https://github.com/tesseract-ocr/tesseract' },
  { name: 'PP-OCR', what: 'находит строки и читает трудные сканы', license: 'Apache 2.0', url: 'https://github.com/PaddlePaddle/PaddleOCR' },
  { name: 'ONNX Runtime', what: 'запускает модели PP-OCR', license: 'MIT', url: 'https://github.com/microsoft/onnxruntime' },
  { name: 'Bergamot', what: 'переводит на другие языки, словари сделала Mozilla', license: 'MPL 2.0', url: 'https://github.com/browsermt/bergamot-translator' },
  { name: 'LibreOffice', what: 'открывает Word, Excel и PowerPoint', license: 'MPL 2.0', url: 'https://www.libreoffice.org/' },
  { name: 'docx и PptxGenJS', what: 'записывают Word и PowerPoint', license: 'MIT', url: 'https://github.com/dolanmiu/docx' },
  { name: 'Forge и PKI.js', what: 'подписывают сертификатом и проверяют подписи', license: 'BSD', url: 'https://github.com/PeculiarVentures/PKI.js' },
  { name: 'bwip-js', what: 'рисует QR и штрихкоды', license: 'MIT', url: 'https://github.com/metafloor/bwip-js' },
  { name: 'libheif', what: 'открывает фото с iPhone', license: 'LGPL 3.0', url: 'https://github.com/strukturag/libheif' },
  { name: 'MozJPEG', what: 'сжимает фотографии', license: 'BSD', url: 'https://github.com/mozilla/mozjpeg' },
  { name: 'React и Vite', what: 'собирают сам интерфейс', license: 'MIT', url: 'https://react.dev/' },
]);
