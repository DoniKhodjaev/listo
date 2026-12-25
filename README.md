# Listo

[Русский](README.ru.md)

A free, open source app for PDF: 95 tools, an editor, signatures and stamps, text recognition and translation. It runs in the browser and on Windows, in English and in Russian, with a light and a dark theme. Your documents stay on your computer.

[Open Listo in the browser](https://donikhodjaev.github.io/listo/) or [download it for Windows](../../releases/latest).

<picture><source media="(prefers-color-scheme: dark)" srcset="src/landing/img/en/editor-dark.webp"><img alt="Editor: a signed agreement and a delivery note side by side, a stamp is being placed on the note" src="src/landing/img/en/editor-light.webp"></picture>

*Listo* is Spanish for “ready”. Before version 1.1 the app was called Ottisk. Listo installs in its place and keeps the files and settings.

## What it does

| Area | What’s inside |
| --- | --- |
| Editor | Rewrite text on the page, add a signature or a stamp with 16 blend modes, cut a piece out of one file and place it in another, black out data, fill in forms |
| Pages | Merge, split, rotate, move pages between documents, make a booklet or a poster |
| Scans | Recognize text in 50 languages, straighten the page, remove shadows and blank pages, scan with a camera |
| Conversion | Word, Excel, PowerPoint, images, HTML, ebooks and emails to PDF. PDF to Word, Excel, PowerPoint, images, HTML, Markdown, EPUB and PDF/A |
| Translation and summary | Translate a document together with its layout, from 10 languages into 14. Get the main points, dates and amounts with page numbers. With a local Ollama model, ask questions about the text |
| Signatures | Sign by hand or with a certificate, ask others to sign by email, gather their copies into one file, verify a signature |
| Protection | Password, removal of phone, passport and card numbers, cleaning of hidden data |
| Forms | Turn the blanks of a document into fields, fill in a form for every row of a spreadsheet, gather the answers into one table |
| Images | Compress, resize, crop, rotate, convert, add a watermark, hide a face or a number |
| Many files | Tools take many files at once. A workflow takes them through all the steps and can watch a folder |

Full list with settings: [docs/FEATURES.md](docs/FEATURES.md).

| Desk with files | Workflow for a stack of files |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="src/landing/img/en/home-dark.webp"><img alt="Desk with sample files and the list of tools" src="src/landing/img/en/home-light.webp"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="src/landing/img/en/workflow-dark.webp"><img alt="A workflow of four steps: straighten the scan, remove blank pages, recognize text, compress" src="src/landing/img/en/workflow-light.webp"></picture> |

## Install on Windows

Download a file from [Releases](../../releases/latest):

- `Listo-Setup` installs the app, lets you choose the folder and adds Listo to the Start menu;
- `Listo-Portable` works without installation. Unpack the archive and run `Listo.exe`. Files and settings are kept next to it, in the `listo-data` folder, so you can carry the app on a USB drive.

The app has no paid publisher signature, so Windows shows “Windows protected your PC”. Choose “More info”, then “Run anyway”.

To open PDFs in Listo with a double click, right-click any PDF, choose “Open with”, “Choose another app”, select Listo and tick the box that makes it the default.

## Run in the browser

You need [Node.js](https://nodejs.org/) 22 or newer.

```sh
npm install
npm run dev
```

The app opens at `http://localhost:5173/app.html`, the page about it at `http://localhost:5173`.

## Publish the site

`npm run build` puts plain files into `dist`. Any hosting can serve them: no database and no server of your own are needed.

**GitHub Pages.** In the repository open Settings, Pages and choose Source: GitHub Actions. The site then updates after every change in the `main` branch.

**Vercel and Netlify.** Connect the repository, the output folder is `dist`. The headers are already described in [vercel.json](vercel.json) and [public/_headers](public/_headers).

**Cloudflare Pages** does not accept files over 25 MB, and LibreOffice takes 47 and 27 MB. Everything else works there.

**Your own server.** Serve the pages with the headers `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Word and Excel files need them. If you can’t change the headers, the app adds them itself, but then the site must be opened over HTTPS.

Signature requests sent from the Windows app contain a link to the site. A release build takes the address from GitHub Pages. If the site is hosted elsewhere, add its address as a repository variable named `SITE_URL`: Settings, Secrets and variables, Actions, Variables.

## Where your files are

In the browser, documents, the library of signatures and settings are kept in the browser’s own storage on this computer. The Windows app keeps them in `%APPDATA%\Listo`, the portable version next to itself. One button in Settings erases everything.

Listo goes online only in these cases:

- the browser loads the app the first time, and LibreOffice (74 MB) on the first conversion from Word, Excel or PowerPoint;
- you choose a new recognition language or a new pair of languages for translation. Language packs come from `cdn.jsdelivr.net`;
- you paste an address yourself: to open a file from a link or to save a web page as PDF.

Files between a phone and the Windows app travel over your Wi-Fi, encrypted and without a server in between. The optional language model runs in [Ollama](https://ollama.com/) on the same computer.

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | the app in the browser with live reload |
| `npm run desktop:dev` | the same in the window of the Windows app |
| `npm run desktop:build` | builds the installer and the archive into `release` |
| `npm run typecheck`, `npm test` | types and engine tests |
| `npm run test:e2e` | the app in the browser: editor, every tool, workflows. Needs Chrome |
| `npm run test:build` | the built site without the internet. Run `npm run build` first |
| `npm run test:desktop` | the Windows app. Run `npm run build` first |
| `npm run i18n -- --check` | finds interface texts without an English translation |
| `npm run features` | updates the lists of features in `docs` |

To release a new version, change `version` in `package.json` and push a tag with the same number, for example `v1.2.0`. GitHub builds the installer and the archive and puts them into Releases.

How everything works and how to add a tool: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Built from

| Project | What it does | License |
| --- | --- | --- |
| [PDFium](https://pdfium.googlesource.com/pdfium/) | renders pages, finds and erases text | BSD, Apache 2.0 |
| [pdf-lib](https://github.com/cantoo-scribe/pdf-lib) | edits pages, inserts cutouts and fields | MIT |
| [qpdf](https://github.com/qpdf/qpdf) | assembles and repairs files, adds and removes passwords | Apache 2.0 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | recognizes text in scans | Apache 2.0 |
| [Bergamot](https://github.com/browsermt/bergamot-translator) | translates between languages, with language packs by Mozilla | MPL 2.0 |
| [LibreOffice](https://www.libreoffice.org/) | opens Word, Excel and PowerPoint files | MPL 2.0 |
| [docx and PptxGenJS](https://github.com/dolanmiu/docx) | write Word and PowerPoint files | MIT |
| [Forge and PKI.js](https://github.com/PeculiarVentures/PKI.js) | sign with a certificate and verify signatures | BSD |
| [bwip-js](https://github.com/metafloor/bwip-js) | draws QR codes and barcodes | MIT |
| [libheif](https://github.com/strukturag/libheif) | opens iPhone photos | LGPL 3.0 |
| [MozJPEG](https://github.com/mozilla/mozjpeg) | compresses photos | BSD |
| [React and Vite](https://react.dev/) | build the interface itself | MIT |

Full list with versions: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## What it can’t do

- Sign with a token or a smart card. Digital signatures use a certificate file and RSA.
- Repeat the layout in Word exactly. Complex columns need fixing by hand.
- Translate like a person. Check important papers against the original.
- Read handwriting or guess passwords.

## License

The code of Listo is open under the [MIT](LICENSE) license. The projects inside keep their own licenses.
