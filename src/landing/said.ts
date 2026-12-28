/** Что страница сайта говорит сама, пока на ней щёлкают и печатают. Ключ: английский текст, рядом русский. Остальные языки в папке words, нужный static.ts кладёт в саму страницу. */
export const SAID = {
  You: 'Вы',
  signed: 'подписано',
  waiting: 'ждёт подписи',
  'paper and board * Bristol': 'мастерская бумаги * город Тверь',
  'Matches: {0}': 'Совпадений: {0}',
  'Not on this scan. Try a part of the word.': 'Такого на скане нет. Попробуйте часть слова.',
  'Opening “{0}”': 'Открываю «{0}»',
  'Opening {0} files': 'Открываю файлов: {0}',
  '“{0}” is empty, there is nothing to open.': 'Файл «{0}» пустой, открывать в нём нечего.',
  'Could not read “{0}”. Check that the file is still there, downloaded from the cloud and not in use by another program.': 'Не удалось прочитать «{0}». Проверьте, что файл на месте, скачан из облака и не занят другой программой.',
  'The browser did not let this page hand the file over. That happens in private windows. Open Listo and drop the file there.': 'Браузер не дал передать файл в программу. Так бывает в личном режиме. Откройте Listo и положите файл там.',
  'There are no files in this folder that Listo can open.': 'В папке нет файлов, которые открывает Listo.',
  'This folder could not be read.': 'Не удалось прочитать папку.',
  'The film did not open. Check the connection and try again.': 'Ролик не открылся. Проверьте связь и попробуйте ещё раз.',
} as const;
export type Said = keyof typeof SAID;
