<div align="center">
  <a href="https://openlisto.com/">
    <img src="public/favicon.svg" alt="Listo logo" width="120" />
  </a>
  <h1>Listo</h1>
</div>

<p align="center"><b>Edit, translate and sign PDFs without uploading them</b><br />A free, open source app for the browser, Windows, macOS and Linux</p>

<p align="center">
  <a href="https://github.com/DoniKhodjaev/listo/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/DoniKhodjaev/listo?style=flat-square" /></a>
  <a href="https://github.com/DoniKhodjaev/listo/actions/workflows/ci.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/DoniKhodjaev/listo/ci.yml?branch=main&style=flat-square&label=tests" /></a>
  <a href="https://openlisto.com/"><img alt="Site" src="https://img.shields.io/website?url=https%3A%2F%2Fopenlisto.com%2F&style=flat-square&label=site" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/DoniKhodjaev/listo?style=flat-square" /></a>
</p>
<p align="center">
  <a href="#what-you-need"><img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-blue.svg" /></a>
  <a href="#what-you-need"><img alt="macOS 13 or later" src="https://img.shields.io/badge/macOS-13%2B-blue.svg" /></a>
  <a href="#what-you-need"><img alt="Linux: deb and AppImage" src="https://img.shields.io/badge/Linux-deb%20%7C%20AppImage-blue.svg" /></a>
  <a href="#what-you-need"><img alt="Chrome supported" src="https://img.shields.io/badge/Chrome-supported-blue.svg" /></a>
  <a href="#what-you-need"><img alt="Edge supported" src="https://img.shields.io/badge/Edge-supported-blue.svg" /></a>
  <a href="#what-you-need"><img alt="Firefox supported" src="https://img.shields.io/badge/Firefox-supported-blue.svg" /></a>
  <a href="#what-you-need"><img alt="Safari supported" src="https://img.shields.io/badge/Safari-supported-blue.svg" /></a>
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

Listo takes a document from scan to signature on your own computer. It makes scans searchable, edits text on the page, translates a file together with its layout, signs it and collects signatures from others. There are 95 tools in all, a viewer with a highlighter and notes, and a command line. Listo runs in the browser and on Windows, macOS and Linux.

The interface has a light and a dark theme and comes in six languages: English, Spanish, German, French, Portuguese and Russian.

Your documents stay on your computer. The site only delivers the app, and your own processor does the work. There is no account to create and nothing to pay for.

[Open Listo in the browser](https://openlisto.com/) or [download the app](#choose-how-to-run-it) for Windows, macOS or Linux.

<p><picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="docs/img/highlights-en-dark-phone.webp">
  <source media="(max-width: 640px)" srcset="docs/img/highlights-en-light-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/highlights-en-dark.webp">
  <img alt="95 tools: 88 for PDF and 7 for images. 59 languages for scans, English and Russian are built in. 40 translation languages: download once, then work offline. 16 blend modes for stamps, signatures and images. 0 files sent to a server: your computer does the work." src="docs/img/highlights-en-light.webp">
</picture></p>

> *Listo* is Spanish for “ready”. Before version 1.1 the app was called Ottisk. Listo installs in its place and keeps the files and settings.

## What it can do

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/editor-en-dark.webp"><img alt="Editor: a signed agreement and a delivery note side by side, a stamp is being placed on the note" src="docs/img/editor-en-light.webp"></picture></p>

| Area | What’s inside |
| --- | --- |
| **Viewer** | Read a document from where you stopped, highlight text, write notes and answer other people’s, measure length and area on a drawing, search, open the contents or go full screen |
| **Editor** | Rewrite text on the page, add a signature or a stamp with 16 blend modes, cut a piece out of one file and place it in another, black out data, fill in forms |
| **Pages** | Merge, split, rotate, move pages between documents, make a booklet or a poster |
| **Scans** | Recognize text in 59 languages, correct a word right on the scan, straighten the page, remove shadows and blank pages, bring in pages straight from a scanner or a camera |
| **Conversion** | Word, Excel, PowerPoint, images, HTML, ebooks and emails to PDF. PDF to Word, Excel, PowerPoint, images, HTML, Markdown, EPUB and PDF/A |
| **Translation and summary** | Translate a document together with its layout, from 42 languages into 40. Get the main points, dates and amounts with page numbers. With a local Ollama model, ask questions about the text |
| **Signatures** | Sign by hand or with a certificate, add a timestamp, ask others to sign by email, gather their copies into one file, verify a signature |
| **Protection** | Password, removal of phone, passport and card numbers, cleaning of hidden data |
| **Forms** | Turn the blanks of a document into fields, fill in a form for every row of a spreadsheet, gather the answers into one table |
| **Images** | Compress, resize, crop, rotate, convert, add a watermark, hide a face or a number |
| **Many files** | Tools take many files at once. A workflow takes them through all the steps and can watch a folder. The `listo` command does the same in a terminal |

Every tool with its settings: [docs/FEATURES.md](docs/FEATURES.md).

### A viewer with a highlighter

Open a PDF and read: Listo remembers the page where you stopped. Highlight, underline, write notes and reply to other people’s. All of it is saved in the file itself as ordinary PDF annotations, so other apps show them too.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/viewer-en-dark.webp"><img alt="The viewer: an agreement with marks in two colors, their list on the left and an open thread about the late delivery penalty" src="docs/img/viewer-en-light.webp"></picture></p>

### One workflow for the whole stack

Set up the steps once and run them on any number of files. The ready workflow “Clean up a scan” straightens the pages, removes the blank ones, recognizes the text and compresses the file. This is what it did with our three sample scans:

| Scan | Before | After | Words recognized |
| --- | --- | --- | --- |
| **Agreement, 2 pages** | 861 KB | 68 KB | 282 |
| **Letter of authority** | 400 KB | 30 KB | 84 |
| **Delivery note** | 410 KB | 32 KB | 98 |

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
- **It works offline** — in the browser after the first visit, in the app right after installation. Dictionaries for more languages are downloaded once.

**Real engines do the work**

They are well-known open source projects, compiled to WebAssembly so that a browser can run them.

- **The file itself changes, not just its look** — before new text goes in, PDFium takes the old letters out of the page. What you redact is deleted from the file, letters and pixels alike.
- **LibreOffice opens Word, Excel and PowerPoint** — the same code that opens them in the office suite.
- **Links and bookmarks keep working** — after merging and splitting they still lead to the right pages.
- **Damaged files open too** — Listo repairs a torn PDF, Word document or picture as far as it can and tells you if something was lost.
- **One bad file does not stop the stack** — documents are processed at the same time, and the rest still finish.

How this is built inside: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### How is Listo different?

- **iLovePDF and Smallpdf** — their websites upload your file to a server, and free use has limits. Listo does the work on your own computer, and there is no paid plan.
- **BentoPDF and KillerPDF** — they are free, open source and work on your own computer too. Listo can also translate a document with its layout and collect signatures from others.
- **Stirling PDF** — the better choice if your team needs a shared server with an API and single sign-on. Listo runs on each person’s own computer.
- **On a phone** — iLovePDF and PDFgear have phone apps. Listo doesn’t have one yet, but it works in your phone’s browser.

Checked against the official pages of these apps on December 28, 2026.

## How to use

### What you need

- **In the browser:** Chrome, Edge, Firefox or Safari, on a computer or a phone. The oldest versions that will do are Chrome and Edge 111, Firefox 121 and Safari 16.4.
- **On Windows:** Windows 10 or 11, 64-bit, and about 490 MB of disk space. During installation it needs 1.3 GB free.
- **On a Mac:** macOS 13 or later, an Apple chip or an Intel processor, and about 460 MB of disk space.
- **On Linux:** Ubuntu 22.04, Debian 12 or another 64-bit system that is not older, and about 470 MB of disk space.
- **To run from source:** [Node.js](https://nodejs.org/) 22 or newer.

### Choose how to run it

| Where | What to download | What to do |
| --- | --- | --- |
| **Browser** | nothing | [open the app](https://openlisto.com/app.html) |
| **Windows** | [Listo-Setup.exe](../../releases/latest/download/Listo-Setup.exe) | [install](#install-on-windows) |
| **Windows without installation** | [Listo-Portable.zip](../../releases/latest/download/Listo-Portable.zip) | unpack it, a USB drive will do, and run `Listo.exe` |
| **Mac with an Apple chip** | [Listo-Mac-arm64.dmg](../../releases/latest/download/Listo-Mac-arm64.dmg) | [drag it to Applications](#install-on-a-mac) |
| **Mac with an Intel processor** | [Listo-Mac-x64.dmg](../../releases/latest/download/Listo-Mac-x64.dmg) | [drag it to Applications](#install-on-a-mac) |
| **Ubuntu, Debian, Mint** | [Listo-Linux.deb](../../releases/latest/download/Listo-Linux.deb) | [install](#install-on-linux) |
| **Other Linux** | [Listo-Linux.AppImage](../../releases/latest/download/Listo-Linux.AppImage) | [allow it to run and open it](#install-on-linux) |

**Not sure? Start in the browser.** The tools are the same, the app adds what a browser does not allow:

| | In the browser | In the app |
| --- | --- | --- |
| **Open a PDF** | drop it on the desk | also with a double click |
| **Saving** | to downloads, and in Chrome and Edge also to a folder or over the original file | to any folder or over the original file |
| **Pages from a scanner** | no | from the glass or the document feeder, one side or both |
| **Photos and files from a phone** | the scanner opens on the phone itself | over your Wi-Fi, encrypted |
| **Web page to PDF** | from a saved page | also by its address |
| **Work from a terminal** | no | with [the `listo` command](docs/COMMAND-LINE.md) |
| **A new version** | appears by itself | the “Update” button on Windows and in the AppImage, a link elsewhere |

The site can be installed too: it gets an icon and its own window, and in Chrome and Edge PDFs open with a double click. What to press in your browser is in Listo’s Settings, under “Installing”.

Your files and settings are kept in the browser itself, in `%APPDATA%\Listo` on Windows, in `~/Library/Application Support/Listo` on a Mac, in `~/.config/Listo` on Linux, and next to the app, in `listo-data`, if you run it from the archive. You can erase all of it with one button in Settings.

### Install on Windows

Download [Listo-Setup.exe](../../releases/latest/download/Listo-Setup.exe) and run it. The folder and a desktop shortcut are under “Options”. Listo also appears in the Start menu.

<p><picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="docs/img/setup-en-dark-phone.webp">
  <source media="(max-width: 640px)" srcset="docs/img/setup-en-light-phone.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/setup-en-dark.webp">
  <img alt="The installer: the word Listo and an Install button. While files are being unpacked, the last letter fills with blue. At the end the letter is whole and the window says “Ready”" src="docs/img/setup-en-light.webp">
</picture></p>

The app has no paid publisher signature, so Windows shows “Windows protected your PC”. Choose “More info”, then “Run anyway”.

Listo tells you when a new version is out. Click “Update”: it downloads the new version, closes, updates and opens again, and your files and settings stay. If you use the archive without installation, replace it yourself.

To open PDFs in Listo with a double click, go to Settings in the app and press “Open PDFs in Listo” under “PDF files”. Windows shows its own list: choose Listo there for `.pdf`. If you run Listo from the archive, without installation, right-click any PDF, choose “Open with”, “Choose another app” and select Listo.

### Install on a Mac

Download [the file for an Apple chip](../../releases/latest/download/Listo-Mac-arm64.dmg) or [for an Intel processor](../../releases/latest/download/Listo-Mac-x64.dmg): the Apple menu, “About This Mac”, says which one you have. Open it and drag Listo to the Applications folder.

The app has no paid signature from Apple, so macOS blocks the first launch. In its message click “Done”, not “Move to Trash”. Then open System Settings, “Privacy & Security”, click “Open Anyway” at the bottom and enter your Mac password. After that Listo opens as usual. You will need to do this again after an update.

### Install on Linux

For Ubuntu, Debian, Mint and similar systems, download [Listo-Linux.deb](../../releases/latest/download/Listo-Linux.deb) and open it in your software manager. The same with a command:

```sh
sudo apt install ./Listo-Linux.deb
```

For other systems there is [Listo-Linux.AppImage](../../releases/latest/download/Listo-Linux.AppImage), which runs without installation. Allow it to run in the properties of the file or with a command:

```sh
chmod +x Listo-Linux.AppImage
./Listo-Linux.AppImage
```

The AppImage updates with a button in Listo itself. A new deb package installs over the previous one.

### Quick start

**1. Put your files on the desk**

Drag them onto the window, paste them with Ctrl+V (⌘V on a Mac) or drop a whole folder. PDFs, images, Word, Excel, emails and ebooks can lie side by side. No file at hand? Press “Try a sample”.

**2. Say what you need**

Type it in the search field, for example “merge” or “password”, or open the document in the editor. A tool works on every file on the desk, or only on those you select.

**3. Save the result**

Download it, put it back on the desk or pass it on to the next tool.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="docs/img/home-en-dark.webp"><img alt="Five files on the desk, the search field and the most used tools below" src="docs/img/home-en-light.webp"></picture></p>

### From the terminal

Tools and workflows also run without the window. The `listo` command is turned on in the settings of the app, under “Terminal”, and the deb package adds it by itself.

```sh
# Compress every PDF in a folder
listo compress reports -o small

# Take scans through a ready workflow
listo run "Clean up a scan" scans -o done
```

How to write a command, what it tells scripts and how to keep a password out of sight: [docs/COMMAND-LINE.md](docs/COMMAND-LINE.md).

### Run from source

```sh
git clone https://github.com/DoniKhodjaev/listo.git
cd listo
npm install

# The app in the browser: http://localhost:5173/app.html
# The page about it: http://localhost:5173
npm run dev

# The same in a window of its own, as the desktop app
npm run desktop:dev

# The site as plain files for any hosting, in dist
npm run build

# The app for your system, in release
npm run desktop:build
```

You can host your own copy of the site for free, on GitHub Pages or anywhere else: [docs/HOSTING.md](docs/HOSTING.md).

### When it needs the internet

| When | What is downloaded |
| --- | --- |
| You open Listo in the browser for the first time | the app itself |
| You convert from Word, Excel or PowerPoint in the browser for the first time | LibreOffice, 74 MB. The desktop app already has it inside |
| You recognize text in the browser for the first time | the models that read scans, 5 to 41 MB depending on the languages. The desktop app already has them inside |
| You choose a new recognition language | its dictionary, from `cdn.jsdelivr.net` |
| You choose a new pair of languages for translation | its dictionary, 12 to 75 MB, from the same place |
| You open a file from a link | the file, straight from its site |
| You turn a web page into PDF by its address | that page |
| You add a timestamp to a signature | the answer of the time server. It sees only a fingerprint of the signature |
| Once a day in the desktop app | the number of the latest version, from GitHub. You can turn this off in Settings |
| You click “Update” | the new version, from GitHub, about 250 MB |

Files between a phone and the app on your computer travel over your Wi-Fi, encrypted and with no server in between. A language model, if you want one, runs in [Ollama](https://ollama.com/) on the same computer. All of this in one place: [What Listo knows about you](https://openlisto.com/privacy.html).

## What it can’t do

- **Sign with a token or a smart card** — digital signatures use a certificate file and RSA. A qualified signature on a device needs its own software.
- **Repeat the layout in Word exactly** — complex columns need fixing by hand.
- **Translate like a person** — check important papers against the original.
- **Read handwriting or guess passwords.**

## Documentation

- [Questions and answers](https://openlisto.com/help.html) — installation, updates, files and what to do when something doesn’t work
- [What Listo can do](docs/FEATURES.md) — every tool with its settings, the keys of the editor, languages and file formats
- [Listo in the terminal](docs/COMMAND-LINE.md) — the `listo` command: examples, options and answers for scripts
- [How Listo works](docs/ARCHITECTURE.md) — the path of a file, the engines, and how to add a tool
- [Host your own copy](docs/HOSTING.md) — GitHub Pages, Vercel, Netlify or a server of your own
- [Contributing](docs/CONTRIBUTING.md) — commands, checks and how a new version is released
- [Roadmap](docs/ROADMAP.md) — what is planned for the next versions
- [Third-party notices](THIRD_PARTY_NOTICES.md) — every project inside, with its version and license

## Contributing

Found a bug, or is a tool missing? [Open an issue](../../issues). For a vulnerability, [use the private form](../../security/advisories/new). If you want to change the code, start with [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## Built on

| Project | What it does | License |
| --- | --- | --- |
| [PDFium](https://pdfium.googlesource.com/pdfium/) | renders pages, finds and erases text | BSD, Apache 2.0 |
| [pdf-lib](https://github.com/cantoo-scribe/pdf-lib) | edits pages, inserts cutouts and fields | MIT |
| [qpdf](https://github.com/qpdf/qpdf) | assembles and repairs files, adds and removes passwords | Apache 2.0 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | recognizes text in scans | Apache 2.0 |
| [PP-OCR](https://github.com/PaddlePaddle/PaddleOCR) | finds lines of text and reads difficult scans | Apache 2.0 |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) | runs the PP-OCR models | MIT |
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
