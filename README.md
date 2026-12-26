<div align="center">
  <a href="https://donikhodjaev.github.io/listo/">
    <img src="public/favicon.svg" alt="Listo logo" width="120" />
  </a>
  <h1>Listo</h1>
</div>

<p align="center">A free, open source app for PDF, in the browser and on Windows</p>

<p align="center">
  <a href="https://github.com/DoniKhodjaev/listo/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/DoniKhodjaev/listo?style=flat-square" /></a>
  <a href="https://github.com/DoniKhodjaev/listo/actions/workflows/ci.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/DoniKhodjaev/listo/ci.yml?branch=main&style=flat-square&label=tests" /></a>
  <a href="https://donikhodjaev.github.io/listo/"><img alt="Site" src="https://img.shields.io/website?url=https%3A%2F%2Fdonikhodjaev.github.io%2Flisto%2F&style=flat-square&label=site" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/DoniKhodjaev/listo?style=flat-square" /></a>
</p>
<p align="center">
  <a href="#what-you-need"><img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-blue.svg" /></a>
  <a href="#what-you-need"><img alt="Chrome supported" src="https://img.shields.io/badge/Chrome-supported-blue.svg" /></a>
  <a href="#what-you-need"><img alt="Edge supported" src="https://img.shields.io/badge/Edge-supported-blue.svg" /></a>
  <a href="#built-on"><img alt="PDFium inside" src="https://img.shields.io/badge/PDFium-inside-blueviolet.svg" /></a>
  <a href="#built-on"><img alt="LibreOffice inside" src="https://img.shields.io/badge/LibreOffice-inside-blueviolet.svg" /></a>
  <a href="#built-on"><img alt="Tesseract inside" src="https://img.shields.io/badge/Tesseract-inside-blueviolet.svg" /></a>
  <a href="#built-on"><img alt="Bergamot inside" src="https://img.shields.io/badge/Bergamot-inside-blueviolet.svg" /></a>
</p>
<p align="center">
  English | <a href="README.ru.md">Русский</a>
</p>

---

## What is Listo?

Listo is a free, open source app for PDF: 95 tools, an editor, signatures and stamps, text recognition and translation. It runs in the browser and on Windows, in English and in Russian, with a light and a dark theme.

Your documents stay on your computer. The site only delivers the app, and your own processor does the work. There is no account to create and nothing to pay for.

[Open Listo in the browser](https://donikhodjaev.github.io/listo/) or [download it for Windows](../../releases/latest).

<p><picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="docs/img/highlights-en-dark-phone.webp">
  <source media="(max-width: 640px)" srcset="docs/img/highlights-en-light-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/highlights-en-dark.webp">
  <img alt="95 tools: 88 for PDF and 7 for images. 50 languages for scans, English and Russian are built in. 14 translation languages: download once, then work offline. 16 blend modes for stamps, signatures and images. 0 files sent to a server: your computer does the work." src="docs/img/highlights-en-light.webp">
</picture></p>

> *Listo* is Spanish for “ready”. Before version 1.1 the app was called Ottisk. Listo installs in its place and keeps the files and settings.

## What it can do

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/editor-en-dark.webp"><img alt="Editor: a signed agreement and a delivery note side by side, a stamp is being placed on the note" src="docs/img/editor-en-light.webp"></picture></p>

| Area | What’s inside |
| --- | --- |
| **Editor** | Rewrite text on the page, add a signature or a stamp with 16 blend modes, cut a piece out of one file and place it in another, black out data, fill in forms |
| **Pages** | Merge, split, rotate, move pages between documents, make a booklet or a poster |
| **Scans** | Recognize text in 50 languages, straighten the page, remove shadows and blank pages, scan with a camera |
| **Conversion** | Word, Excel, PowerPoint, images, HTML, ebooks and emails to PDF. PDF to Word, Excel, PowerPoint, images, HTML, Markdown, EPUB and PDF/A |
| **Translation and summary** | Translate a document together with its layout, from 10 languages into 14. Get the main points, dates and amounts with page numbers. With a local Ollama model, ask questions about the text |
| **Signatures** | Sign by hand or with a certificate, ask others to sign by email, gather their copies into one file, verify a signature |
| **Protection** | Password, removal of phone, passport and card numbers, cleaning of hidden data |
| **Forms** | Turn the blanks of a document into fields, fill in a form for every row of a spreadsheet, gather the answers into one table |
| **Images** | Compress, resize, crop, rotate, convert, add a watermark, hide a face or a number |
| **Many files** | Tools take many files at once. A workflow takes them through all the steps and can watch a folder |

Every tool with its settings: [docs/FEATURES.md](docs/FEATURES.md).

### One workflow for the whole stack

Set up the steps once and run them on any number of files. The ready workflow “Clean up a scan” straightens the pages, removes the blank ones, recognizes the text and compresses the file. This is what it did with our three sample scans:

| Scan | Before | After | Words recognized |
| --- | --- | --- | --- |
| **Agreement, 2 pages** | 861 KB | 68 KB | 282 |
| **Letter of authority** | 400 KB | 30 KB | 84 |
| **Delivery note** | 410 KB | 32 KB | 97 |

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/workflow-en-dark.webp"><img alt="A workflow of four steps: straighten the scan, remove blank pages, recognize text, compress. Next to it, a page after the workflow" src="docs/img/workflow-en-light.webp"></picture></p>

## Why Listo?

### The problem with online PDF services

Most of them work the same way: you upload a document, their server processes it, you download the result. That comes at a price:

- **Your document ends up on someone else’s computer** — a contract or a passport scan goes to a server you know nothing about, and you can only trust that it gets deleted there.
- **There are limits** — free plans often restrict how many files you can process and how large they may be. More than that is paid by the month.
- **No internet, no tools** — and a large file has to travel to the server and back before you see the result.

All three have one cause: the work is done on a server. Someone has to pay for it, and your file has to get there.

### How Listo works: the app comes to the document

Here it is the other way round. The app comes to your computer, and the document stays where it is.

**Everything runs on your computer**

- **No server takes your files** — the site hands out the app and does nothing else. This is easy to check: open the app, turn off the internet and keep working.
- **No account and no paid plan** — every tool is open from the start. How much you can process depends on the memory of your computer.
- **It works offline** — in the browser after the first visit, on Windows right after installation. Dictionaries for more languages are downloaded once.

**Real engines do the work**

They are well-known open source projects, compiled to WebAssembly so that a browser can run them.

- **The file itself changes, not just its look** — before new text goes in, PDFium takes the old letters out of the page. What you redact is deleted from the file, letters and pixels alike.
- **LibreOffice opens Word, Excel and PowerPoint** — the same code that opens them in the office suite.
- **Links and bookmarks keep working** — after merging and splitting they still lead to the right pages.
- **Damaged files open too** — Listo repairs a torn PDF, Word document or picture as far as it can and tells you if something was lost.
- **One bad file does not stop the stack** — documents are processed at the same time, and the rest still finish.

How this is built inside: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How to use

### What you need

- **In the browser:** Chrome, Edge or another browser based on Chromium. We have not tested Firefox and Safari.
- **On Windows:** Windows 10 or 11, 64-bit, and about 430 MB of disk space.
- **To run from source:** [Node.js](https://nodejs.org/) 22 or newer.

### Choose how to run it

| | In the browser | Listo-Setup | Listo-Portable |
| --- | --- | --- | --- |
| **Get started** | [open the app](https://donikhodjaev.github.io/listo/app.html) | [download](../../releases/latest) and install | [download](../../releases/latest), unpack, run `Listo.exe` |
| **Files and settings** | in the browser | in `%APPDATA%\Listo` | next to the app, in `listo-data` |
| **Photos and files from a phone** | the scanner opens on the phone itself | over your Wi-Fi, encrypted | over your Wi-Fi, encrypted |
| **Saving** | to downloads or a folder you choose | also over the original file | also over the original file |
| **Web page to PDF** | from a saved page | also by its address | also by its address |
| **Choose it when** | you want to start right away | you work with PDF often | you carry the app on a USB drive |

**Not sure? Start in the browser.** The tools are the same, the Windows app adds what a browser does not allow. You can erase all files and settings with one button in Settings.

### Install on Windows

Download `Listo-Setup` from [Releases](../../releases/latest) and run it. The folder and a desktop shortcut are under “Options”. Listo also appears in the Start menu.

<p><picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="docs/img/setup-en-dark-phone.webp">
  <source media="(max-width: 640px)" srcset="docs/img/setup-en-light-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/setup-en-dark.webp">
  <img alt="The installer: the word Listo and an Install button. While files are being unpacked, the last letter fills with blue. At the end the letter is whole and the window says “Ready”" src="docs/img/setup-en-light.webp">
</picture></p>

The app has no paid publisher signature, so Windows shows “Windows protected your PC”. Choose “More info”, then “Run anyway”.

To open PDFs in Listo with a double click, right-click any PDF, choose “Open with”, “Choose another app”, select Listo and tick the box that makes it the default.

### Quick start

**1. Put your files on the desk**

Drag them onto the window, paste them with Ctrl+V or drop a whole folder. PDFs, images, Word, Excel, emails and ebooks can lie side by side. No file at hand? Press “Try a sample”.

**2. Say what you need**

Type it in the search field, for example “merge” or “password”, or open the document in the editor. A tool works on every file on the desk, or only on those you select.

**3. Save the result**

Download it, put it back on the desk or pass it on to the next tool.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/home-en-dark.webp"><img alt="Five files on the desk, the search field and the most used tools below" src="docs/img/home-en-light.webp"></picture></p>

### Run from source

```sh
git clone https://github.com/DoniKhodjaev/listo.git
cd listo
npm install

# The app in the browser: http://localhost:5173/app.html
# The page about it: http://localhost:5173
npm run dev

# The same app in its own window on Windows
npm run desktop:dev

# The site as plain files for any hosting, in dist
npm run build

# The installer and the archive for Windows, in release
npm run desktop:build
```

You can host your own copy of the site for free, on GitHub Pages or anywhere else: [docs/HOSTING.md](docs/HOSTING.md).

### When it needs the internet

| When | What is downloaded |
| --- | --- |
| You open Listo in the browser for the first time | the app itself |
| You convert from Word, Excel or PowerPoint in the browser for the first time | LibreOffice, 74 MB. The Windows app already has it inside |
| You choose a new recognition language | its dictionary, from `cdn.jsdelivr.net` |
| You choose a new pair of languages for translation | its dictionary, 20 to 55 MB, from the same place |
| You open a file from a link | the file, straight from its site |
| You turn a web page into PDF by its address | that page |

Files between a phone and the Windows app travel over your Wi-Fi, encrypted and with no server in between. A language model, if you want one, runs in [Ollama](https://ollama.com/) on the same computer.

## What it can’t do

- **Sign with a token or a smart card** — digital signatures use a certificate file and RSA. A qualified signature on a device needs its own software.
- **Repeat the layout in Word exactly** — complex columns need fixing by hand.
- **Translate like a person** — check important papers against the original.
- **Read handwriting or guess passwords.**

## Documentation

- [What Listo can do](docs/FEATURES.md) — every tool with its settings, the keys of the editor, languages and file formats
- [How Listo works](docs/ARCHITECTURE.md) — the path of a file, the engines, and how to add a tool
- [Host your own copy](docs/HOSTING.md) — GitHub Pages, Vercel, Netlify or a server of your own
- [Contributing](docs/CONTRIBUTING.md) — commands, checks and how a new version is released
- [Roadmap](docs/ROADMAP.md) — what is planned for the next versions
- [Third-party notices](THIRD_PARTY_NOTICES.md) — every project inside, with its version and license

## Contributing

Found a bug, or is a tool missing? [Open an issue](../../issues). If you want to change the code, start with [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## Built on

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

## License

[MIT](LICENSE) — Copyright 2026 [Doniyor Khodjaev](https://github.com/DoniKhodjaev). The projects inside keep their own licenses.
