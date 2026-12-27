// Листок-образец для раздела сайта о переводе: афиша дня открытых дверей. Даты, адрес и мастерская вымышлены.
const css = `
@page { size: A4; margin: 0 }
* { box-sizing: border-box }
body { margin: 0; font: 11.5pt/1.5 Arial, 'Liberation Sans', sans-serif; color: #1d1d1f }
.top { position: relative; height: 78mm; padding: 20mm 20mm 0; background: #0a57c2; color: #fff; overflow: hidden }
.top i { position: absolute; right: 22mm; top: 25mm; width: 34mm; height: 44mm }
.top i:nth-of-type(1) { background: #ffe066; transform: rotate(-15deg) translate(-10mm, 2mm) }
.top i:nth-of-type(2) { background: #f4b393; transform: rotate(-3deg) translate(-3mm, 0) }
.top i:nth-of-type(3) { background: #fff; transform: rotate(9deg) translate(4mm, 1mm) }
h1 { width: 108mm; margin: 0 0 5mm; font-size: 27pt; line-height: 1.12 }
.top p { margin: 0; font-size: 13pt }
main { padding: 11mm 20mm }
.cols { columns: 2; column-gap: 9mm }
.cols p { margin: 0; break-after: column }
h2 { margin: 9mm 0 3mm; font-size: 16pt; color: #0a57c2 }
table { width: 100%; border-collapse: collapse }
th, td { padding: 2.6mm 3mm; border: 0.3mm solid #c7c7cc; text-align: left }
th { background: #e8f0fc }
p { margin: 0 0 3mm }
a { color: #0a57c2 }`;

const page = (x) => `<!doctype html><meta charset="utf-8"><title>${x.title}</title><style>${css}</style>
<div class="top"><i></i><i></i><i></i><h1>${x.title}</h1><p>${x.when}</p></div>
<main><div class="cols">${x.text.map((p) => `<p>${p}</p>`).join('')}</div>
<h2>${x.program}</h2>
<table>${x.rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`).join('')}</table>
<h2>${x.way}</h2><p>${x.path}</p></main>`;

export const LEAFLET = {
  en: page({
    title: 'Open day at the paper workshop',
    when: 'Saturday, 16 January 2027',
    text: [
      'Come and see how paper is made. Our masters will show the whole process and answer your questions. You can make a small notebook yourself and take it home.',
      'The tour lasts forty minutes and starts every hour. Children can come with their parents. Admission is free, but it is better to book a place in advance.',
    ],
    program: 'Program',
    rows: [
      ['Time', 'What happens', 'Where'],
      ['10:00', 'Opening and a short tour', 'Main hall'],
      ['11:30', 'Exhibition of old books', 'Library'],
      ['13:00', 'How to make a book with your own hands', 'Second floor'],
      ['15:00', 'Sale of colored paper', 'Paper shop'],
    ],
    way: 'How to get there',
    path: 'The workshop is a ten-minute walk from the station. There is free parking behind the building. If you have questions, write to <a href="mailto:hello@example.com">hello@example.com</a>.',
  }),
  ru: page({
    title: 'День открытых дверей в бумажной мастерской',
    when: 'Суббота, 16 января 2027 года',
    text: [
      'Приходите посмотреть, как делают бумагу. Мастера покажут каждый шаг: от мокрой массы до готового листа. Вы сможете сделать лист сами и забрать его домой.',
      'Экскурсия длится сорок минут и начинается каждый час. Дети приходят вместе с родителями. Вход бесплатный, но место нужно забронировать заранее.',
    ],
    program: 'Программа',
    rows: [
      ['Время', 'Что будет', 'Где'],
      ['10:00', 'Открытие и короткая экскурсия', 'Главный зал'],
      ['11:30', 'Выставка старых книг', 'Библиотека'],
      ['13:00', 'Как сшить книгу своими руками', 'Второй этаж'],
      ['15:00', 'Продажа цветной бумаги', 'Магазин'],
    ],
    way: 'Как добраться',
    path: 'Мастерская находится в десяти минутах ходьбы от вокзала. За зданием есть бесплатная парковка. Если у вас есть вопросы, напишите на <a href="mailto:hello@example.com">hello@example.com</a>.',
  }),
};
