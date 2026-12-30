# Third-party projects inside Listo

`node scripts/licenses.mjs` builds this file. The full license texts are in `public/licenses.txt` after a build and open from the settings of the app.

## Engines, fonts and icons

| Project | License | Where it works |
| --- | --- | --- |
| [PDFium](https://pdfium.googlesource.com/pdfium/) | BSD-3-Clause, Apache-2.0 | inside @embedpdf/pdfium |
| [qpdf](https://github.com/qpdf/qpdf) | Apache-2.0 | inside @neslinesli93/qpdf-wasm |
| [MozJPEG](https://github.com/mozilla/mozjpeg) | IJG, BSD-3-Clause, Zlib | inside @jsquash/jpeg |
| [libwebp](https://chromium.googlesource.com/webm/libwebp) | BSD-3-Clause | inside @jsquash/webp |
| [Tesseract OCR and its language data](https://github.com/tesseract-ocr/tesseract) | Apache-2.0 | inside tesseract.js-core and @tesseract.js-data |
| [PP-OCR models](https://github.com/PaddlePaddle/PaddleOCR) | Apache-2.0 | exact copies from refs/dict of this repository, as separate files |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | MIT | inside onnxruntime-web, as a separate file |
| [Bergamot](https://github.com/browsermt/bergamot-translator) | MPL-2.0 | inside @anylang/bergamot-wasm, as a separate file |
| [Firefox translation models](https://github.com/mozilla/translations) | MPL-2.0 | not included, downloaded by the user from @langle/mt-* and from refs/dict of this repository |
| [LibreOffice](https://www.libreoffice.org/about-us/source-code/) | MPL-2.0 | inside @bentopdf/libreoffice-wasm, as separate files |
| [libheif](https://github.com/strukturag/libheif) | LGPL-3.0 | inside heic-to, as a separate file that can be replaced |
| [Phosphor Icons](https://github.com/phosphor-icons/core) | MIT | icons on buttons |
| [Inter](https://github.com/rsms/inter) | OFL-1.1 | interface font |
| [Liberation Sans, Serif, Mono](https://github.com/liberationfonts/liberation-fonts) | OFL-1.1 | document fonts |
| [PT Sans, PT Serif](https://www.paratype.ru/) | OFL-1.1 | document fonts |
| [DejaVu Sans](https://dejavu-fonts.github.io/) | Bitstream Vera, public domain | rare characters |
| [Bad Script, Great Vibes, Marck Script, Neucha, Pacifico](https://fonts.google.com/) | OFL-1.1 | handwritten signatures |

LibreOffice, Bergamot (MPL 2.0) and libheif (LGPL 3.0) are used unchanged as separate files, their source code is open at the links above. The desktop app is built on [Electron](https://github.com/electron/electron) (MIT), and the licenses of Electron and Chromium are next to it.

## npm packages

| Package | Version | License |
| --- | --- | --- |
| [@anylang/bergamot-wasm](https://github.com/translate-tools/core) | 1.0.0 | MPL-2.0 |
| @bentopdf/libreoffice-wasm | 2.3.1 | MPL-2.0 |
| [@cantoo/fontkit](https://github.com/cantoo-scribe/fontkit) | 2.0.12 | MIT |
| [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) | 2.11.1 | MIT |
| [@embedpdf/pdfium](https://github.com/embedpdf/embed-pdf-viewer) | 2.15.1 | MIT |
| [@jsquash/jpeg](https://github.com/jamsinclair/jSquash) | 1.6.0 | Apache-2.0 |
| [@jsquash/webp](https://github.com/jamsinclair/jSquash) | 1.5.0 | Apache-2.0 |
| [@neslinesli93/qpdf-wasm](https://github.com/neslinesli93/qpdf-wasm) | 0.3.1 | ISC |
| [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) | 2.5.0 | MIT |
| [@noble/hashes](https://github.com/paulmillr/noble-hashes) | 2.5.1 | MIT |
| [@peculiar/utils](https://github.com/PeculiarVentures/pvtsutils) | 4.1.2 | MIT |
| [@protobufjs/aspromise](https://github.com/dcodeIO/protobuf.js) | 1.1.2 | BSD-3-Clause |
| [@protobufjs/base64](https://github.com/dcodeIO/protobuf.js) | 1.1.2 | BSD-3-Clause |
| [@protobufjs/codegen](https://github.com/dcodeIO/protobuf.js) | 2.0.5 | BSD-3-Clause |
| [@protobufjs/eventemitter](https://github.com/dcodeIO/protobuf.js) | 1.1.1 | BSD-3-Clause |
| [@protobufjs/fetch](https://github.com/dcodeIO/protobuf.js) | 1.1.1 | BSD-3-Clause |
| [@protobufjs/float](https://github.com/dcodeIO/protobuf.js) | 1.0.2 | BSD-3-Clause |
| [@protobufjs/path](https://github.com/dcodeIO/protobuf.js) | 1.1.2 | BSD-3-Clause |
| [@protobufjs/pool](https://github.com/dcodeIO/protobuf.js) | 1.1.0 | BSD-3-Clause |
| [@protobufjs/utf8](https://github.com/protobufjs/protobuf.js) | 1.1.2 | BSD-3-Clause |
| [@tesseract.js-data/eng](https://github.com/naptha/tessdata) | 1.0.0 | MIT |
| [@tesseract.js-data/rus](https://github.com/naptha/tessdata) | 1.0.0 | MIT |
| [asn1js](https://github.com/PeculiarVentures/ASN1.js) | 4.1.0 | BSD-3-Clause |
| [base64-js](https://github.com/beatgammit/base64-js) | 1.5.1 | MIT |
| [bmp-js](https://github.com/shaozilee/bmp-js) | 0.1.0 | MIT |
| [brotli](https://github.com/devongovett/brotli.js) | 1.3.3 | MIT |
| [bwip-js](https://github.com/metafloor/bwip-js) | 4.11.4 | MIT |
| [bytestreamjs](https://github.com/PeculiarVentures/ByteStream.js) | 3.0.0 | BSD-3-Clause |
| [core-util-is](https://github.com/isaacs/core-util-is) | 1.0.3 | MIT |
| [culori](https://github.com/Evercoder/culori) | 4.0.2 | MIT |
| [dfa](https://github.com/devongovett/dfa) | 1.2.0 | MIT |
| [diff](https://github.com/kpdecker/jsdiff) | 10.0.1 | BSD-3-Clause |
| [docx](https://github.com/dolanmiu/docx) | 9.20.0 | MIT |
| [dompurify](https://github.com/cure53/DOMPurify) | 3.5.2 | (MPL-2.0 OR Apache-2.0) |
| [fflate](https://github.com/101arrowz/fflate) | 0.8.4 | MIT |
| [flatbuffers](https://github.com/google/flatbuffers) | 25.9.23 | Apache-2.0 |
| [guid-typescript](https://github.com/NicolasDeveloper/guid-typescript) | 1.0.9 | ISC |
| [heic-to](https://github.com/hoppergee/heic-to) | 1.6.7 | LGPL-3.0 |
| [html-entities](https://github.com/mdevils/html-entities) | 2.6.1 | MIT |
| [idb](https://github.com/jakearchibald/idb) | 8.0.4 | ISC |
| [idb-keyval](https://github.com/jakearchibald/idb-keyval) | 6.3.0 | Apache-2.0 |
| [immediate](https://github.com/calvinmetcalf/immediate) | 3.0.6 | MIT |
| [inherits](https://github.com/isaacs/inherits) | 2.0.4 | ISC |
| [is-url](https://github.com/segmentio/is-url) | 1.2.4 | MIT |
| [isarray](https://github.com/juliangruber/isarray) | 1.0.0 | MIT |
| [jszip](https://github.com/Stuk/jszip) | 3.10.2 | (MIT OR GPL-3.0-or-later) |
| [lie](https://github.com/calvinmetcalf/lie) | 3.3.0 | MIT |
| [long](https://github.com/dcodeIO/long.js) | 5.3.2 | Apache-2.0 |
| [marked](https://github.com/markedjs/marked) | 18.4.4 | MIT |
| [nanoid](https://github.com/ai/nanoid) | 6.0.2 | MIT |
| [node-forge](https://github.com/digitalbazaar/forge) | 1.4.5 | (BSD-3-Clause OR GPL-2.0) |
| [node-html-better-parser](https://github.com/Sharcoux/node-html-parser) | 1.5.9 | MIT |
| [onnxruntime-common](https://github.com/Microsoft/onnxruntime) | 1.31.1 | MIT |
| [onnxruntime-web](https://github.com/Microsoft/onnxruntime) | 1.31.1 | MIT |
| [pako](https://github.com/nodeca/pako) | 1.0.11 | (MIT AND Zlib) |
| [perfect-freehand](https://github.com/steveruizok/perfect-freehand) | 1.2.3 | MIT |
| [pkijs](https://github.com/PeculiarVentures/PKI.js) | 4.0.1 | BSD-3-Clause |
| [platform](https://github.com/bestiejs/platform.js) | 1.3.6 | MIT |
| [postal-mime](https://github.com/postalsys/postal-mime) | 4.3.0 | MIT-0 |
| [pptxgenjs](https://github.com/gitbrent/PptxGenJS) | 4.0.1 | MIT |
| [process-nextick-args](https://github.com/calvinmetcalf/process-nextick-args) | 2.0.1 | MIT |
| [protobufjs](https://github.com/protobufjs/protobuf.js) | 7.6.6 | BSD-3-Clause |
| [pvutils](https://github.com/PeculiarVentures/pvutils) | 2.0.0 | MIT |
| [queue](https://github.com/jessetane/queue) | 6.0.2 | MIT |
| [react](https://github.com/react/react) | 19.3.1 | MIT |
| [react-dom](https://github.com/react/react) | 19.3.1 | MIT |
| [readable-stream](https://github.com/nodejs/readable-stream) | 2.3.8 | MIT |
| [regenerator-runtime](https://github.com/facebook/regenerator/tree/main/packages/runtime) | 0.13.11 | MIT |
| [restructure](https://github.com/devongovett/restructure) | 3.0.2 | MIT |
| [safe-buffer](https://github.com/feross/safe-buffer) | 5.1.2 | MIT |
| [scheduler](https://github.com/react/react) | 0.28.0 | MIT |
| [setimmediate](https://github.com/YuzuJS/setImmediate) | 1.0.5 | MIT |
| [string_decoder](https://github.com/nodejs/string_decoder) | 1.1.1 | MIT |
| [tesseract.js](https://github.com/naptha/tesseract.js) | 7.0.0 | Apache-2.0 |
| [tesseract.js-core](https://github.com/naptha/tesseract.js-core) | 7.0.0 | Apache-2.0 |
| [tslib](https://github.com/Microsoft/tslib) | 2.9.1 | 0BSD |
| [utif2](https://github.com/photopea/UTIF.js) | 4.1.0 | MIT |
| [util-deprecate](https://github.com/TooTallNate/util-deprecate) | 1.0.2 | MIT |
| [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) | 1.10.1 | Apache-2.0 |
| [zlibjs](https://github.com/imaya/zlib.js) | 0.3.1 | MIT |
| [zustand](https://github.com/pmndrs/zustand) | 5.1.1 | MIT |
