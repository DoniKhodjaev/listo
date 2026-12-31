# What Listo can do

[Русский](FEATURES.ru.md)

This list is built from the app itself with `npm run features`. There are 95 tools and four large screens: Viewer, Editor, Arrange pages, Workflows.

- [Bring files in](#bring-files-in)
- [Save the result](#save-the-result)
- [The site as an app](#the-site-as-an-app)
- [Viewer](#viewer)
- [Editor](#editor)
- [Arrange pages](#arrange-pages)
- [Workflows](#workflows)
- [The command line](#the-command-line)
- [Tools](#tools)
- [Signatures from other people](#signatures-from-other-people)
- [Blend modes](#blend-modes)
- [Recognition languages](#recognition-languages)
- [Translation languages](#translation-languages)
- [File formats](#file-formats)
- [What Listo can’t do](#what-listo-cant-do)

## Bring files in

Drag files onto the window, choose them, paste them with Ctrl+V or drop a whole folder. There are other ways too:

| Way | Browser | App |
| --- | --- | --- |
| **From a link** | if the site allows it | direct links and files shared by link in Google Drive, Dropbox, Yandex Disk or SharePoint, up to 1 GB |
| **From scanner** | no | from the glass or the document feeder, both sides too, as one PDF. Listo finds network scanners itself, a scanner with a cable works in Windows and Linux |
| **From phone** | the scanner opens on the phone itself | scan the QR code, and photos and files go straight to the desk over your Wi-Fi, encrypted. Files can be sent back to the phone the same way |
| **With a double click** | in Chrome and Edge if the site is installed as an app | on a PDF in File Explorer, Finder or your file manager. In Windows, a right-click can also offer to edit, merge, split, compress, recognize or protect a file: turn this on in Settings |
| **From a folder** | in Chrome and Edge while the tab is open | a workflow watches the folder and handles new files by itself |

## Save the result

A finished file goes to downloads or straight to a folder. A stack of files can be saved as one archive.

A document opened from the disk is saved over the original file with Ctrl+S. The app can do this, and so can the site in Chrome and Edge. A dot next to the name means that the file on the disk does not have the latest edits yet. If another program has changed the file in the meantime, Listo asks before writing over it.

On a phone, “Share” sends the file to a chat, to email or to another app.

## The site as an app

The site can be installed: it gets its own icon and window and works offline. In Chrome and Edge there is an “Install” button in Settings. On an iPhone, use Share and “Add to Home Screen”. Settings show the steps for your browser.

The desk, the library and the workflows are shared by all open tabs. While Listo works in the background, the tab title shows how much is done.

## Viewer

Read a document with a highlighter, notes in the margins, measurements on drawings, search, contents and full screen. A document opens where you stopped reading.

| Tool | Key | What it does |
| --- | --- | --- |
| **Select** | V | Selects text, from one page to the next as well. Next to the selection there are buttons to copy it, highlight it, underline it, strike it out or add a note. |
| **Hand** | G | Moves the page without selecting text. |
| **Highlighter** | H | Highlights the text you draw over. On a scan it covers a rectangle. |
| **Underline** | U | Underlines the text. |
| **Strike through** | S | Strikes the text out. |
| **Note** | N | Puts a note on the page. |
| **Pen** | P | Draws freehand and follows the pressure. |
| **Measure** | M | Measures length and area on a drawing at its scale. |
| **Eraser** | D | Removes comments you drag over, including those made in other programs. |

Comments are saved in the file itself, so Adobe Acrobat and other programs show them too. Comments from other people are listed next to yours: you can recolor them, answer them or delete them. Fields of a ready form are filled in right here.

Measure works with length, a polyline and area together with its perimeter. Points snap to the corners and lines of the drawing. Listo takes the scale from the page if it is written there or stored in the file. You can also choose it from a list, type your own or draw a line along a dimension you know. Measurements are saved as ordinary comments that other programs show too, and the list on the left adds up the total length and area.

The panel on the left shows the pages, the table of contents and all comments. The view can be changed without touching the file: whole page or full width, two pages side by side, rotation, warm or dark paper, full screen. On a phone, two taps zoom in on that place, and two more take you back. In full screen, tap the right or left side to turn the page and the middle to show the buttons.

| Keys | Action |
| --- | --- |
| Space, Page Down | next screen, with Shift or Page Up the previous one |
| ← and → | previous and next page |
| Home, End | beginning and end of the document |
| F | full screen |
| Ctrl+F, Ctrl+C, Ctrl+A | find, copy the selected text, select everything |
| Alt+← | back after a jump by a link |
| Enter, Backspace, Shift, Ctrl | while measuring: finish, remove the last point, keep the line straight, do not snap to the drawing |
| Esc | put the tool down |

## Editor

Edit text, add signatures, stamps, cutouts and overlays right on the page. Open as many documents as you like, two of them side by side. Drag a signature, a stamp or a cutout from one document into the other.

| Tool | Key | What it does |
| --- | --- | --- |
| **Edit** | E | Rewrites what is already printed: a paragraph, a line or a word. On a recognized scan it changes the letters in the picture itself, with a similar font and the color of the old ones. Text and pictures on the page can be moved. |
| **Text** | T | Types on top of the page, adds a date, a check mark or a cross. On a form line the text sits on the line by itself. |
| **Signature** | S | Adds a signature: draw it with a mouse, finger or pen, type it in a handwriting font or take it from a photo. |
| **Stamp** | B | Adds a stamp from the builder: round, oval, rectangular or triangular. A real stamp can be cut out of a photo. |
| **Picture** | I | Places a picture, crops it and removes a white background. |
| **Cut out** | X | Takes a piece of the page with a frame or freehand. You get a copy with sharp letters, a picture without background or text, and can place it in any open document. |
| **Highlight** | H | Highlights, underlines, strikes out. Works on scans too. |
| **Pen** | P | Draws with a pen or a marker and follows the pressure. |
| **Shapes** | R | Rectangle, oval, triangle, star, line, arrows, polyline, check mark, cross. |
| **Redact** | K | Covers an area and on saving deletes everything under it from the file. |
| **Note** | N | Leaves a comment that opens with a click. |
| **Link** | L | Leads to a website or to another page of the document. |
| **Field** | F | Creates a form field: one line, several lines, check box, radio button, list, date, number, place for a signature, button. |

Objects can be rotated, flipped, made transparent, placed behind the page text, locked, aligned and spaced evenly. “Repeat on pages” puts the same stamp on every page and can shift it a little each time, as if it were done by hand.

Fields of a ready form are filled in right on the page. Edits survive a reload and can be undone and redone in any order.

| Keys | Action |
| --- | --- |
| Ctrl+Z, Ctrl+Y | undo, redo |
| Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D | copy, cut, paste, duplicate. Pictures from the clipboard can be pasted too |
| Ctrl+S, Ctrl+P, Ctrl+F | save, print, find in the document |
| Space or the mouse wheel button | move the page without changing the tool |
| Ctrl and the wheel, two fingers | zoom |
| Arrows | nudge the object |
| [ and ] | send back or bring forward, with Shift all the way |
| Shift | straight line, equal sides |

On a Mac, press ⌘ instead of Ctrl, and ⇧⌘Z to redo.

## Arrange pages

![Pages of five documents on one desk](../src/landing/img/en/pages-light.webp)

All pages of all files on one desk: drag them from one document to another. Rotate, repeat or delete pages, add blank ones or move some into a new document. A double click opens the page large.

## Workflows

![A workflow of four steps: straighten the scan, remove blank pages, recognize text, compress](../src/landing/img/en/workflow-light.webp)

A chain of actions that runs on a batch of files with one button. An error in one file does not stop the others. A workflow can watch a folder, and new files are handled by themselves. Ready workflows:

- **Clean up a scan**: straighten scan, remove blank pages, recognize text, compress
- **Get ready to send**: any file to PDF, flatten fields and comments, remove hidden data, compress
- **Stamp contracts**: any file to PDF, stamp and signature, flatten fields and comments
- **Send out a draft**: any file to PDF, watermark, page numbers
- **Hide personal data**: redact data, remove hidden data
- **Handouts for a meeting**: merge, pages per sheet, page numbers
- **Archive**: recognize text, bookmarks, PDF/A for archiving
- **Get text out of scans**: recognize text, PDF to Markdown

Your own workflows can be saved to a file and given to someone else.

## The command line

The `listo` command works without the app window: from a terminal, on a schedule or from your own script. It runs 83 of the 95 tools and all workflows, and takes files, folders and patterns such as `*.pdf`. It comes with the desktop app; the site does not have it.

```sh
listo compress reports -o small
listo run "Clean up a scan" scans -o done
```

How to turn it on and write commands: [Listo in the terminal](COMMAND-LINE.md).

## Tools

### Pages

| Tool | What it does | Settings |
| --- | --- | --- |
| **Merge** | Combines files into one PDF: documents, pictures and tables in any mix. Drag the files to change the order, or use a file's menu. | name of the new file, add a bookmark for each file, start each file on an odd page |
| **Split** | Cuts a document into several files: by pages, chapters, size or a word on the page. | how to split, pages in each file, which pages go into which file, no larger than (MB), text on the first page of each part |
| **Extract pages** | Saves the pages you choose to a new file. | which pages, each page to a separate file |
| **Delete pages** | Removes the pages you don't need and leaves the rest as they are. | which pages to delete |
| **Rotate** | Rotates pages and saves the rotation in the file. | direction, which pages, apply to pages |
| **Reorder pages** | Reverse order, your own list, odd pages first or copies of pages. | order, pages in order, how many times |
| **Interleave pages** | Assembles a double-sided scan: odd pages from the first file, even pages from the second. | name of the new file, the second file runs backwards |
| **Insert blank pages** | Adds blank pages at the beginning, at the end or between pages. | where, after how many pages, after which pages, number of sheets |
| **Pages per sheet** | Puts 2, 4, 6 or more pages on one sheet. | pages per sheet, paper, orientation, order, margins, gap, draw a frame around pages |
| **Booklet** | Rearranges pages so that the sheets fold into a booklet after double-sided printing. | paper, margins, fold margin, the book reads right to left |
| **Poster from sheets** | Enlarges a page and cuts it into sheets you can glue together. | sheets across, sheets down, paper, overlap for gluing, crop marks |
| **Split spreads** | Divides a scanned book spread into two separate pages. | how to split, take from the other half, don't cut the cover and portrait pages, right half first |
| **Crop pages** | Crops the page to its content, by measurements or to a frame you draw. | how to crop, leave around the content, the same on all pages, top, bottom, left, right, erase what's outside the frame, apply to pages |
| **Resize pages** | Brings all pages to one paper size. | paper size, width, height, orientation, content, apply to pages |
| **Add margins** | Adds space around the edges for hole punching, binding or notes. | top, bottom, left, right, mirror on even pages, keep the page size, apply to pages |
| **Join into one long page** | Joins all pages into one long page without breaks. | direction, gap, color of the gaps |
| **Remove blank pages** | Finds blank pages, even with scanner marks, and deletes them. | how much dirt still counts as blank |
| **Remove duplicates** | Compares how pages look and keeps one of each. | how similar |
| **Straighten scan** | Finds the tilt of the lines and levels the page. | apply to pages |

### Edit and design

| Tool | What it does | Settings |
| --- | --- | --- |
| **Watermark** | Puts text or a picture over the pages, once or as a grid. | what to place, text, picture, font, bold, color, layout, position on the page, width, spacing, angle, opacity, blend mode, behind the page text, apply to pages |
| **Page numbers** | Puts numbers in any corner, starting from any number and in any style. | number style, position on the page, start with, font, font size, bold, color, distance from the edge, switch sides on even pages, white background behind the number, apply to pages |
| **Bates numbering** | Continues the count from file to file: handy for case files, archives and appendices. | number style, start with, position on the page, font, font size, color, distance from the edge, white background behind the number |
| **Headers and footers** | Writes the title, date and number in six places, at the top and bottom. | top left, top center, top right, bottom left, bottom center, bottom right, font, font size, color, distance from the edge, separate with a line, apply to pages |
| **Background** | Fills pages with a color or puts a picture behind them, such as a letterhead. | fill with, color, picture, size, opacity, where to put it, apply to pages |
| **Overlay PDF on PDF** | Puts the pages of one file over the pages of another: a letterhead, a signature, edits on a tracing. | file to put on top, where, blend mode, opacity, if it has fewer pages, size, apply to pages |
| **Stamp and signature** | Puts your stamp or signature on many files at once: at a point, in a corner or next to a word such as “Seal”. | stamp or signature, where, position on the page, distance from the edge, next to which text, width, rotation, hand wobble, opacity, blend mode, apply to pages |
| **Page colors** | Makes a document gray, black and white, dark for night reading or darker for printing. | what to do, color, strength, sharpness, apply to pages |
| **Make it look scanned** | Adds a slight tilt, noise and a gray tone, as if the document had been printed and scanned. | angle, noise, black and white scanner, sharpness, keep the text searchable, apply to pages |
| **Flatten fields and comments** | Turns filled-in fields, signatures and comments into a regular part of the page: they can't be moved anymore. | nothing |
| **Layers** | Shows and hides the layers of a drawing, map or mockup and deletes the ones you don't need. | what's visible, delete hidden layers from the file |
| **Remove annotations** | Removes comments, highlights, links and fields. | comments and highlights, links, form fields |
| **Remove pictures or text** | Keeps only what you need on the pages: no pictures, no text or no lines. | what to remove, apply to pages |
| **Find and replace** | Changes text right in the PDF: the new word takes the place of the old one, and the line shifts to fit it. | find, replace with, match case, whole word only, apply to pages |
| **Bookmarks** | Creates bookmarks from the document's headings or from your list. | source, list of bookmarks |
| **Table of contents** | Builds a table of contents from bookmarks or headings and inserts it at the beginning. The lines are working links. | title, font, font size, page numbers |
| **Links** | Makes website and email addresses clickable, removes links or collects them in a table. | what to do |
| **File properties** | Title, author, subject, keywords and how the file opens. | title, author, subject, keywords, open as, erase all properties |
| **Attachments** | Attaches any files to a PDF or extracts the ones already inside. | what to do, files |
| **QR code and barcode** | Places a code with any text. With placeholders every page gets its own code. | code type, what to encode, width, position on the page, distance from the edge, caption under the code, white background, apply to pages |

### Text and recognition

| Tool | What it does | Settings |
| --- | --- | --- |
| **Recognize text** | Reads scans and photos. The page looks the same, but you can search, copy and correct the text or save it to Word. | document languages, what to get, rotate pages that lie on their side, straighten the tilt, remove shadows and gray background while reading, replace the existing text, detail, apply to pages |
| **Translate** | Translates a document and keeps its look: columns, tables, links and colors stay where they were. | document language, translate to, what to get, recognize scans first, apply to pages |
| **Summarize** | Finds key points, dates, amounts, and time periods. With an Ollama model, it also writes summaries and answers questions. | number of sentences, by sections, model for a retelling and questions |
| **Search all files** | Looks for a word or expression in all open documents at once. | whole word, match case, regular expression |
| **Compare two files** | Shows what changed between two versions of a contract or layout. | compare appearance too, report in PDF |
| **File details** | Pages, sizes, words, fonts, pictures and hidden content. | table for all files |
| **Read aloud** | Reads the document with your system's voice and highlights the line. | voice, speed |
| **Redact data** | Deletes phone numbers, card numbers and your own words from the file. It doesn't cover them up, it erases them for good. | find and redact, your own words, replace with, turn pages into images, apply to pages |

### Convert to PDF

| Tool | What it does | Settings |
| --- | --- | --- |
| **Any file to PDF** | Works out the file type by itself: photo, Word, table, email, book or note. Leaves existing PDFs alone. | paper for pictures and text |
| **Images to PDF** | Collects photos and images into a document. Takes JPG, PNG, HEIC, WebP, TIFF, SVG and CBZ comics. | page, orientation, margins, picture, pictures per page, processing, each picture to a separate PDF, file name |
| **Word, Excel, PowerPoint to PDF** | Opens the document with real LibreOffice right on your device and saves it as PDF. | tables: fit each sheet on one page |
| **HTML, Markdown and text to PDF** | Typesets a page, notes or a CSV table with bookmarks and working links. | paper, landscape, margins, font, font size, page numbers, keep the HTML file's own styling, text files in a monospaced font |
| **EPUB and FB2 books to PDF** | Typesets an ebook page by page, with a cover, chapters and bookmarks. | paper, landscape, margins, font, font size, page numbers |
| **EML email to PDF** | Saves an email with its addresses, date and attachments inside a PDF. | paper, landscape, margins, font, font size, page numbers, attach the email's files to the PDF |
| **Website to PDF** (app only) | Opens an address and saves the whole page. Browsers don't allow this, so it only works in the app. | addresses, paper, landscape, print the background, margins |
| **Scan with camera** | Photographs a document or takes a photo, finds the corners of the page and straightens it. | page corners, page look, page size |
| **Printable paper** | Grid, ruled, graph paper, sheet music, a calendar and other pages in any size. | what to print, paper, landscape, year or month, week starts, title, step, margins, line color, number of sheets |

### Convert from PDF

| Tool | What it does | Settings |
| --- | --- | --- |
| **PDF to Word** | Builds paragraphs, tables and lists so that you can edit the document. | keep the pictures, remove headers, footers and page numbers, keep the page breaks of the PDF, which pages |
| **PDF to Excel** | Finds tables and puts them on Excel sheets or in CSV. | format, what to extract, write numbers as numbers, separator, which pages |
| **PDF to PowerPoint** | Every page becomes a slide, either with text you can edit or as a picture. | slides, picture sharpness, which pages |
| **PDF to images** | Every page becomes a PNG, JPG or WebP. You can also get one long image. | format, what to get, sharpness, quality, color, transparent background, which pages |
| **Extract images** | Saves photos and drawings from the document in their original quality. | skip smaller than (px), which pages |
| **PDF to text** | Saves plain text, either in paragraphs or line by line as on the page. | text layout, remove headers, footers and page numbers, mark where pages start, which pages |
| **PDF to HTML** | Makes a web page: an exact copy of the PDF or a simple one that adapts to the screen. | type, keep the pictures, remove headers, footers and page numbers, which pages |
| **PDF to Markdown** | Headings, lists and tables in markup for notes and AI tools. | keep the pictures, remove headers, footers and page numbers, which pages |
| **PDF to EPUB book** | Turns a document into a book whose text adapts to the reader. | title, author, keep the pictures, remove headers, footers and page numbers |
| **PDF/A for archiving** | Prepares the file for long-term storage: fonts and colors inside, nothing external. | level |

### Security and signing

| Tool | What it does | Settings |
| --- | --- | --- |
| **Add password** | Encrypts the file and, if needed, blocks printing, copying and editing. | password to open, password to lift restrictions, printing, allow copying text, allow editing, allow comments, allow filling in fields, allow rearranging pages, encryption |
| **Remove password** | Removes restrictions and the password. If the file needs a password to open, you have to know it. | nothing |
| **Sign with a certificate** | Adds a digital signature: any change made after it will be noticed. | certificate, certificate password, mark on the page, signature picture, page, corner, width, distance, reason, location, timestamp (app only) |
| **Request signatures** | Marks who signs where and prepares an email with the file. No account or server needed. | signers, places to sign, date, initials and text, order of signing, due date, message |
| **Sign a request** | Takes you through every place marked for you in the file you received. | your signature, initials and date |
| **Collect signatures** | Combines the signatures from returned copies into one file and adds a page showing who signed and when. | nothing |
| **Verify signature** | Shows who signed the file, when, and whether it was changed afterwards. | nothing |
| **Create certificate** | Makes a personal certificate for signing PDFs among people who know you. | first and last name, company, email, valid for, password for the file |
| **Remove hidden data** | Removes the author, scripts, attachments and invisible text from the file before you send it. | author, dates and program, scripts and automatic actions, attached files, comments, links, invisible text, internal markup and thumbnails |
| **Check PDF/A** | Compares the file with the archive standard and shows what to fix. | version of the standard |
| **Checksum** | Calculates SHA-256 so you can make sure a file wasn't swapped. | comparison with a checksum you were sent |

### Forms

| Tool | What it does | Settings |
| --- | --- | --- |
| **Fill in a form** | Opens the PDF in the editor: type into the fields right on the page, or anywhere if there are none. | nothing |
| **Make fillable** | Finds blank lines, boxes and checkboxes in a form and turns them into fields. The PDF can then be filled in with any app. | blank lines, boxes and table cells, checkboxes and circles, apply to pages |
| **Fill from a table** | Takes a form and an Excel table and makes a document for every row: diplomas, contracts, passes. | excel or CSV table, file names, what to get, flatten so that it can't be changed |
| **Collect answers** | Copies the filled-in fields from a batch of forms into one table. | format |
| **Load answers** | Fills in the fields from an FDF, XFDF or JSON file, or from the first row of a table. | file with answers, flatten into the page |
| **Clear or lock fields** | Erases answers, locks the fields or unlocks them again. | what to do |

### Size and repair

| Tool | What it does | Settings |
| --- | --- | --- |
| **Compress** | Makes the file smaller: recompresses images, removes duplicates and leftovers. Text stays text. | how much, no larger than (MB), picture sharpness, image quality, make images gray, scans: store the letters separately from the background |
| **Repair** | Recovers a file that doesn't open or opens with an error. | nothing |
| **Prepare for the web** | The first page opens right away, without waiting for the whole file. | nothing |
| **Pages to images inside the PDF** | Every page becomes an image: it looks the same everywhere and is hard to edit. | sharpness, color, quality, keep the text searchable, apply to pages |

### Images

| Tool | What it does | Settings |
| --- | --- | --- |
| **Compress images** | Makes the file smaller with no visible difference, or fits it into the size you need. | compress, quality, maximum file size, format, longer side, keep date, location, and camera model |
| **Resize images** | By percentage, by the longer side, or to the exact pixel. | resize, new size, longer side, width, height, if the proportions differ, enlarge smaller images, keep date, location, and camera model |
| **Crop images** | Cuts out the part you frame, or removes empty margins for you. | what to do, shape |
| **Rotate images** | Rotates and flips images, even a hundred at once. | rotation, flip |
| **Convert images** | Converts HEIC, WebP, AVIF, TIFF, SVG, GIF, and BMP to a format that opens anywhere. | convert to, quality, color for transparent areas |
| **Watermark images** | Marks photos with text or a logo, with every blend mode. | what to place, text, picture, font, bold, color, layout, position in the image, width, spacing, angle, opacity, blend mode |
| **Hide part of an image** | Covers or blurs faces, plate numbers, and messages. What is hidden cannot be recovered from the file. | hide with, color, how much stays visible, oval, handy for faces |

### Workspace

| Tool | What it does | Settings |
| --- | --- | --- |
| **Rename by content** | Names files by a template: from the document's text, the date or a running number. | name template |

## Signatures from other people

1. “Request signatures”: add the signers, mark who signs where, set the order and the due date if you need them. Listo prepares an email draft with the file attached; you send it from your own mail program.
2. “Sign a request”: the other person opens the file in Listo, goes through the marked places and sends the signed copy back. No account is needed.
3. “Collect signatures”: put the returned copies together. Listo moves the signatures into one file, adds a page that says who signed and when, and stops if the text of a copy was changed, naming the page.

These are drawn signatures. To protect the file with a digital signature as well, use “Sign with a certificate”.

## Blend modes

A stamp, a signature, a picture, a watermark or a whole page can be placed in sixteen ways. These modes are part of the PDF standard, so other programs show the same result.

- Basic: normal, multiply
- Darker: darken, color burn
- Lighter: screen, lighten, color dodge
- Contrast: overlay, soft light, hard light
- Difference: difference, exclusion
- Color: hue, saturation, color, luminosity

For a stamp over text choose Multiply: the letters stay visible, as under real ink.

## Recognition languages

Russian and English are built in. The other 57 are downloaded one at a time and then work offline: Ukrainian, Belarusian, Kazakh, Uzbek (Latin), Uzbek (Cyrillic), Kyrgyz, Tajik, Tatar, Azerbaijani, Armenian, Georgian, German, French, Spanish, Italian, Portuguese, Polish, Czech, Slovak, Dutch, Swedish, Norwegian, Danish, Finnish, Estonian, Latvian, Lithuanian, Hungarian, Romanian, Bulgarian, Serbian (Cyrillic), Serbian (Latin), Croatian, Slovenian, Greek, Turkish, Hebrew, Arabic, Persian, Hindi, Thai, Vietnamese, Indonesian, Chinese (Simplified), Chinese (Traditional), Japanese, Korean, Latin, Catalan, Galician, Basque, Bosnian, Albanian, Icelandic, Afrikaans, Malay, Filipino.

“Redact data” finds on the pages by itself: phone numbers, email addresses, card numbers, IBAN accounts, dates, amounts of money, Russian passports, Russian SNILS numbers, Russian tax IDs (INN), Russian bank accounts, US Social Security numbers, Spanish DNI, NIE and CIF numbers, German tax and social insurance numbers, French social security numbers, Brazilian CPF and CNPJ numbers. You can add your own words.

## Translation languages

The translator runs on your computer. Each pair of languages is downloaded once, 12 to 75 MB, and then works offline. Pairs without English go through English.

- Both ways: Afrikaans, Albanian, Basque, Belarusian, Bosnian, Bulgarian, Catalan, Croatian, Czech, Danish, Dutch, English, Estonian, Filipino, Finnish, French, Galician, German, Greek, Hungarian, Icelandic, Indonesian, Italian, Latvian, Lithuanian, Malay, Norwegian, Polish, Portuguese, Romanian, Russian, Serbian, Slovak, Slovenian, Spanish, Swedish, Turkish, Ukrainian, Vietnamese
- Only from: Chinese, Japanese, Korean
- Only into: Azerbaijani

## File formats

| Kind | Formats |
| --- | --- |
| Documents | PDF, including password-protected ones if you know the password |
| Pictures | JPG, PNG, WebP, GIF, BMP, TIFF, HEIC, AVIF, SVG, CBZ comics |
| Word, Excel, PowerPoint | DOC, DOCX, RTF, ODT, XLS, XLSX, ODS, PPT, PPTX, ODP. Password-protected DOCX, XLSX and PPTX open too |
| Text and books | TXT, Markdown, HTML, EPUB, FB2 and FB2.ZIP, EML emails |
| Archives | ZIP is unpacked on the desk, CBZ is read as a comic book |
| Tables and data | CSV, TSV, form answers in FDF, XFDF and JSON |
| Certificates and fonts | PFX, P12, TTF, OTF |

## What Listo can’t do

- **Sign with a token or a smart card.** Digital signatures use a certificate file and RSA. A qualified signature on a device needs its own software.
- **Give a drawn signature legal force.** Whether it is enough depends on your law and on what you agreed with the other side.
- **Repeat the layout in Word exactly.** Text, tables, pictures and links carry over, complex columns need fixing by hand.
- **Translate like a person.** The translator gets the meaning across but makes mistakes in names and terms. Check important papers against the original.
- **Read handwriting.** Text recognition is made for printed letters.
- **Delete words from a scan by correcting them.** In some scans the old letters stay in the file under the new ones. To delete words for good, cover them with “Redact” right away.
- **Guess passwords.** An encrypted file opens only with its password. Old DOC, XLS and PPT files with a password won’t open: save them without it in Word or Excel first.
- **Vouch for someone else’s signature.** Listo sees whether the document changed after signing. Whether to trust the issuer of the certificate is up to you.
- **Certify PDF/A.** Listo prepares the file and checks it against the requirements itself. We have not confirmed the result with an official validator such as veraPDF.
- **Invent parts of a photo.** Listo doesn’t remove photo backgrounds, upscale pictures by adding detail or look for faces: that takes separate neural networks.
