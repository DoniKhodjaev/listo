# How Listo works

[Русский](ARCHITECTURE.ru.md)

Listo runs entirely on the user's computer. There is no server: the hosting only serves ready files, and engines compiled to WebAssembly process the documents. The desktop app shows the same program in its own window and adds access to the disk.

Comments in the code are in Russian. Names of files and functions are in English.

## Folders

| Folder | What's inside |
| --- | --- |
| `src/core` | The engine: reads and writes PDF, knows nothing about the interface or the browser |
| `src/core/ops` | Operations on files: compress, sign, overlay, find tables |
| `src/worker` | The queue of background threads where the engines run |
| `src/services` | Everything that needs a browser: text recognition, LibreOffice, the translator, HTML layout, files from links |
| `src/tools` | The list of tools with their settings |
| `src/app` | The desk with files, screens, workflows, library, settings |
| `src/editor` | The page editor |
| `src/viewer` | The viewer: text selection, comments, measuring, page view |
| `src/terminal`, `terminal.html` | The `listo` command: takes it apart, runs the tools, shows help |
| `src/ui` | Buttons, fields, icons, colors of both themes |
| `src/i18n` | The words of the interface in six languages |
| `src/landing`, `index.html`, `help.html`, `security.html`, `privacy.html`, `terms.html`, `404.html` | The site in six languages: the page about the app, questions and answers, security, your data, terms of use, and the page for a wrong address |
| `src/phone`, `phone.html` | The page a phone opens to exchange files |
| `src/offline` | Work without the internet |
| `desktop` | The app for Windows, macOS and Linux |
| `scripts` | Engines from `node_modules`, licenses, icons, pictures for the site, lists of features, translation check |
| `tests` | Tests of the engine, the browser app, the built site and the desktop app |

## The path of a file

1. A file lands on the desk, in `src/app/desk.ts`. It is kept in the browser's IndexedDB and survives a reload if it is smaller than 150 MB.
2. A tool from `src/tools/registry.ts` receives files and settings. An error in one file does not stop the others: `src/app/run.ts` takes care of that.
3. The operation goes to a background thread through `call('compress', [file, settings])`. There are several threads, so files are processed at the same time. When a job is canceled, its thread is closed and a new one starts instead.
4. The result is shown as sheets. It can be downloaded, put on the desk or passed to the next tool.

## Engines

| Task | Made with | Where |
| --- | --- | --- |
| Show a page, find, read and erase text | PDFium | `src/core/pdfium.ts` |
| Assemble pages, insert objects and fields | pdf-lib | `src/core/doc.ts`, `src/core/painter.ts` |
| Repair, compress the structure, add and remove a password | qpdf | `src/core/qpdf.ts` |
| Recognize text | PP-OCR models, Tesseract | `src/services/ocr.ts`, `src/core/ocr` |
| Translate into another language | Bergamot, the translator from Firefox | `src/services/translate.ts`, `src/core/bergamot.ts` |
| Open Word, Excel and PowerPoint files | LibreOffice | `src/services/office.ts` |
| Sign and verify signatures | Forge, PKI.js | `src/core/ops/security.ts` |

The core does not know where it runs. Everything external, from files to image decoding, comes through `setEnv` in `src/core/env.ts`. That is why the engine tests run in plain Node, without a browser.

LibreOffice and shared memory between threads work only if the page is opened with the COOP and COEP headers. The server sends them, and if it can't, `src/offline/sw.js` adds them.

LibreOffice takes documents one at a time. Its build keeps four threads ready, and a new one can't start while the main one is busy, so without spare threads it hangs. `public/office-worker.js` prepares the spares. It also switches off the build’s own `main`: LibreOffice would start twice at once, and on a computer with few free threads the two starts wait for each other forever. If LibreOffice hangs anyway, `src/services/office.ts` closes it and tries again. `src/core/ops/office-lock.ts` decrypts documents with a password: LibreOffice itself does not accept passwords in this build.

## Links inside a document

A PDF page is more than letters and pictures. Links and bookmarks lead to it, parts of it sit in layers, attachments and screen reader tags are stored next to it. Merging and splitting easily break all this, so the program follows these rules:

- **Saving.** `savePdf()` in `src/core/doc.ts` drops every object that can't be reached from the root of the document. A deleted page does not stay in the file, and a piece of a large document weighs little.
- **Links and bookmarks.** Some lead to a page, others to a named place, and the names coincide in different files. Before merging and splitting, `inlineNames()` in `src/core/outline.ts` replaces the names with pages.
- **Layers and attachments.** qpdf takes shared properties only from the first file. Layers and attachments of the rest travel inside a page under the service key `ListoBag`, and `unload()` in `src/core/carry.ts` moves them into place. Attachments with the same name get a number.
- **A piece of a document.** When pages are extracted or a document is split, attachments do not go into the new files: the recipient should not find anything extra there. When pages are deleted or moved, attachments stay.
- **Screen reader tags.** `src/core/tags.ts` keeps the tags of the pages that remain. When a file is split or several files are merged, the tags are removed completely.
- **A page from another file.** Shared fonts and pictures are copied once for the whole document.
- **Shared by many pages.** Page size, fonts and content may be written once for the whole document. Before an edit, `ownPage()` in `src/core/doc.ts` gives the page its own copy. Otherwise a drawing would appear on the neighboring pages too.
- **Fields and annotations.** `press()` in `src/core/press.ts` flattens what is visible on the screen into the page. Hidden things do not come through, and links stay links.
- **Redaction.** `redact()` in `src/core/ops/decorate.ts` erases letters and pixels under the mark, and with them the hints for screen readers, drafts of other programs and thumbnails of the page. If a word is searched for in the whole document, it is also replaced in bookmarks, properties, fields and link addresses, and attachments are removed. Fields and links the mark does not touch keep working. One list may hold the pictures of the whole document, so `src/core/shown.ts` follows the commands of the page to find out what it really shows. A picture shared with other pages is redacted in a copy of its own, and anything covered that no page shows any more is deleted from the file. The engine can’t erase a part of a shadow, a gradient or a mask. If the mark covers a part of such a shape, the program draws the shape on its own and looks for anything readable under the mark. If it finds something, the page becomes a picture. A browser writes a word with a soft shadow once more, unseen, where each shadow lies, so the mark of a found word covers all these lines.
- **Text on a scan.** The letters of a scan are part of a picture. The recognized text lies over it as an invisible layer, and its font and size are only nominal. So `src/core/scanned.ts` looks at the picture itself and finds a similar font, the size, the weight and the color of every word. How a word is changed: [Reading and correcting scans](#reading-and-correcting-scans). The editor, “Find and replace”, “Fill from a table”, translation and export to other formats all rely on this file.

`src/core/content.ts` parses page commands, `src/core/layers.ts` shows, hides and deletes layers.

## Many files and heavy files

Two separate threads from `src/worker/views.ts` draw the pages. Each keeps up to 16 documents and up to 300 MB open. It unloads the rest and opens them again when they are needed. One file is opened once, even if the desk, the viewer, the editor and the page view all show it: `viewOf()` in `src/app/desk.ts` does that.

Threads from `src/worker/client.ts` run the operations. Together they take up to 400 MB of files, so light documents go at the same time and heavy ones in turn. The memory of an engine only grows, so a thread that took more than 128 MB is closed as soon as its job is done.

When PDFium writes a page, it goes through the whole document every time, and on a thousand pages that takes minutes. So it erases letters and pictures in a small copy. `rework()` in `src/core/rework.ts` assembles the copy from 32 pages, gives it to the engine and puts the result back. The rest of the document does not change. A mask lies along the axes that were set when it was switched on, and PDFium loses them when it writes the page. After every shape it also forgets the transparency that was set before. So `src/core/masks.ts` first ties every mask to the axes of the page and makes every such command name all the transparency in force.

The length of a picture or a font may be stored separately from the data. In such a file pdf-lib looks for the end of the data by a word and can lose the last byte, so `src/core/parser.ts` finds the lengths in advance.

qpdf reads its arguments from a file: the list of pages of a long document does not fit into its stack. After 200 runs `src/core/qpdf.ts` loads it again, otherwise the stack runs out.

## Damaged files

**PDF.** The desk repairs a file that does not open for viewing: `heal()` in `src/app/desk.ts` calls the `repair` operation. The file on the disk does not change. The other tools accept an unrepaired file too:

- `src/core/parser.ts` helps pdf-lib read a document without a beginning, without an end or with torn data inside.
- `mend()` in `src/core/mend.ts` corrects the meaning: values of the wrong kind, lost branches of the page list, a page written twice. A lost page is replaced with a blank one so that the numbers of the others do not shift.
- `flawed()` and `sound()` in `src/core/doc.ts` are needed when a file goes to another engine. qpdf silently drops lost pages, so it only gets corrected bytes.
- `roomy()` in `src/core/qpdf.ts` pads small files with large object numbers: otherwise qpdf does not read such objects and says nothing about it.

**Word, Excel, EPUB, CBZ, ZIP.** These are archives inside. `openZip()` in `src/core/zip.ts` checks the checksum of every part and takes everything readable out of a damaged archive. `mendOffice()` in `src/core/mend-office.ts` builds a new document from that and closes torn markup: LibreOffice does not complain about such a file, it hangs for good. For old DOC, XLS and PPT files it adds the missing end: `src/core/ole.ts` knows how they are built.

**Images.** `mendImage()` in `src/core/picture.ts` adds the end marker to a torn JPEG and empty rows to a torn PNG, and the part that survived opens.

If some of the content is lost, the operation says so in the `warn` field of the result. The warning passes through merging and workflows to the very end, so it must not get lost: copy `warn` together with the file.

## Reading and correcting scans

Recognition takes five steps, see `src/core/ocr/sheet.ts`:

1. A small PP-OCR model finds the lines of text, tilted and curved ones too. `src/core/ocr/strips.ts` cuts each line out and straightens it, and `src/core/ocr/underline.ts` removes the underline from below the letters, because it hides the spaces and the tails of the commas.
2. Tesseract reads the lines in several background threads.
3. A second PP-OCR model reads the doubtful places again. It copes better with dirt and blur but takes ten times longer, so `src/core/ocr/ask.ts` decides what to show it.
4. `src/core/ocr/blend.ts` turns the two readings into one: in each place the letter wins that better explains both answers and the shape of the ink.
5. `src/core/ocr/place.ts` puts the words on the page as an invisible layer. They go into the file in reading order, column by column, so a phrase is found even where a line ends in the middle of it.

Chinese and Japanese have a model of their own. Tesseract alone reads the lines written in other alphabets, such as Greek or Arabic. If the models can't start, it reads the whole page: `src/services/whole-page.ts`.

A browser on a phone closes a page that takes too much memory. So on phones and tablets the sheets are read one at a time, and each step closes its threads before the next one gets going, see `tight` in `src/worker/client.ts`. On a computer the sheets go together, and the threads of a step close when the last sheet has passed it, see `steps` in `src/services/ocr.ts`.

PaddlePaddle made the models. Exact copies are in this repository, in a commit of their own under `refs/dict/ocr`: `git clone` does not download them. During installation `scripts/vendor.mjs` takes them from jsDelivr and checks them against the list in `scripts/ocr-models.json`. `node scripts/ocr-models.mjs` updates the list.

A word on a scan is corrected in the picture itself, see `src/core/scan`:

1. `look.ts` finds out how the old word was printed: a similar font, the size, the slant, the weight, whether pairs such as “AV” stand closer together, how soft and how dark the letters are.
2. `paper.ts` restores the sheet under the word: its color, shadow and grain. A colored stamp over the word and the line of a form under it count as part of the sheet, see `stamp.ts` and `bars.ts`. An underline belongs to the word itself: it moves with the word, and under a new word it is drawn at the length of that word.
3. `flow.ts` decides where the words stand when the line gets longer or shorter. `lay.ts` draws the new letters and moves the neighbors together with their own dots. On a bent page, for example near the spine of a book, `bend.ts` sees from the neighboring lines how the line curves, and the words follow it.
4. `jpeg.ts` saves the result without compressing the picture again. A JPEG is made of 8×8 squares, and only the squares that changed get new numbers. `mend.ts` saves other kinds of pictures without loss. The rest of the sheet stays as it was, and the old letters are no longer in the file. If the picture itself can't be changed, for example because it is a JPEG 2000, lies on the sheet at an angle or is made of several layers, the corrected area goes on top of it, and the old letters stay underneath.
5. `layer.ts` changes the words in the invisible layer too. The new ones go where the old ones were, so search and copying read the page in the same order.

## Translation and summary

Translation takes three steps:

1. `translatePlan()` in `src/core/ops/translate.ts` finds paragraphs, cells and labels on the pages and remembers how much free space each of them has around it.
2. `src/services/translate.ts` translates them in several background threads (`src/worker/mt.ts`). Language packs exist only in pairs with English, so other pairs go through it. `src/core/phrases.ts` prepares the text and corrects the result: short labels, abbreviations and numbers are what the model spoils most often.
3. `applyTranslation()` erases the original text and lays the translation out in the same place at the same size. A long translation first takes the free space nearby, and only then do the letters get smaller.

Mozilla made the language packs for Firefox. The first 22 come from npm. The other 56 are in this repository, each in a commit of its own under `refs/dict`: `git clone` does not download them, and jsDelivr serves the files by the number of the commit. The list with checksums is in `src/services/mt-models.json`. `node scripts/mt-models.mjs` prepares the packs and updates the list.

The summary makes nothing up: `src/core/ops/digest.ts` picks the most important sentences, dates and amounts from the document, so each of them has a place on a page. Questions are answered by a language model on the user's computer, through Ollama. `src/services/ollama.ts` only talks to the address `127.0.0.1`, does not show the models that Ollama runs on other people's servers, and checks every reference in an answer against the document.

## Signatures from other people

There is no server, so a signature request is written into the PDF itself: who signs, where and what to put there. `src/core/ops/request.ts` is responsible for this. The places are ordinary fields and can be filled in with any program. `src/app/letter.ts` prepares an email draft with the file attached, and `gatherSignatures()` collects the returned copies into one document. If the document itself was changed in one of the copies, it stops and names the page.

The file arrives by email, so `readRequest()` only trusts what looks like a real request.

## Timestamps

A digital signature takes its time from the clock of the computer, and that clock can be wrong. A timestamp comes from an independent server and confirms that the signature already existed by that hour. `src/core/ops/timestamp.ts` writes the request by RFC 3161 and checks the answer, `stampTime()` in `desktop/web.mjs` sends it. The server only gets a fingerprint of the signature.

The answer goes into the space reserved for the signature. The signed parts of the file don't change, so the signature stays valid. Browsers don't let pages talk to such servers, that is why only the desktop app has this setting.

## Where else files come from

**A link.** `src/services/links.ts` turns a sharing link from Google Drive, Dropbox, Yandex Disk or SharePoint into the address of the file itself. In the browser, the site has to allow such requests. The desktop app does not have this limit.

**A phone.** The desktop app shows a QR code, and the phone opens the page `phone.html` with it. The key is in the address after the hash sign, and the browser never sends that part over the network. The content is encrypted both ways with AES-256-GCM. The server in `desktop/phone.mjs` lives only while the window with the code is open and answers one phone.

**A scanner.** `desktop/scan.mjs` gathers all scanners into one list. The ones in the local network are found by `desktop/mdns.mjs` and operated by `desktop/escl.mjs`, with no drivers: they speak eSCL, also known as AirScan. A scanner with a cable answers through the system. On Windows `desktop/wia.mjs` reaches its driver with the help of a small program, `desktop/win/Scan.cs`. On Linux `desktop/sane.mjs` runs `scanimage` from SANE. On macOS only network scanners work.

**File Explorer.** The user turns on the right-click menu in Settings. `desktop/explorer.mjs` writes it to this user's part of the registry, administrator rights are not needed. The same setting and the uninstaller remove it.

## The Windows installer

electron-builder makes an ordinary NSIS installer, but the window that people see is a separate small program from `desktop/installer`. It is written in C# with WPF, both are part of every Windows 10 and 11, so there is nothing to install for a build. `desktop/installer.nsh` starts it, and the window asks what is needed and runs the same installer with the `/S` key. Files, shortcuts and the registry stay the installer’s job, the window only shows how far it has got. The uninstaller works the same way. Both windows use the language chosen in the app’s settings, or else the one chosen at installation, or else the one of Windows.

| File | What is in it |
| --- | --- |
| `Face.cs` | the pages of the window and the order in which they come |
| `Wordmark.cs` | the word Listo, whose last letter shows the progress |
| `Job.cs` | the silent run, the progress and the check that the installer file is intact |
| `Machine.cs` | everything the window asks Windows about |
| `Words.cs` | all texts in six languages |

If the window can’t open, the user sees the ordinary NSIS wizard. After changing the window, run `node desktop/installer/build.mjs` and then `desktop/installer/bin/ListoSetup.exe shots <folder>`: it draws every page in all languages and both themes and names the texts that don’t fit. `npm run shots readme` puts the same windows into the README. `tests/setup` installs, updates and removes the real app through this window, on GitHub only.

The app was called Ottisk before version 1.1. The installer recognises it by the `guid` in `electron-builder.yml` and puts Listo in its place, and `desktop/home.mjs` moves the data when Listo starts for the first time.

## PDF/A check

`src/core/archive.ts` checks the main requirements of ISO 19005 parts 1, 2 and 3. A violation it finds is real, but "no violations" is not a verdict yet: only veraPDF checks glyph widths and the contents of fonts. The tool's screen says so too, and this promise must not be stretched.

## Six languages

The Russian text itself is the key of a translation. The other five languages are in `src/i18n`: `en.ts`, `es.ts`, `de.ts`, `fr.ts` and `pt.ts` have the same keys. The app loads only the language it needs.

| In the code | When to use it |
| --- | --- |
| `t('Скачать')` | an ordinary string |
| `` t`Выбрано ${a} из ${b}` `` | a string with values |
| `texts([['auto', 'Сама'], …])` | a table at the module level |
| `plural(n, 'файл', 'файла', 'файлов')` | numbers |
| `t('Поля\|\|на странице')` | one word that needs different translations in different places |
| `colon(t('Файлов'), n)` | a label with its value: French puts a space before the colon |

`npm run i18n -- --check` finds strings without a translation, unused strings in the dictionary and Russian text that nobody wrapped. If a string is Russian on purpose, put `/* ru */` before it. The texts of the app's own dialogs are in `desktop/words.mjs`, the texts of the phone page in `src/phone/words.ts`, and the texts of the installer in `desktop/installer/src/Words.cs`.

Each page of the site is one file for all languages. `[[English||Русский]]` holds two of them, and for the other four the English text is the key in `src/landing/words`. `src/landing/static.ts` picks the language and fills in `{{…}}`. The build writes a folder for every language, such as `de` and `es`, and stops if a translation is missing. The bottom of the page and the script that picks the language and the theme are shared: `foot.html` and `early.html` in `src/landing`. Pages with only text also share `head.html` and `bar.html`. To add such a page, put its file next to `help.html`, its name in `src/landing/pages.ts` and a link to it in `foot.html`. `404.html` has all languages inside, because a server shows one file for every wrong address.

The film on the main page is in `public/film`: one file for wide screens, one for phones and captions in six languages. Until someone starts the film, the page loads only its cover. The translations of the captions are in `scripts/film/promo/subtitles.ts` next to every phrase, and `npm run film site` puts everything in its place.

To add a language, start with the list in `src/i18n/list.ts`. After that `npm run typecheck` and `npm test` name the places where it is still missing.

## Themes

All colors are in `src/ui/tokens.css`, separately for the light and the dark theme. The `data-theme` attribute of `<html>` sets the theme before the first paint. `tests/unit/contrast.test.ts` makes sure that every text is readable on every background: at least 4.5:1 in both themes.

## Editor

Edits are kept apart from the pages: `Doc` in `src/editor/state.ts` holds the original file, the list of objects, erased text and form answers. One such set is one undo step.

Edits get into the file in `settle()` in `src/editor/files.ts`. It calls the `bake` operation in `src/core/ops/bake.ts`, which writes the objects into the pages. The other tools wait for it to finish, so they always take the file with the edits.

What is erased is really gone: the letters and the pieces of pictures leave the page, not just their appearance.

## Viewer

The viewer works with the same `Doc` as the editor: a comment made in one is seen in the other, and they share undo. `src/editor/Stage.tsx` scrolls the pages on both screens. Rotation and two-page view change only what you see: `src/viewer/spread.ts` recalculates the coordinates, the file stays as it was.

Text selection is our own, not the browser’s: `src/viewer/pick.ts` takes the words from PDFium, so a selection can run from page to page even if some of the pages are not drawn yet.

`readExtras()` in `src/core/ops/reading.ts` reads the comments of other programs together with the answers to them. When you change such a comment, it becomes an ordinary object, and the old one leaves the file on saving. `src/editor/reading.ts` remembers where you stopped.

Measuring takes three files. `src/core/measure.ts` turns points on the page into real length and area. `src/viewer/snap.ts` makes the points stick to corners and lines of the drawing. `src/core/measure-pdf.ts` stores the measurements and the scale the way the PDF standard describes them, and reads them from the files of other programs.

## Add a tool

1. Write an operation in `src/core/ops`. It receives a file, settings and `ctx` with the progress of the job, and returns a list of files. Throw errors meant for people through `UserError` and explain in them what to do.
2. Add an entry to `TOOLS` in `src/tools/registry.ts`: a title, one sentence about the result, the settings fields and their defaults. The screen, the search, workflows and the page about the app pick it up by themselves.
3. Draw an icon in `src/ui/pictograms.tsx`.
4. Translate the new strings in all five files of `src/i18n`. `npm run i18n -- --todo` lists them.
5. Add a test to `tests/unit`. The test `tests/e2e/options.spec.ts` turns on every setting by itself and makes sure that the result changes.
6. Run `npm run features` to update the lists of features.

## The desktop app

`desktop/main.mjs` opens the program at the internal address `app://ottisk/`, so headers and security rules work the same way as on the site. The address keeps the name the app had before version 1.1: Chromium stores files and settings under it, and nobody sees it. The page sees neither Node nor the disk. Everything it may do is listed in `desktop/preload.cjs`.

The program can only read or write what the user chose: in a dialog, by dragging or by a double click in its folder. `desktop/access.mjs` keeps the list.

Web pages for "Web page to PDF" open in a separate window without access to the program and its data: `desktop/web.mjs`.

Almost all of the code is shared by the three systems. This is what differs:

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| **How a document arrives from its folder** | as a path on the command line | as an `open-file` event | as a path or a `file://` address on the command line |
| **Menu** | none, everything is in the window | at the top of the screen, `desktop/menu.mjs` | none, everything is in the window |
| **When the window is closed** | the app quits | it stays in the Dock | the app quits |
| **Signature** | none | its own, without a certificate from Apple: the app would not start on an Apple chip without one | not needed |

Once a day `desktop/latest.mjs` asks GitHub for the number of the latest version. It says nothing about the user or the files. A link to the file is only shown if it leads to the Releases of this repository.

When the user clicks “Update”, `desktop/update.mjs` downloads this file and compares its size and SHA-256 checksum with the ones GitHub gave, then compares them once more right before the start. A broken download continues from the same place. What happens next depends on how the app was installed:

| Installed | What happens |
| --- | --- |
| **With the installer on Windows** | Listo closes and starts the installer with the `--update` key. It asks nothing, installs the new version and opens it. If the app is installed for all users, Windows asks for administrator permission |
| **As an AppImage** | the app closes, the new file takes the place of the old one and starts |
| **From the archive, the deb package or on macOS** | Listo shows “Download” instead of “Update”: the browser downloads the file, and the user installs it |
| **From Microsoft Store** | Listo doesn't ask GitHub about new versions: the Store installs them |

`npm run store` makes the package for Microsoft Store from the same finished app, its manifest and icons are in `desktop/store`. Inside, the app learns about the Store from `process.windowsStore`, and a few things are different:

- **The data** is in a folder of its own, `Listo Store`. Windows keeps new files of such apps apart from all others, and if two copies of Listo shared a folder, their databases would damage each other. The first time, `desktop/home.mjs` copies everything made in Listo from the site.
- **The File Explorer menu** is missing: other programs can't see what such an app writes to the registry.
- **The app for PDF** is known to Windows by the name of the package, `storeId` in `desktop/opener.mjs` puts it together.
- **The `listo` command** is declared in the manifest, so there is nothing to turn on.

| Variable | What for |
| --- | --- |
| `LISTO_DATA` | your own folder for data |
| `LISTO_HIDDEN=1` | do not show the window, for tests |
| `LISTO_TEST=1` | do not open the print dialog, do not write to recent files or the registry |
| `LISTO_LATEST`, `LISTO_UPDATE` | what GitHub would answer and where to take the file of the new version, for tests |
| `LISTO_STORE=1` | behave as the app from Microsoft Store, for tests |
| `LISTO_SCAN`, `LISTO_WIA` | the port of a pretend scanner and the helper to use instead of the real one, for tests |
| `LISTO_LANG` | the language of the `listo` command |
| `LISTO_SCREEN` | on Windows, whether a person sees the answers of the command and how wide the console is. The helper `bin\listo.exe` sets it |
| `LISTO_ERRORS` | on macOS, the number of the channel for errors and progress. The script `desktop/unix/listo` sets it |
| `LISTO_PROGRAM`, `LISTO_KEY` | what `bin\listo.exe` starts and which registry key it changes, for tests |
| `LISTO_URL` | open the program from this address instead of `dist`: this is how `npm run desktop:dev` works |
| `SITE_REPO`, `SITE_URL` | at build time: the addresses of the repository and the site, if the hosting did not report them |

## The listo command

[Listo in the terminal](COMMAND-LINE.md) is for people who use the command. This is how it works inside.

The words of a command follow two dashes: `Listo.exe -- merge a.pdf b.pdf`. When `desktop/start.mjs` sees them, it starts `desktop/terminal.mjs` instead of the window. That one opens an invisible page, `terminal.html`, and the same tools do the work there. The page lives in memory only, so it doesn't get in the way of an open window or of other commands.

| File | What is in it |
| --- | --- |
| `src/terminal/options.ts` | takes a command apart. The options, their values and limits come from the settings of the tools, so a new tool works in the terminal right away |
| `src/terminal/help.ts` | help, written from the same settings |
| `src/terminal/work.ts` | finds the files, runs a tool or a workflow, puts the results in their places |
| `desktop/named.mjs` | the files named in the command. The page can't open any others |
| `desktop/command.mjs` | the switch in the settings that turns the command on |
| `desktop/win/Command.cs` | `bin\listo.exe` for Windows. A program with a window can't use the console there, so this helper stands between them. It also adds its folder to PATH |
| `desktop/unix/listo` | a script for macOS and Linux. It lets Chromium work without a screen and keeps the notes that Chromium and macOS write for developers out of the terminal |

Every example in the guide is checked: `tests/unit/command-line.test.ts` reads it and makes sure the program understands the command.

## Work without the internet

During a build `vite.config.ts` writes a list of all files with their fingerprints into `dist/sw.js`. When a new version comes out, the browser downloads only what has changed. If a download breaks off, `src/app/offline.ts` continues it by itself while the page is open. LibreOffice downloads separately, on the first conversion from Word, Excel or PowerPoint, and the PP-OCR models on the first recognition. Language packs for recognition and translation have caches of their own and are not affected by updates. In the desktop app they are ordinary files in the data folder, see `desktop/shelf.mjs`: this way the window and the `listo` command share them.

## Licenses

Only projects with open licenses that can be used together with MIT get into the program. MuPDF and Ghostscript do not fit: their AGPL would extend to all the code. LibreOffice, Bergamot and libheif are separate files, as MPL and LGPL require.

`scripts/licenses.mjs` gathers the license texts on every install and build.
