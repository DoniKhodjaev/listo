/** Описание возможностей на двух языках. Названия и пояснения берутся из самой программы, поэтому не расходятся с ней. */
import { REDACT_LABELS } from '@/app/labels';
import { presets } from '@/app/scenarios';
import { inline as low, plural, setLang, t, type Lang } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { MT_FROM, MT_TO, within } from '@/services/mt-langs';
import { runnable } from '@/terminal/options';
import { BLENDS } from '@/tools/blends';
import { PLACES, TOOLS, toolById } from '@/tools/registry';
import { GROUPS, type Tool } from '@/tools/types';

async function features(lang: Lang): Promise<string> {
  await setLang(lang);
  const ru = lang === 'ru';
  const say = (en: string, rus: string) => (ru ? rus : en);
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
  const anchor = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-');
  const name = (s: string) => say(`“${s}”`, `«${s}»`);
  const bold = (s: string) => `**${s}**`;
  const nothing = say('nothing', 'нечего');

  // У этих инструментов свой экран, и настройки стоят прямо на нём
  const OWN: Record<string, string> = {
    summary: say('number of sentences, by sections, model for a retelling and questions', 'сколько предложений, по разделам, модель для пересказа и вопросов'),
    search: say('whole word, match case, regular expression', 'целое слово, большие и маленькие буквы, регулярное выражение'),
    compare: say('compare appearance too, report in PDF', 'сравнить и по виду, отчёт в PDF'),
    stats: say('table for all files', 'таблица по всем файлам'),
    'read-aloud': say('voice, speed', 'голос, скорость'),
    scan: say('page corners, page look, page size', 'углы листа, вид листа, размер страницы'),
    checksum: say('comparison with a checksum you were sent', 'сверка с суммой, которую вам прислали'),
    'ask-signatures': say('signers, places to sign, date, initials and text, order of signing, due date, message', 'кто подписывает, места для подписи, даты, инициалов и текста, порядок, срок, текст письма'),
    'sign-request': say('your signature, initials and date', 'ваша подпись, инициалы и дата'),
    'check-pdfa': say('version of the standard', 'версия стандарта'),
  };
  // А эти настройки программа показывает, но сайт без них обходится
  const APP: Record<string, string> = { sign: say('timestamp (app only)', 'метка времени (только в программе)') };
  type Label = { label?: string; unit?: string };
  const label = (f: Label) => low(f.label!.replace(/ \(.*?\)/, '')) + (f.unit && /больше|мельче|larger|smaller/.test(f.label!) ? ` (${f.unit})` : '');
  const settings = (x: Tool) => OWN[x.id] ?? ([...new Set(x.fields.filter((f) => f.t !== 'note' && 'label' in f && f.label).map((f) => label(f as Label)).concat(APP[x.id] ?? []))].join(', ') || nothing);
  const group = ([id, title]: readonly [string, string]) => {
    const list = TOOLS.filter((x) => x.group === id);
    return `### ${t(title)}\n\n${table([say('Tool', 'Инструмент'), say('What it does', 'Что делает'), say('Settings', 'Что настраивается')], list.map((x) => [bold(x.title) + (x.desktop ? say(' (app only)', ' (только в программе)') : ''), x.lead, settings(x)]))}`;
  };
  const place = Object.fromEntries(PLACES.map((p) => [p.id, p]));
  const from = MT_FROM.map(([c]) => c);
  const into = MT_TO.map(([c]) => c);
  const tongues = (codes: string[]) => codes.map(within).join(', ');

  const editor: [string, string, string, string][] = [
    ['Править', 'E', 'Rewrites what is already printed: a paragraph, a line or a word. On a recognized scan it changes the letters in the picture itself, with a similar font and the color of the old ones. Text and pictures on the page can be moved.', 'Переписывает то, что уже напечатано: абзац, строку или слово. На распознанном скане меняет буквы в самом снимке: похожим шрифтом и цветом старых. Надписи и картинки страницы можно переставить.'],
    ['Текст', 'T', 'Types on top of the page, adds a date, a check mark or a cross. On a form line the text sits on the line by itself.', 'Пишет поверх страницы, ставит дату, галочку или крестик. На строке бланка текст сам встаёт на линию.'],
    ['Подпись', 'S', 'Adds a signature: draw it with a mouse, finger or pen, type it in a handwriting font or take it from a photo.', 'Ставит подпись. Её рисуют мышью, пальцем или пером, пишут рукописным шрифтом или снимают с фотографии.'],
    ['Печать', 'B', 'Adds a stamp from the builder: round, oval, rectangular or triangular. A real stamp can be cut out of a photo.', 'Ставит печать из конструктора: круглую, овальную, прямоугольную или треугольную. Настоящую печать можно вырезать с фотографии.'],
    ['Картинка', 'I', 'Places a picture, crops it and removes a white background.', 'Вставляет картинку, обрезает её и убирает белый фон.'],
    ['Вырезать', 'X', 'Takes a piece of the page with a frame or freehand. You get a copy with sharp letters, a picture without background or text, and can place it in any open document.', 'Берёт кусок страницы рамкой или от руки. Получается копия с резкими буквами, картинка без фона или текст. Поставить её можно в любой открытый документ.'],
    ['Пометка', 'H', 'Highlights, underlines, strikes out. Works on scans too.', 'Выделяет маркером, подчёркивает, зачёркивает. На скане тоже.'],
    ['Перо', 'P', 'Draws with a pen or a marker and follows the pressure.', 'Рисует ручкой или маркером и учитывает нажим.'],
    ['Фигуры', 'R', 'Rectangle, oval, triangle, star, line, arrows, polyline, check mark, cross.', 'Прямоугольник, овал, треугольник, звезда, линия, стрелки, ломаная, галочка, крестик.'],
    ['Закрасить', 'K', 'Covers an area and on saving deletes everything under it from the file.', 'Закрывает область и при сохранении удаляет из файла всё, что под ней.'],
    ['Заметка', 'N', 'Leaves a comment that opens with a click.', 'Оставляет комментарий, который раскрывается по щелчку.'],
    ['Ссылка', 'L', 'Leads to a website or to another page of the document.', 'Ведёт на сайт или на другую страницу документа.'],
    ['Поле', 'F', 'Creates a form field: one line, several lines, check box, radio button, list, date, number, place for a signature, button.', 'Создаёт поле анкеты: строку, несколько строк, галочку, кружок, список, дату, число, место для подписи, кнопку.'],
  ];

  const reader: [string, string, string, string][] = [
    ['Курсор', 'V', 'Selects text, from one page to the next as well. Next to the selection there are buttons to copy it, highlight it, underline it, strike it out or add a note.', 'Выделяет текст, в том числе с листа на лист. Рядом с выделенным кнопки: скопировать, выделить маркером, подчеркнуть, зачеркнуть, написать заметку.'],
    ['Рука', 'G', 'Moves the page without selecting text.', 'Двигает лист и не выделяет текст.'],
    ['Маркер', 'H', 'Highlights the text you draw over. On a scan it covers a rectangle.', 'Выделяет текст, по которому провели. На скане кладёт прямоугольник.'],
    ['Подчеркнуть', 'U', 'Underlines the text.', 'Проводит линию под текстом.'],
    ['Зачеркнуть', 'S', 'Strikes the text out.', 'Зачёркивает текст.'],
    ['Заметка', 'N', 'Puts a note on the page.', 'Ставит на лист заметку.'],
    ['Перо', 'P', 'Draws freehand and follows the pressure.', 'Рисует от руки и учитывает нажим.'],
    ['Измерить', 'M', 'Measures length and area on a drawing at its scale.', 'Измеряет длину и площадь на чертеже в его масштабе.'],
    ['Ластик', 'D', 'Removes comments you drag over, including those made in other programs.', 'Стирает пометки, по которым провели, в том числе сделанные в других программах.'],
  ];

  const parts: [title: string, body: string][] = [
    [say('Bring files in', 'Как открыть файлы'), `${say(
      'Drag files onto the window, choose them, paste them with Ctrl+V or drop a whole folder. There are other ways too:',
      'Перетащите файлы в окно, выберите их, вставьте через Ctrl+V или положите сразу папку. Есть и другие способы:')}

${table([say('Way', 'Способ'), say('Browser', 'Браузер'), say('App', 'Программа')], [
  [bold(t('По ссылке')), say('if the site allows it', 'если сайт это разрешает'), say('direct links and files shared by link in Google Drive, Dropbox, Yandex Disk or SharePoint, up to 1 GB', 'прямые ссылки и файлы, открытые по ссылке в Google Диске, Dropbox, Яндекс Диске и SharePoint, до 1 ГБ')],
  [bold(t('Со сканера')), say('no', 'нет'), say('from the glass or the document feeder, both sides too, as one PDF. Listo finds network scanners itself, a scanner with a cable works in Windows and Linux', 'со стекла или из лотка, можно с двух сторон, сразу одним PDF. Сетевые сканеры Listo находит сам, сканер с проводом работает в Windows и Linux')],
  [bold(t('С телефона')), say('the scanner opens on the phone itself', 'сканер открывается на самом телефоне'), say('scan the QR code, and photos and files go straight to the desk over your Wi-Fi, encrypted. Files can be sent back to the phone the same way', 'наведите камеру на QR-код, и фото с файлами придут на стол по вашему Wi-Fi в зашифрованном виде. Так же файлы уходят обратно на телефон')],
  [bold(say('With a double click', 'Двойным щелчком')), say('in Chrome and Edge if the site is installed as an app', 'в Chrome и Edge, если сайт поставлен как программа'), say('on a PDF in File Explorer, Finder or your file manager. In Windows, a right-click can also offer to edit, merge, split, compress, recognize or protect a file: turn this on in Settings', 'по PDF в Проводнике, Finder или файловом менеджере. В Windows правая кнопка мыши тоже может предложить править, объединить, разделить, сжать, распознать и защитить файл: это включается в настройках')],
  [bold(say('From a folder', 'Из папки')), say('in Chrome and Edge while the tab is open', 'в Chrome и Edge, пока открыта вкладка'), say('a workflow watches the folder and handles new files by itself', 'сценарий следит за папкой и сам обрабатывает новые файлы')],
])}`],

    [say('Save the result', 'Как сохранить'), `${say(
      'A finished file goes to downloads or straight to a folder. A stack of files can be saved as one archive.',
      'Готовый файл уходит в загрузки или сразу в папку. Пачку файлов можно сохранить одним архивом.')}

${say(
      'A document opened from the disk is saved over the original file with Ctrl+S. The app can do this, and so can the site in Chrome and Edge. A dot next to the name means that the file on the disk does not have the latest edits yet. If another program has changed the file in the meantime, Listo asks before writing over it.',
      'Документ, открытый с диска, по Ctrl+S сохраняется поверх исходного файла. Это умеет программа, а сайт умеет в Chrome и Edge. Точка рядом с именем значит, что последних правок в файле на диске ещё нет. Если файл за это время изменила другая программа, Listo сначала спросит.')}

${say(
      'On a phone, “Share” sends the file to a chat, to email or to another app.',
      'На телефоне кнопка «Поделиться» отправляет файл в чат, в письмо или в другую программу.')}`],

    [say('The site as an app', 'Сайт как программа'), `${say(
      'The site can be installed: it gets its own icon and window and works offline. In Chrome and Edge there is an “Install” button in Settings. On an iPhone, use Share and “Add to Home Screen”. Settings show the steps for your browser.',
      'Сайт можно поставить: у него появятся свой значок и своё окно, а работать он будет и без интернета. В Chrome и Edge для этого есть кнопка «Установить» в настройках. На iPhone откройте меню «Поделиться» и выберите «На экран „Домой“». Настройки сами показывают, что нажать в вашем браузере.')}

${say(
      'The desk, the library and the workflows are shared by all open tabs. While Listo works in the background, the tab title shows how much is done.',
      'Стол, библиотека и сценарии у всех открытых вкладок общие. Пока Listo работает, а вы смотрите другую вкладку, в названии видно, сколько уже сделано.')}`],

    [place.view.title, `${place.view.lead} ${say(
      'A document opens where you stopped reading.',
      'Документ открывается там, где вы остановились.')}

${table([say('Tool', 'Инструмент'), say('Key', 'Клавиша'), say('What it does', 'Что делает')], reader.map(([n, key, en, rus]) => [bold(t(n)), key, say(en, rus)]))}

${say(
      'Comments are saved in the file itself, so Adobe Acrobat and other programs show them too. Comments from other people are listed next to yours: you can recolor them, answer them or delete them. Fields of a ready form are filled in right here.',
      'Пометки записываются в сам файл, и их видят Adobe Acrobat и другие программы. Чужие пометки стоят в одном списке с вашими: их можно перекрасить, удалить и ответить на них. Поля готовой анкеты заполняются прямо здесь.')}

${say(
      'Measure works with length, a polyline and area together with its perimeter. Points snap to the corners and lines of the drawing. Listo takes the scale from the page if it is written there or stored in the file. You can also choose it from a list, type your own or draw a line along a dimension you know. Measurements are saved as ordinary comments that other programs show too, and the list on the left adds up the total length and area.',
      'Инструмент «Измерить» считает длину, ломаную и площадь вместе с периметром. Точки прилипают к углам и линиям чертежа. Масштаб Listo берёт с листа, если он там написан или записан в файле. Его можно и выбрать из списка, и ввести свой, и узнать, проведя линию по известному вам размеру. Измерения сохраняются как обычные пометки, их видят и другие программы, а список слева считает общую длину и площадь.')}

${say(
      'The panel on the left shows the pages, the table of contents and all comments. The view can be changed without touching the file: whole page or full width, two pages side by side, rotation, warm or dark paper, full screen. On a phone, two taps zoom in on that place, and two more take you back. In full screen, tap the right or left side to turn the page and the middle to show the buttons.',
      'Слева открывается панель: листы, оглавление и все пометки. Показ меняется, а файл остаётся прежним: лист целиком или по ширине, разворотами, с поворотом, на тёплой или тёмной бумаге, на весь экран. На телефоне двойное касание приближает это место, ещё одно возвращает прежний вид. На весь экран листают касанием справа или слева, а касание посередине показывает кнопки.')}

${table([say('Keys', 'Клавиши'), say('Action', 'Действие')], [
  [say('Space, Page Down', 'Пробел, Page Down'), say('next screen, with Shift or Page Up the previous one', 'следующий экран, с Shift или Page Up предыдущий')],
  [say('← and →', '← и →'), say('previous and next page', 'предыдущий и следующий лист')],
  ['Home, End', say('beginning and end of the document', 'начало и конец документа')],
  ['F', say('full screen', 'на весь экран')],
  ['Ctrl+F, Ctrl+C, Ctrl+A', say('find, copy the selected text, select everything', 'найти, скопировать выделенное, выделить весь текст')],
  ['Alt+←', say('back after a jump by a link', 'обратно после перехода по ссылке')],
  ['Enter, Backspace, Shift, Ctrl', say('while measuring: finish, remove the last point, keep the line straight, do not snap to the drawing', 'во время измерения: закончить, убрать последнюю точку, вести линию ровно, не прилипать к чертежу')],
  ['Esc', say('put the tool down', 'убрать инструмент')],
])}`],

    [place.editor.title, `${place.editor.lead} ${say(
      'Open as many documents as you like, two of them side by side. Drag a signature, a stamp or a cutout from one document into the other.',
      'Документов можно открыть сколько угодно, два стоят рядом. Подпись, печать или вырезку перетаскивают мышью из одного документа в другой.')}

${table([say('Tool', 'Инструмент'), say('Key', 'Клавиша'), say('What it does', 'Что делает')], editor.map(([n, key, en, rus]) => [bold(t(n)), key, say(en, rus)]))}

${say(
      'Objects can be rotated, flipped, made transparent, placed behind the page text, locked, aligned and spaced evenly. “Repeat on pages” puts the same stamp on every page and can shift it a little each time, as if it were done by hand.',
      'Объекты можно повернуть, отразить, сделать прозрачнее, положить под текст страницы, закрепить, выровнять и разложить поровну. Кнопка «Повторить на страницах» ставит ту же печать на каждый лист и умеет чуть сдвигать её, как если бы ставили рукой.')}

${say(
      'Fields of a ready form are filled in right on the page. Edits survive a reload and can be undone and redone in any order.',
      'Поля готовой анкеты заполняются прямо на странице. Правки переживают перезагрузку, отменяются и возвращаются в любом порядке.')}

${table([say('Keys', 'Клавиши'), say('Action', 'Действие')], [
  ['Ctrl+Z, Ctrl+Y', say('undo, redo', 'отменить, вернуть')],
  ['Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D', say('copy, cut, paste, duplicate. Pictures from the clipboard can be pasted too', 'скопировать, вырезать, вставить, дублировать. Вставить можно и картинку из буфера')],
  ['Ctrl+S, Ctrl+P, Ctrl+F', say('save, print, find in the document', 'сохранить, напечатать, найти в документе')],
  [say('Space or the mouse wheel button', 'Пробел или колёсико мыши'), say('move the page without changing the tool', 'двигать лист, не меняя инструмент')],
  [say('Ctrl and the wheel, two fingers', 'Ctrl и колёсико, два пальца'), say('zoom', 'приблизить')],
  [say('Arrows', 'Стрелки'), say('nudge the object', 'подвинуть объект')],
  [say('[ and ]', '[ и ]'), say('send back or bring forward, with Shift all the way', 'опустить или поднять объект, с Shift сразу до края')],
  ['Shift', say('straight line, equal sides', 'ровная линия, равные стороны')],
])}

${say('On a Mac, press ⌘ instead of Ctrl, and ⇧⌘Z to redo.', 'На Mac вместо Ctrl нажимайте ⌘, а чтобы вернуть отменённое, ⇧⌘Z.')}`],

    [place.pages.title, `![${say('Pages of five documents on one desk', 'Листы пяти документов на одном столе')}](../src/landing/img/${lang}/pages-light.webp)

${place.pages.lead} ${say(
      'Rotate, repeat or delete pages, add blank ones or move some into a new document. A double click opens the page large.',
      'Листы можно повернуть, повторить, удалить, вставить пустые и вынести в новый документ. Двойной щелчок открывает лист крупно.')}`],

    [place.scenario.title, `![${say('A workflow of four steps: straighten the scan, remove blank pages, recognize text, compress', 'Сценарий из четырёх шагов: выровнять скан, убрать пустые страницы, распознать текст, сжать')}](../src/landing/img/${lang}/workflow-light.webp)

${place.scenario.lead} ${say(
      'An error in one file does not stop the others. A workflow can watch a folder, and new files are handled by themselves. Ready workflows:',
      'Ошибка в одном файле не останавливает остальные. Сценарий можно привязать к папке: новые файлы обработаются сами. Готовые маршруты:')}

${presets().map((s) => `- ${bold(s.name)}: ${s.steps.map((x) => low(toolById(x.tool)!.title)).join(', ')}`).join('\n')}

${say('Your own workflows can be saved to a file and given to someone else.', 'Свои сценарии сохраняются в файл, их можно передать другому человеку.')}`],

    [say('The command line', 'Командная строка'), `${say(
      `The \`listo\` command works without the app window: from a terminal, on a schedule or from your own script. It runs ${runnable().length} of the ${TOOLS.length} tools and all workflows, and takes files, folders and patterns such as \`*.pdf\`. It comes with the desktop app; the site does not have it.`,
      `Команда \`listo\` работает без окна программы: из терминала, по расписанию или из вашего скрипта. Ей доступны ${runnable().length} ${plural(runnable().length, 'инструмент', 'инструмента', 'инструментов')} из ${TOOLS.length} и все сценарии, а берёт она файлы, папки и маски вроде \`*.pdf\`. Команда есть в приложении для компьютера, на сайте её нет.`)}

\`\`\`sh
listo compress ${say('reports -o small', 'отчёты -o сжатые')}
listo run "${presets()[0]!.name}" ${say('scans -o done', 'сканы -o готово')}
\`\`\`

${say('How to turn it on and write commands: [Listo in the terminal](COMMAND-LINE.md).', 'Как её включить и как писать команды: [Listo в терминале](COMMAND-LINE.ru.md).')}`],

    [say('Tools', 'Инструменты'), GROUPS.map(group as never).join('\n\n')],

    [say('Signatures from other people', 'Подписи других людей'), say(
      `1. ${name(toolById('ask-signatures')!.title)}: add the signers, mark who signs where, set the order and the due date if you need them. Listo prepares an email draft with the file attached; you send it from your own mail program.
2. ${name(toolById('sign-request')!.title)}: the other person opens the file in Listo, goes through the marked places and sends the signed copy back. No account is needed.
3. ${name(toolById('gather-signatures')!.title)}: put the returned copies together. Listo moves the signatures into one file, adds a page that says who signed and when, and stops if the text of a copy was changed, naming the page.

These are drawn signatures. To protect the file with a digital signature as well, use ${name(toolById('sign')!.title)}.`,
      `1. ${name(toolById('ask-signatures')!.title)}: впишите подписантов, отметьте, где кому подписать, при желании задайте порядок и срок. Listo готовит черновик письма с вложенным файлом, отправляете вы сами из своей почты.
2. ${name(toolById('sign-request')!.title)}: получатель открывает файл в Listo, проходит по отмеченным местам и присылает подписанную копию обратно. Регистрация не нужна.
3. ${name(toolById('gather-signatures')!.title)}: сложите вернувшиеся копии вместе. Listo перенесёт подписи в один файл и добавит лист, где написано, кто и когда подписал. Если в копии изменили сам документ, он остановится и назовёт страницу.

Это нарисованные подписи. Чтобы защитить файл ещё и электронной, возьмите ${name(toolById('sign')!.title)}.`)],

    [say('Blend modes', 'Наложения'), `${say(
      'A stamp, a signature, a picture, a watermark or a whole page can be placed in sixteen ways. These modes are part of the PDF standard, so other programs show the same result.',
      'Печать, подпись, картинку, водяной знак или целую страницу можно наложить шестнадцатью способами. Это режимы из самого стандарта PDF, поэтому другие программы покажут то же самое.')}

${BLENDS.map((b) => `- ${b.title}: ${b.options.map(([, x]) => low(x.replace(/:.*/, ''))).join(', ')}`).join('\n')}

${say('For a stamp over text choose Multiply: the letters stay visible, as under real ink.', 'Для печати поверх текста берите умножение: буквы остаются видны, как под настоящей краской.')}`],

    [say('Recognition languages', 'Языки распознавания'), `${say(
      `Russian and English are built in. The other ${OCR_LANGS.length - 2} are downloaded one at a time and then work offline:`,
      `Русский и английский лежат внутри программы. Остальные ${OCR_LANGS.length - 2} скачиваются по одному и дальше работают без интернета:`)} ${OCR_LANGS.slice(2).map(([, x]) => (ru ? low(x) : x)).join(', ')}.

${name(toolById('redact')!.title)} ${say('finds on the pages by itself:', 'сам находит на страницах:')} ${REDACT_LABELS.map(([, x]) => low(x)).join(', ')}. ${say('You can add your own words.', 'Можно добавить свои слова.')}`],

    [say('Translation languages', 'Языки перевода'), `${say(
      'The translator runs on your computer. Each pair of languages is downloaded once, 12 to 75 MB, and then works offline. Pairs without English go through English.',
      'Переводчик работает на вашем компьютере. Словарь для каждой пары языков скачивается один раз, от 12 до 75 МБ, и дальше работает без интернета. Пары без английского идут через английский.')}

- ${say('Both ways', 'В обе стороны')}: ${tongues(from.filter((c) => into.includes(c)))}
- ${say('Only from', 'Только с этих языков')}: ${tongues(from.filter((c) => !into.includes(c)))}
- ${say('Only into', 'Только на эти')}: ${tongues(into.filter((c) => !from.includes(c)))}`],

    [say('File formats', 'Какие файлы принимает'), table([say('Kind', 'Что'), say('Formats', 'Форматы')], [
      [say('Documents', 'Документы'), say('PDF, including password-protected ones if you know the password', 'PDF, в том числе закрытые паролем, если вы его знаете')],
      [say('Pictures', 'Картинки'), say('JPG, PNG, WebP, GIF, BMP, TIFF, HEIC, AVIF, SVG, CBZ comics', 'JPG, PNG, WebP, GIF, BMP, TIFF, HEIC, AVIF, SVG, комиксы CBZ')],
      ['Word, Excel, PowerPoint', say('DOC, DOCX, RTF, ODT, XLS, XLSX, ODS, PPT, PPTX, ODP. Password-protected DOCX, XLSX and PPTX open too', 'DOC, DOCX, RTF, ODT, XLS, XLSX, ODS, PPT, PPTX, ODP. Файлы DOCX, XLSX и PPTX открываются и под паролем')],
      [say('Text and books', 'Текст и книги'), say('TXT, Markdown, HTML, EPUB, FB2 and FB2.ZIP, EML emails', 'TXT, Markdown, HTML, EPUB, FB2 и FB2.ZIP, письма EML')],
      [say('Archives', 'Архивы'), say('ZIP is unpacked on the desk, CBZ is read as a comic book', 'ZIP раскрывается на столе, CBZ читается как комикс')],
      [say('Tables and data', 'Таблицы и данные'), say('CSV, TSV, form answers in FDF, XFDF and JSON', 'CSV, TSV, ответы анкет FDF, XFDF и JSON')],
      [say('Certificates and fonts', 'Сертификаты и шрифты'), 'PFX, P12, TTF, OTF'],
    ])],

    [say('What Listo can’t do', 'Чего Listo не умеет'), (ru ? [
      ['Подписывать по ГОСТ', 'Электронные подписи здесь RSA. Для КриптоПро нужна отдельная программа с лицензией.'],
      ['Придать нарисованной подписи силу закона', 'Достаточно ли её, зависит от закона и от вашей договорённости со второй стороной.'],
      ['Повторять вёрстку в Word точь-в-точь', 'Текст, таблицы, картинки и ссылки перейдут, сложные колонки придётся поправить руками.'],
      ['Переводить как человек', 'Переводчик передаёт смысл, но в именах и терминах ошибается. Важные бумаги сверьте с оригиналом.'],
      ['Читать почерк', 'Распознавание рассчитано на печатные буквы.'],
      ['Удалять слова со скана правкой', 'В некоторых сканах старые буквы остаются в файле под новыми. Чтобы удалить слова насовсем, сразу закройте их инструментом «Закрасить».'],
      ['Подбирать пароли', 'Зашифрованный файл откроется только с паролем. Старые DOC, XLS и PPT под паролем не откроются: сохраните их в Word или Excel без пароля.'],
      ['Ручаться за чужую подпись', 'Программа видит, менялся ли документ после подписи. Доверять ли тому, кто выдал сертификат, решаете вы.'],
      ['Выдавать справку о соответствии PDF/A', 'Программа готовит файл и сверяет его с требованиями сама. Официальной проверкой, например veraPDF, мы это не подтверждали.'],
      ['Дорисовывать фотографии', 'Убирать фон со снимка, увеличивать его с дорисовкой деталей и искать лица Listo не умеет: для этого нужны отдельные нейросети.'],
    ] : [
      ['Sign with a token or a smart card', 'Digital signatures use a certificate file and RSA. A qualified signature on a device needs its own software.'],
      ['Give a drawn signature legal force', 'Whether it is enough depends on your law and on what you agreed with the other side.'],
      ['Repeat the layout in Word exactly', 'Text, tables, pictures and links carry over, complex columns need fixing by hand.'],
      ['Translate like a person', 'The translator gets the meaning across but makes mistakes in names and terms. Check important papers against the original.'],
      ['Read handwriting', 'Text recognition is made for printed letters.'],
      ['Delete words from a scan by correcting them', 'In some scans the old letters stay in the file under the new ones. To delete words for good, cover them with “Redact” right away.'],
      ['Guess passwords', 'An encrypted file opens only with its password. Old DOC, XLS and PPT files with a password won’t open: save them without it in Word or Excel first.'],
      ['Vouch for someone else’s signature', 'Listo sees whether the document changed after signing. Whether to trust the issuer of the certificate is up to you.'],
      ['Certify PDF/A', 'Listo prepares the file and checks it against the requirements itself. We have not confirmed the result with an official validator such as veraPDF.'],
      ['Invent parts of a photo', 'Listo doesn’t remove photo backgrounds, upscale pictures by adding detail or look for faces: that takes separate neural networks.'],
    ]).map(([a, b]) => `- **${a}.** ${b}`).join('\n')],
  ];

  return `# ${say('What Listo can do', 'Что умеет Listo')}

${say('[Русский](FEATURES.ru.md)', '[English](FEATURES.md)')}

${say(
    `This list is built from the app itself with \`npm run features\`. There are ${TOOLS.length} tools and four large screens: ${PLACES.map((p) => p.title).join(', ')}.`,
    `Список собран из самой программы командой \`npm run features\`. Инструментов ${TOOLS.length}, и ещё четыре больших экрана: ${PLACES.map((p) => `«${p.title}»`).join(', ')}.`)}

${parts.map(([title]) => `- [${title}](#${anchor(title)})`).join('\n')}

${parts.map(([title, body]) => `## ${title}\n\n${body}`).join('\n\n')}
`;
}

// Собираем сразу при загрузке: после неё vite закрывает загрузчик, и словарь уже не подключить
export const DOCS = { en: await features('en'), ru: await features('ru') };
