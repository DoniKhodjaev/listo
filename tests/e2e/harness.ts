// Загружается прямо в страницу приложения: те же операции, что и у кнопок, но без кликов.
import { runTool } from '@/app/run';
import { PDFDocument, PDFHexString, PDFName, PDFString, rgb, type PDFRef } from '@cantoo/pdf-lib';
import { SAMPLES } from '@/app/samples';
import { newPdf, savePdf } from '@/core/doc';
import type { PdfFile } from '@/core/env';
import { htmlToPdf } from '@/services/dom2pdf';
import { areaKey, TOOLS, toolById } from '@/tools/registry';
import type { Opts } from '@/tools/types';
import { call } from '@/worker/client';

const text = (s: string) => new TextEncoder().encode(s);
const quiet = { progress() {} };

export async function picture(w = 900, h = 620): Promise<Uint8Array> {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  g.fillStyle = '#dfe8e4';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#2b3fa8';
  g.beginPath();
  g.arc(w / 2, h / 2, h / 3, 0, 7);
  g.fill();
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** Снимок с телефона: 12 мегапикселей и зерно, которое плохо сжимается */
async function snapshot(seed: number): Promise<Uint8Array> {
  const c = new OffscreenCanvas(4000, 3000);
  const g = c.getContext('2d')!;
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `hsl(${(i * 47 + seed * 60) % 360} 45% ${30 + ((i * 13) % 50)}%)`;
    g.fillRect((i * 733 + seed * 91) % 4000, (i * 389) % 3000, 90, 70);
  }
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
}

/** Word с шестью такими снимками: на нём LibreOffice просит больше всего потоков */
export async function photoReport(): Promise<PdfFile> {
  const { Document, ImageRun, Packer, Paragraph } = await import('docx');
  const shots = await Promise.all([0, 1, 2, 3, 4, 5].map(snapshot));
  const children = shots.flatMap((data, i) => [new Paragraph(`Фото ${i + 1}`), new Paragraph({ children: [new ImageRun({ data, type: 'jpg', transformation: { width: 560, height: 420 } })] })]);
  return { name: 'Отчёт с фото.docx', bytes: new Uint8Array(await (await Packer.toBlob(new Document({ sections: [{ children }] }))).arrayBuffer()) };
}

/** Панорама с пометками камеры: широкая, чтобы было что уменьшать, и невысокая, чтобы не ждать */
async function pano(): Promise<Uint8Array> {
  const c = new OffscreenCanvas(4000, 360);
  const g = c.getContext('2d')!;
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `hsl(${(i * 47) % 360} 45% ${30 + ((i * 13) % 50)}%)`;
    g.fillRect((i * 733) % 4000, (i * 389) % 360, 60, 26);
  }
  const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 1 })).arrayBuffer());
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x0f, 0, 2, 0, 0, 0, 4, 0x43, 0x41, 0x4d, 0, 0, 0, 0, 0];
  return new Uint8Array([...b.subarray(0, 2), 0xff, 0xe1, 0, exif.length + 2, ...exif, ...b.subarray(2)]);
}

/** Знак на прозрачном */
async function logo(): Promise<Uint8Array> {
  const c = new OffscreenCanvas(420, 300);
  const g = c.getContext('2d')!;
  g.fillStyle = '#0071e3';
  g.beginPath();
  g.arc(210, 150, 90, 0, 7);
  g.fill();
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

/** Лист со сканера, который уже распознан: снимок лежит прямо на странице, поверх него невидимые слова, их размер угадан примерно */
async function recognized(src: PdfFile, name: string): Promise<PdfFile> {
  const [r] = await call('rasterize', [src, { dpi: 200, look: 'scan', quality: 0.85, keepText: false, tilt: 0, noise: 0.2, grayScan: true }]);
  const shot = (await call('pickImage', [{ name: 'x', bytes: r.bytes }, 0, 0]))!;
  const { View } = await import('@/worker/views');
  const v = await View.open(src);
  const words = (await v.lines(0)).flatMap((l) => l.words).map(({ text, x, y, w, h, by, size }) => ({ text, x, y, w, h, by, size: size * 1.12 }));
  const { width, height } = v.pages[0];
  v.close();
  const d = await newPdf();
  const page = d.addPage([width, height]);
  page.drawImage(await d.embedJpg(shot.bytes), { x: 0, y: 0, width, height });
  const { bytes } = await call('applyOcr', [{ name: 'x', bytes: await savePdf(d) }, { pages: [{ index: 0, words, trust: 95 }], replace: false }]);
  return { name, bytes };
}

const cache = new Map<string, Promise<PdfFile>>();
export function sample(kind: string): Promise<PdfFile> {
  let p = cache.get(kind);
  if (!p) cache.set(kind, (p = make(kind)));
  return p;
}

async function make(kind: string): Promise<PdfFile> {
  const doc = async (html: string, name: string): Promise<PdfFile> => ({ name, bytes: await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: true }, quiet) });
  switch (kind) {
    case 'pdf': return doc(SAMPLES.ru.html, 'Договор.pdf');
    case 'long': {
      const a = await sample('pdf');
      const [r] = await call('merge', [[a, a, a], { bookmarks: true, padOdd: false }]);
      return { name: 'Три договора.pdf', bytes: r.bytes };
    }
    // Десять листов, которые узнают по ширине
    case 'ladder': {
      const d = await newPdf();
      for (let i = 1; i <= 10; i++) d.addPage([200 + i * 10, 300]);
      return { name: 'Листы.pdf', bytes: await savePdf(d) };
    }
    case 'plan': {
      // Чертёж в масштабе 1:100: две комнаты, 5,0 и 3,4 метра в ширину, 5,6 в глубину, и окно под углом
      const d = await PDFDocument.load((await doc('<h1>План первого этажа</h1><p>М 1:100</p>', '')).bytes);
      const page = d.getPage(0);
      const m = 1000 / 100 * (72 / 25.4);
      const top = page.getHeight() - 300;
      const wall = (x: number, y: number, x2: number, y2: number) => page.drawLine({ start: { x: 100 + x * m, y: top - y * m }, end: { x: 100 + x2 * m, y: top - y2 * m }, thickness: 1.4, color: rgb(0.12, 0.12, 0.13) });
      page.drawRectangle({ x: 100, y: top - 5.6 * m, width: 8.4 * m, height: 5.6 * m, borderWidth: 1.4, borderColor: rgb(0.12, 0.12, 0.13) });
      wall(5, 0, 5, 5.6);
      wall(8.4, 0, 10.4, 1.5);
      return { name: 'План этажа.pdf', bytes: await savePdf(d) };
    }
    case 'book': {
      // Книга, которую уже читали: главы, ссылки, фотография и чужие пометки
      const parts = ['Как устроен лист', 'Печать и бумага', 'Поля и переплёт', 'Шрифт и строка', 'Что читать дальше'];
      const words = ['Лист бумаги делят на поля и полосу набора: в полосе стоит текст, на полях место для пальцев и пометок.', 'Длина строки влияет на то, легко ли глазу найти начало следующей: удобнее всего от сорока до семидесяти знаков.', 'Чем плотнее бумага, тем меньше просвечивает оборот, но тем толще и тяжелее получается книга.', 'Хорошая страница не заставляет думать о себе: читатель помнит мысль, а не то, как она была набрана.'];
      const photo = URL.createObjectURL(new Blob([(await picture(1200, 700)) as BlobPart], { type: 'image/png' }));
      const base = await doc(`<h1>Книга о книгах</h1><p>Начните <a href="#p4">с главы о шрифте</a> или загляните на <a href="https://example.com/books">страницу издательства</a>.</p>${parts.map((h, i) => `<h2 id="p${i + 1}">${h}</h2>${i === 1 ? `<p><img src="${photo}" style="width:100%"></p>` : ''}${Array.from({ length: 16 }, (_, k) => `<p>${words[(i + k) % 4]} ${words[(i + k + 1) % 4]}</p>`).join('')}`).join('')}`, 'Книга о книгах.pdf');
      URL.revokeObjectURL(photo);
      const d = await PDFDocument.load(base.bytes);
      const put = (page: number, dict: Record<string, unknown>) => {
        const ref = d.context.register(d.context.obj({ Type: 'Annot', F: 4, M: PDFString.of("D:20261203140500+03'00'"), ...dict } as never));
        d.getPage(page).node.addAnnot(ref);
        return ref;
      };
      const say = (t: string) => PDFHexString.fromText(t);
      const view = await (await import('@/worker/views')).View.open(base);
      const line = (await view.lines(1))[3];
      view.close();
      const [y, h] = [d.getPage(1).getHeight() - line.y, line.h];
      const quad = [line.x, y, line.x + line.w, y, line.x, y - h, line.x + line.w, y - h];
      const look = d.context.register(d.context.stream(`/G gs 0.65 0.89 0.63 rg ${line.x} ${y - h} ${line.w} ${h} re f`, { Type: 'XObject', Subtype: 'Form', BBox: [line.x, y - h, line.x + line.w, y], Resources: { ExtGState: { G: { BM: 'Multiply' } } } } as never));
      const mark = put(1, { Subtype: 'Highlight', Rect: [line.x, y - h, line.x + line.w, y], QuadPoints: quad, C: [0.65, 0.89, 0.63], T: say('Анна Петрова'), Contents: say('Это стоит вынести в начало'), AP: { N: look } });
      put(1, { Subtype: 'Text', Rect: [line.x, y - h, line.x + 20, y], F: 30, IRT: mark, T: say('Пётр'), Contents: say('Согласен') });
      put(2, { Subtype: 'Text', Rect: [520, 700, 540, 720], Name: 'Note', C: [1, 0.79, 0.87], T: say('Анна Петрова'), Contents: say('Проверить цифры') });
      return { name: base.name, bytes: await d.save() };
    }
    case 'form': {
      const base = { page: 0, w: 200, h: 24 };
      const bytes = await call('bake', [await sample('pdf'), {
        erase: {}, assets: {},
        objects: [
          { ...base, id: '1', kind: 'field', type: 'text', name: 'Фамилия', x: 60, y: 700, value: 'Иванов' },
          { ...base, id: '2', kind: 'field', type: 'check', name: 'Согласен', x: 60, y: 740, w: 18, h: 18 },
          { ...base, id: '3', kind: 'field', type: 'select', name: 'Город', x: 300, y: 700, options: ['Тверь', 'Казань'] },
        ],
      }]);
      return { name: 'Анкета.pdf', bytes };
    }
    case 'paper-form': return doc(`<h1>Заявление</h1><p>Прошу принять меня на работу с «____» ______________ 20____ г.</p><p>Телефон: ______________________</p>
      <table><tr><td>Фамилия, имя</td><td></td></tr><tr><td>Адрес</td><td></td></tr></table><p>Нужно общежитие: ☐ да ☐ нет</p><p>Дата: ______________ Подпись: ____________________</p>`, 'Заявление.pdf');
    case 'blank-form': return doc('<h1>Грамота</h1><p>Награждается {{Имя}} за {{Место}} место</p>', 'Бланк.pdf');
    case 'scan': {
      const [r] = await call('rasterize', [await sample('pdf'), { dpi: 200, look: 'scan', quality: 0.85, keepText: false, tilt: 0.4, noise: 0.2, grayScan: true }]);
      return { name: 'Скан.pdf', bytes: r.bytes };
    }
    case 'read-scan': return recognized(await sample('pdf'), 'Распознанный скан.pdf');
    case 'lined-scan': {
      // Такой же лист, и заголовок на нём подчёркнут
      const src = await sample('pdf');
      const v = await (await import('@/worker/views')).View.open(src);
      const [{ x, w, by }] = await v.lines(0);
      v.close();
      const d = await PDFDocument.load(src.bytes);
      const page = d.getPage(0);
      const y = page.getHeight() - by - 2.6;
      page.drawLine({ start: { x, y }, end: { x: x + w, y }, thickness: 1.1 });
      return recognized({ name: 'x', bytes: await savePdf(d) }, 'Подчёркнутый заголовок.pdf');
    }
    case 'image': return { name: 'Картинка.png', bytes: await picture() };
    case 'pano': return { name: 'Панорама.jpg', bytes: await pano() };
    case 'logo': return { name: 'Знак.png', bytes: await logo() };
    case 'docx': {
      const [r] = await call('toDocx', [await sample('pdf'), { pictures: true, dropRunning: true, pageBreaks: false }]);
      return { name: 'Документ.docx', bytes: r.bytes };
    }
    case 'xlsx': {
      const [r] = await call('toXlsx', [await sample('pdf'), { mode: 'tables', numbers: true }]);
      return { name: 'Таблица.xlsx', bytes: r.bytes };
    }
    case 'pptx': {
      const [r] = await call('toPptx', [await sample('pdf'), { editable: true, dpi: 100 }]);
      return { name: 'Слайды.pptx', bytes: r.bytes };
    }
    case 'layers': {
      // План комнаты: стены и мебель видны, размеры спрятаны
      const d = await newPdf();
      const { node } = d.addPage([595, 842]);
      const [walls, things, sizes] = ['Стены', 'Мебель', 'Размеры'].map((n) => d.context.register(d.context.obj({ Type: 'OCG', Name: PDFHexString.fromText(n) } as never)));
      node.set(PDFName.of('Resources'), d.context.obj({ Properties: { A: walls, B: things, C: sizes } } as never));
      node.set(PDFName.of('Contents'), d.context.register(d.context.stream('/OC /A BDC 0.2 g 80 400 430 14 re f 80 700 430 14 re f 80 400 14 314 re f 496 400 14 314 re f EMC /OC /B BDC 0.17 0.25 0.66 rg 130 450 140 90 re f 330 580 120 80 re f EMC /OC /C BDC 0.75 0.2 0.12 rg 80 360 430 4 re f 80 350 4 24 re f 506 350 4 24 re f EMC')));
      d.catalog.set(PDFName.of('OCProperties'), d.context.obj({ OCGs: [walls, things, sizes], D: { OFF: [sizes], Order: [walls, things, sizes] } } as never));
      return { name: 'План.pdf', bytes: await savePdf(d) };
    }
    case 'loose': {
      // Шрифт не вложен, пометка скрыта, внутри лежит посторонний файл
      const d = await PDFDocument.load((await sample('long')).bytes);
      d.getPage(1).drawText('Not embedded', { x: 60, y: 60, size: 14, font: await d.embedFont('Helvetica') });
      const look = d.context.register(d.context.stream('1 0 0 rg 0 0 100 30 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 30] } as never));
      d.getPage(0).node.addAnnot(d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [60, 60, 160, 90], F: 2, AP: { N: look } } as never)));
      await d.attach(text('<a/>'), 'счёт.xml', { mimeType: 'text/xml' });
      return { name: 'Отчёт.pdf', bytes: await d.save() };
    }
    case 'broken-epub': return { name: 'Битая.epub', bytes: text('PK это не книга') };
    case 'csv': return { name: 'Список.csv', bytes: text('Имя;Место\nАнна;первое\nПётр;второе\n') };
    case 'md': return { name: 'Заметки.md', bytes: text('# Заголовок\n\nАбзац с **жирным** и [ссылкой](https://example.com).\n\n- раз\n- два\n\n| А | Б |\n|---|---|\n| 1 | 2 |\n') };
    case 'html': return { name: 'Страница.html', bytes: text('<!doctype html><meta charset="utf-8"><style>h1{color:#bf3420}</style><h1>Привет</h1><p>Текст</p>') };
    case 'eml': return { name: 'Письмо.eml', bytes: text('From: Anna <anna@example.com>\r\nTo: ivan@example.com\r\nSubject: =?UTF-8?B?0J/RgNC40LLQtdGC?=\r\nDate: Thu, 24 Dec 2026 10:00:00 +0300\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nДобрый день! Договор во вложении.\r\n') };
    case 'fb2': return { name: 'Книга.fb2', bytes: text('<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><author><first-name>Анна</first-name></author><book-title>Рассказ</book-title></title-info></description><body><section><title><p>Глава</p></title><p>Было утро.</p></section></body></FictionBook>') };
    case 'epub': {
      const [r] = await call('toEpub', [await sample('pdf'), { pictures: true, dropRunning: true }]);
      return { name: 'Книга.epub', bytes: r.bytes };
    }
    case 'stamp': return { name: 'Печать.pdf', bytes: await call('makeStamp', [{ shape: 'round', color: '#2b3fa8', size: 40, ring: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ', center: 'ЛИСТ', big: true, border: 2, star: true, bold: true, font: 'arial' }]) };
    // Запрос на подпись двоим и копии, которые они вернули
    case 'ask': {
      const place = { page: 1, w: 150, h: 40, must: true };
      const [f] = await call('makeRequest', [await sample('pdf'), {
        from: { name: 'Анна' }, queue: false, dates: 'dd.mm.yyyy', people: [{ id: 'a', name: 'Анна Петрова' }, { id: 'b', name: 'Пётр' }],
        spots: [{ ...place, id: '1', who: 'a', kind: 'sign', x: 60, y: 400 }, { ...place, id: '2', who: 'b', kind: 'sign', x: 330, y: 400 }, { ...place, id: '3', who: 'b', kind: 'text', label: 'Договор', x: 330, y: 460, h: 20 }],
      }]);
      return f;
    }
    case 'dated': {
      // Запрос на одного: остаётся только дата, она вписывается сама
      const [f] = await call('makeRequest', [await sample('pdf'), { from: { name: 'Анна' }, queue: false, dates: 'dd.mm.yyyy', people: [{ id: 'a', name: 'Пётр' }], spots: [{ id: '1', who: 'a', kind: 'date', page: 0, x: 60, y: 400, w: 90, h: 20, must: true }] }]);
      return f;
    }
    case 'signed-a': case 'signed-b': {
      const a = kind === 'signed-a';
      const mark = { picture: await picture(300, 100) };
      const [f] = await call('answerRequest', [await sample('ask'), { who: a ? 'a' : 'b', at: '2026-12-25T10:15:00Z', zone: 180, values: a ? { 1: mark } : { 2: mark, 3: { text: 'Договор' } } }]);
      return f;
    }
    case 'pfx': {
      const list = await call('createCertificate', [{ name: 'Анна Петрова', years: 5, password: '1234' }]);
      return list.find((f) => /\.pfx$|\.p12$/.test(f.name))!;
    }
  }
  throw new Error(`Нет образца ${kind}`);
}

/** Чем кормить инструмент и что заполнить, чтобы он не спросил */
export async function setup(id: string): Promise<{ files: string[]; opts?: Opts }> {
  switch (id) {
    case 'merge': case 'interleave': return { files: ['pdf', 'long'] };
    case 'bates': case 'rename': return { files: ['pdf', 'long'] };
    case 'extract': return { files: ['long'], opts: { pages: '2-4' } };
    case 'delete-pages': return { files: ['long'], opts: { pages: '1, 3' } };
    case 'remove-blank': {
      const [r] = await call('insertBlank', [await sample('pdf'), { where: 'every', every: 1, count: 1 }]);
      cache.set('blanks', Promise.resolve({ name: 'Пустые.pdf', bytes: r.bytes }));
      return { files: ['blanks'] };
    }
    case 'remove-duplicates': return { files: ['long'] };
    case 'deskew': case 'ocr': return { files: ['scan'] };
    case 'translate': return { files: ['pdf'], opts: { to: 'en' } };
    case 'watermark': return { files: ['long'], opts: { kind: 'image', image: await sample('stamp'), layout: 'tile', size: 0.3 } };
    case 'background': return { files: ['pdf'], opts: { kind: 'image', image: await sample('image'), opacity: 0.4 } };
    case 'overlay': return { files: ['long'], opts: { layer: await sample('stamp') } };
    case 'stamp': return { files: ['long'], opts: { image: await sample('stamp'), where: 'near', near: 'М.П.', pages: '' } };
    case 'find-replace': return { files: ['pdf'], opts: { find: 'Поставщик', replace: 'Продавец', matchCase: true } };
    case 'metadata': return { files: ['pdf'], opts: { title: 'Проверка', author: 'Анна' } };
    case 'attachments': return { files: ['pdf'], opts: { files: [await sample('csv')] } };
    case 'layers': return { files: ['layers'], opts: { show: { Размеры: true, Мебель: false } } };
    case 'qr': return { files: ['pdf'], opts: { text: 'https://example.com/{стр}' } };
    case 'images-to-pdf': return { files: ['image', 'image'] };
    case 'office-to-pdf': return { files: ['docx'] };
    case 'web-to-pdf': return { files: ['md', 'html', 'csv'] };
    case 'book-to-pdf': return { files: ['fb2', 'epub'] };
    case 'email-to-pdf': return { files: ['eml'] };
    case 'paper': return { files: [] };
    case 'certificate': return { files: [], opts: { name: 'Анна Петрова', password: '1234' } };
    case 'extract-images': return { files: ['scan'] };
    case 'protect': return { files: ['pdf'], opts: { openPassword: 'секрет', allowPrint: 'none' } };
    case 'sign': return { files: ['pdf'], opts: { pfx: await sample('pfx'), password: '1234', visible: 'image', image: await sample('stamp') } };
    case 'mail-merge': return { files: ['blank-form'], opts: { table: await sample('csv'), fileName: '{Имя}' } };
    case 'make-form': return { files: ['paper-form'] };
    case 'gather-signatures': return { files: ['ask', 'signed-a', 'signed-b'] };
    case 'form-export': return { files: ['form'] };
    case 'form-import': return { files: ['form'], opts: { data: { name: 'ответы.json', bytes: text('{"Фамилия":"Петров","Согласен":true}') } } };
    case 'form-service': return { files: ['form'] };
    case 'flatten': case 'remove-annotations': return { files: ['form'] };
    case 'image-convert': return { files: ['logo'] };
    case 'image-watermark': return { files: ['pano'], opts: { image: await sample('stamp') } };
    case 'image-hide': return { files: ['pano'], opts: { areas: { [areaKey(await sample('pano'))]: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.5 }] } } };
    case 'image-compress': case 'image-resize': case 'image-crop': case 'image-rotate': return { files: ['pano'] };
    default: return { files: ['pdf'] };
  }
}

export const toolIds = TOOLS.filter((t) => t.run && !t.desktop).map((t) => t.id);

export async function tryTool(id: string, extra: Opts = {}): Promise<{ id: string; ms: number; files: { name: string; size: number; ok: boolean; log?: string; note?: string }[]; error?: string }> {
  const tool = toolById(id)!;
  const started = performance.now();
  try {
    const s = await setup(id);
    const files = await Promise.all(s.files.map(sample));
    const r = await runTool(tool, files, { ...tool.defaults, ...s.opts, ...extra }, quiet);
    if (r.errors.length) throw new Error(r.errors.map((e) => `${e.name}: ${e.text}`).join('; '));
    const out = [];
    for (const f of r.files) {
      const check = f.mime === 'application/pdf' && id !== 'protect' ? await call('inspectFile', [f.bytes]) : { ok: f.bytes.length > 20, log: '' };
      out.push({ name: f.name, size: f.bytes.length, ok: check.ok, log: check.ok ? undefined : check.log.slice(0, 400), note: f.note });
    }
    return { id, ms: Math.round(performance.now() - started), files: out };
  } catch (e) {
    return { id, ms: Math.round(performance.now() - started), files: [], error: `${(e as Error).message}` };
  }
}

/** Всё, что инструмент говорит человеку: имена и примечания готовых файлов, ход работы, ошибки. Имена исходных файлов вырезаны. */
export async function whatToolSays(id: string): Promise<string[]> {
  const tool = toolById(id)!;
  const s = await setup(id);
  const files = await Promise.all(s.files.map(sample));
  const said = new Set<string>();
  const r = await runTool(tool, files, { ...tool.defaults, ...s.opts }, { progress: (_, label) => { if (label) said.add(label); } });
  for (const f of r.files) for (const x of [f.name, f.note, f.warn]) if (x) said.add(x);
  for (const e of r.errors) said.add(e.text);
  const own = [...files.flatMap((f) => [f.name, f.name.replace(/\.[^.]+$/, '')]), 'Анна Петрова', 'Анна', 'Пётр', 'Договор поставки', 'Договор'];
  return [...said].map((x) => own.sort((a, b) => b.length - a.length).reduce((a, n) => a.replaceAll(n, ''), x));
}

export async function textOf(id: string, extra: Opts = {}): Promise<string> {
  const s = await setup(id);
  const r = await runTool(toolById(id)!, await Promise.all(s.files.map(sample)), { ...toolById(id)!.defaults, ...s.opts, ...extra }, quiet);
  return new TextDecoder().decode(r.files[0].bytes);
}

export async function office(): Promise<{ name: string; ms: number; text?: string; pages?: number; error?: string }[]> {
  const out = [];
  for (const kind of ['docx', 'xlsx', 'pptx']) {
    const started = performance.now();
    const f = await sample(kind);
    try {
      const r = await runTool(toolById('office-to-pdf')!, [f], toolById('office-to-pdf')!.defaults, quiet);
      const [t] = await call('toText', [r.files[0], { layout: 'flow', dropRunning: false, pageMarks: false }]);
      const info = await call('stats', [r.files[0]]);
      out.push({ name: f.name, ms: Math.round(performance.now() - started), text: new TextDecoder().decode(t.bytes).slice(0, 900), pages: info.pages });
    } catch (e) {
      out.push({ name: f.name, ms: Math.round(performance.now() - started), error: (e as Error).message });
    }
  }
  return out;
}

/** Набор файлов на стол: для проверок экранов, где документов несколько */
export async function deskSamples(...kinds: string[]): Promise<string[]> {
  const { addBytes } = await import('@/app/desk');
  return addBytes(await Promise.all(kinds.map(sample))).map((f) => f.id);
}

/** Вторая редакция договора: изменены срок, сумма и один пункт */
export async function secondVersion(): Promise<PdfFile> {
  const html = SAMPLES.ru.html.replace('десяти рабочих дней', 'пятнадцати рабочих дней').replace('в размере 30%', 'в размере 50%').replace('46 800,00', '48 000,00').replace(/<p[^>]*>3\.2\..*?<\/p>/, '');
  return { name: 'Договор, правки покупателя.pdf', bytes: await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: true }, quiet) };
}

/** Распознать один и тот же документ двумя заданиями сразу, каждое со своими языками. Текст по страницам. */
export async function readTwo(...langs: string[][]): Promise<string[][]> {
  const { ocr } = await import('@/services/ocr');
  const scan = await sample('scan');
  const [{ bytes }] = await call('merge', [[scan, scan, scan], { bookmarks: false, padOdd: false }]);
  const file = { name: 'Три скана.pdf', bytes };
  const read = async (l: string[]) => {
    const [pdf] = await ocr(file, { langs: l, force: true, dpi: 200, clean: false, turn: false, deskew: false, output: 'pdf' }, quiet);
    const [t] = await call('toText', [{ name: 'a.pdf', bytes: pdf.bytes }, { layout: 'lines', dropRunning: false, pageMarks: true }]);
    return new TextDecoder().decode(t.bytes);
  };
  return (await Promise.all(langs.map(read))).map((s) => s.split(/^--- \d+ ---$/m).slice(1));
}

/** Напечатать, отсканировать и распознать. Для каждого поворота в пачке свой лист, ответ — текст каждого листа */
export async function readScan(html: string, turns = [0]): Promise<string[]> {
  const { ocr } = await import('@/services/ocr');
  const paper = { name: 'Лист.pdf', bytes: await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: false }, quiet) };
  const pages: PdfFile[] = [];
  for (const angle of turns) {
    const [turned] = angle ? await call('rotatePages', [paper, { angle, pages: '' }]) : [paper];
    const [scan] = await call('rasterize', [{ name: paper.name, bytes: turned.bytes }, { dpi: 200, look: 'scan', quality: 0.85, keepText: false, tilt: 0.6, noise: 0.3, grayScan: true }]);
    pages.push({ name: paper.name, bytes: scan.bytes });
  }
  const [pack] = pages.length > 1 ? await call('merge', [pages, { bookmarks: false, padOdd: false }]) : pages;
  const [pdf] = await ocr({ name: 'Пачка.pdf', bytes: pack.bytes }, { langs: ['rus', 'eng'], force: false, dpi: 300, clean: true, turn: true, deskew: false, output: 'pdf' }, quiet);
  return pagesOf(pdf.bytes);
}

/** Те же модули, с которыми работает приложение */
export const desk = () => import('@/app/desk');
export const drop = () => import('@/app/drop');
export const library = () => import('@/app/library');
export const scenarios = () => import('@/app/scenarios');
export const store = async () => (await import('@/app/db')).database();
export const incoming = () => import('@/app/incoming');
/** Какие файлы принимают инструменты: так об этом узнаёт окно выбора */
export const accepts = async () => { const { acceptOf } = await import('@/app/ToolPage'); return [...new Set(TOOLS.map(acceptOf))]; };
export const officeService = () => import('@/services/office');
export const info = (bytes: Uint8Array) => call('stats', [{ name: 'a.pdf', bytes }]);

const onDesk = async () => (await desk()).useDesk.getState().files.filter((f) => f.kind === 'pdf');

/** Сколько страниц в каждом файле на столе: считаем по самим файлам, а не по подписи */
export async function deskPages(): Promise<Record<string, number>> {
  const { toPdfFile } = await desk();
  return Object.fromEntries(await Promise.all((await onDesk()).map(async (f) => [f.name, await call('pageCount', [toPdfFile(f)])] as const)));
}

/** Текст каждого PDF на столе */
export async function deskTexts(): Promise<Record<string, string>> {
  const { toPdfFile } = await desk();
  return Object.fromEntries(await Promise.all((await onDesk()).map(async (f) => {
    const [t] = await call('toText', [toPdfFile(f), { layout: 'lines', dropRunning: false, pageMarks: false }]);
    return [f.name, new TextDecoder().decode(t.bytes)] as const;
  })));
}

/** Текст одного файла: рядом может лежать скан, в котором читать нечего */
export async function deskText(name: string): Promise<string> {
  const { toPdfFile } = await desk();
  const f = (await onDesk()).find((x) => x.name === name)!;
  const [t] = await call('toText', [toPdfFile(f), { layout: 'lines', dropRunning: false, pageMarks: false }]);
  return new TextDecoder().decode(t.bytes);
}

/** Бумажный бланк снимком, без единой буквы текста: прочитать и расставить поля */
export async function fillScan(): Promise<{ ok: boolean; text: string; fields: string[] }> {
  const [scan] = await call('rasterize', [await sample('paper-form'), { dpi: 200, look: 'scan', quality: 0.85, keepText: false, tilt: 0.3, noise: 0.2, grayScan: true }]);
  const tool = toolById('make-form')!;
  const r = await runTool(tool, [{ name: 'Скан бланка.pdf', bytes: scan.bytes }], tool.defaults, quiet);
  const file = r.files[0];
  const [t] = await call('toText', [file, { layout: 'flow', dropRunning: false, pageMarks: false }]);
  return { ok: (await call('inspectFile', [file.bytes])).ok, text: new TextDecoder().decode(t.bytes), fields: (await call('listFields', [file])).map((f) => f.name) };
}

/** Текст каждой страницы готового файла */
export async function pagesOf(bytes: Uint8Array): Promise<string[]> {
  const [t] = await call('toText', [{ name: 'a.pdf', bytes }, { layout: 'lines', dropRunning: false, pageMarks: true }]);
  return new TextDecoder().decode(t.bytes).split(/^--- \d+ ---$/m).slice(1);
}

/** На скольких страницах каждого файла есть слово, даже повёрнутое */
export async function deskFinds(word: string): Promise<Record<string, number>> {
  const { View } = await import('@/worker/views');
  const { toPdfFile } = await desk();
  const out: Record<string, number> = {};
  for (const f of await onDesk()) {
    const v = await View.open(toPdfFile(f));
    out[f.name] = new Set((await v.find(word, { matchCase: true })).map((h) => h.page)).size;
    v.close();
  }
  return out;
}

export async function deskSizes(name: string): Promise<{ width: number; height: number }[]> {
  const { View } = await import('@/worker/views');
  const { toPdfFile } = await desk();
  const f = (await onDesk()).find((x) => x.name === name)!;
  const v = await View.open(toPdfFile(f));
  return v.pages.map((p) => ({ width: p.width, height: p.height }));
}

/** Состояние редактора: проверки смотрят, что получилось, а не только что нарисовано */
export async function editor() {
  const [state, files] = await Promise.all([import('@/editor/state'), import('@/editor/files')]);
  return { ...state, ...files };
}

/** Положить образцы на стол и открыть первый в редакторе */
export async function openEditor(...kinds: string[]): Promise<string[]> {
  const ids = await deskSamples(...kinds);
  location.hash = `/editor/${ids[0]}`;
  return ids;
}

/** Положить образцы на стол и открыть первый в просмотре */
export async function openViewer(...kinds: string[]): Promise<string[]> {
  const ids = await deskSamples(...kinds);
  location.hash = `/view/${ids[0]}`;
  return ids;
}

/** Пометки, которые увидит в сохранённом файле другая программа */
export async function savedNotes(id: string) {
  const [{ settle }, { fileById, toPdfFile }] = await Promise.all([editor(), desk()]);
  await settle([id]);
  return (await call('readExtras', [toPdfFile(fileById(id)!)])).notes.map(({ page, kind, color, text, author, box, replies }) => ({ page, kind, color, text, author, box, replies: replies.map((r) => r.text) }));
}

/** Какие пометки лежат в самом файле */
export const notesIn = async (bytes: Uint8Array) => (await call('readExtras', [{ name: 'a.pdf', bytes }])).notes.map((n) => n.kind);

/** Запомнить в библиотеке печать-образец */
export async function stampAsset(): Promise<string> {
  const { saveAsset } = await import('@/app/library');
  const s = await sample('stamp');
  return saveAsset({ type: 'stamp', name: 'Печать', bytes: s.bytes, mime: 'application/pdf', width: 113, height: 113 }).id;
}

/** Что на самом деле лежит в файле после сохранения: текст, поля и цвет куска страницы */
export async function saved(id: string): Promise<{ name: string; ok: boolean; log: string; pages: { width: number; height: number }[]; text: string; fields: { name: string; value: unknown }[] }> {
  const [{ settle }, { fileById, toPdfFile }, { View }] = await Promise.all([editor(), desk(), import('@/worker/views')]);
  await settle([id]);
  const file = toPdfFile(fileById(id)!);
  // На листе, который лежит боком, прямых строк нет, и текста программа не находит
  const [t] = await call('toText', [file, { layout: 'flow', dropRunning: false, pageMarks: false }]).catch((e) => {
    if (e.code !== 'no-text') throw e;
    return [{ bytes: new Uint8Array() }];
  });
  const check = await call('inspectFile', [file.bytes]);
  const v = await View.open(file);
  const pages = v.pages.map((p) => ({ width: Math.round(p.width), height: Math.round(p.height) }));
  v.close();
  const fields = (await call('listFields', [file])).map((f) => ({ name: f.name, value: f.value }));
  return { name: file.name, ok: check.ok, log: check.log, pages, text: new TextDecoder().decode(t.bytes), fields };
}

/** Где на странице стоят слова: первое подходящее, а остальные после него */
export async function words(id: string, page: number, texts: string[]) {
  const [{ fileById, toPdfFile }, { View }] = await Promise.all([desk(), import('@/worker/views')]);
  const v = await View.open(toPdfFile(fileById(id)!));
  const list = (await v.lines(page)).flatMap((l) => l.words);
  v.close();
  const from = list.findIndex((_, i) => texts.every((t, k) => list[i + k]?.text.startsWith(t)));
  if (from < 0) throw new Error(`Нет на странице: ${texts.join(' ')}`);
  return texts.map((_, k) => (({ text, x, y, w, h, by, size }) => ({ text, x, y, w, h, by, size }))(list[from + k]));
}

/** Средний цвет прямоугольника страницы в сохранённом файле */
export async function tone(id: string, page: number, region: { x: number; y: number; w: number; h: number }): Promise<number[]> {
  const [{ fileById, toPdfFile }, { View }] = await Promise.all([desk(), import('@/worker/views')]);
  const v = await View.open(toPdfFile(fileById(id)!));
  const bmp = await v.render(page, 2, { region });
  v.close();
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const sum = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
  return sum.map((v) => Math.round(v / (d.length / 4)));
}

const base64 = async (c: OffscreenCanvas, type: string) => {
  const b = new Uint8Array(await (await c.convertToBlob({ type, quality: 0.92 })).arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
};

/** Подпись ручкой на сероватой бумаге, снятая с тенью */
export async function signaturePhoto(): Promise<string> {
  const c = new OffscreenCanvas(1000, 500);
  const g = c.getContext('2d')!;
  const shade = g.createLinearGradient(0, 0, 1000, 500);
  shade.addColorStop(0, '#efece4');
  shade.addColorStop(1, '#bdbab2');
  g.fillStyle = shade;
  g.fillRect(0, 0, 1000, 500);
  g.strokeStyle = '#23349a';
  g.lineWidth = 9;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(180, 320);
  g.bezierCurveTo(260, 60, 340, 80, 330, 330);
  g.bezierCurveTo(420, 180, 480, 180, 470, 320);
  g.bezierCurveTo(560, 200, 640, 230, 820, 260);
  g.stroke();
  return base64(c, 'image/jpeg');
}

/** Лист договора на тёмном столе, снятый под углом */
export async function deskPhoto(): Promise<string> {
  const { View } = await import('@/worker/views');
  const v = await View.open(await sample('pdf'));
  const page = await v.render(0, 1.6, {}, 1);
  v.close();
  const c = new OffscreenCanvas(1500, 1900);
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a2c22';
  g.fillRect(0, 0, 1500, 1900);
  g.setTransform(1.05, 0.09, -0.07, 1.02, 250, 150);
  g.drawImage(page, 0, 0);
  return base64(c, 'image/jpeg');
}

/** Просить страницы у открытых документов, пока волнами приходят новые: движок держит не все и часть выгружает */
export async function crowd(count: number): Promise<{ drawn: number; errors: string[] }> {
  const { View } = await import('@/worker/views');
  const { bytes } = await sample('pdf');
  const wave = (n: number) => Promise.all(Array.from({ length: n }, (_, i) => View.open({ name: `${i}.pdf`, bytes })));
  const views = await wave(count);
  const draws = Promise.allSettled(views.map((v) => v.render(1, 0.2, {}, 0).then((b) => b.close())));
  for (let k = 0; k < 14; k++) {
    await new Promise((ok) => setTimeout(ok, 12));
    views.push(...await wave(40));
  }
  const seen = await draws;
  views.forEach((v) => v.close());
  return { drawn: seen.filter((r) => r.status === 'fulfilled').length, errors: [...new Set(seen.flatMap((r) => (r.status === 'rejected' ? [String((r.reason as Error).message)] : [])))] };
}

/** Стол, редактор и раскладка страниц показывают один и тот же открытый документ */
export async function sharedView(): Promise<{ same: boolean; alive: boolean; reopened: boolean }> {
  const { addBytes, dropView, viewOf } = await desk();
  const { asSource } = await import('@/editor/files');
  const [f] = addBytes([await sample('pdf')]);
  const source = asSource(f);
  const [a, b] = await Promise.all([viewOf(f), viewOf(source)]);
  dropView(f.id);
  const alive = await b.render(0, 0.2).then(() => true, () => false);
  dropView(source.id);
  return { same: a === b, alive, reopened: (await viewOf(source)) !== b };
}

/** Положить на стол сразу много файлов, по желанию с испорченным среди них */
export async function deskCrowd(count: number, spoiled = false): Promise<void> {
  const { addBytes } = await desk();
  const { bytes } = await sample('pdf');
  const list = Array.from({ length: count }, (_, i) => ({ name: `Документ ${i + 1}.pdf`, bytes: bytes.slice() }));
  if (spoiled) list.splice(1, 0, { name: 'Обрывок.pdf', bytes: new TextEncoder().encode('%PDF-1.7\nздесь ничего нет') });
  addBytes(list);
}

/** Повреждённый файл: у PDF пропал список страниц, от архива осталось чуть больше половины */
export async function hurt(kind: 'pdf' | 'docx' | 'cbz' | 'png'): Promise<PdfFile> {
  if (kind === 'pdf') {
    const { bytes } = await sample('pdf');
    const d = await PDFDocument.load(bytes, { updateMetadata: false });
    d.context.delete(d.catalog.get(PDFName.of('Pages')) as PDFRef);
    return { name: 'Потерянный.pdf', bytes: await d.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }) };
  }
  if (kind === 'png') {
    const whole = await picture(300, 200);
    return { name: 'Обрывок.png', bytes: whole.slice(0, whole.length * 0.6) };
  }
  const { zipSync } = await import('fflate');
  const f = kind === 'docx' ? await sample('docx') : { name: 'Комикс.cbz', bytes: zipSync({ '1.png': await picture(300, 200), '2.png': await picture(320, 200), '3.png': await picture(340, 200) }, { level: 0 }) };
  return { name: f.name, bytes: f.bytes.slice(0, f.bytes.length * 0.6) };
}

export async function deskHurt(): Promise<void> {
  (await desk()).addBytes([await hurt('pdf'), await hurt('png')]);
}

/** Предупреждение о потере должно дойти до конца, что бы ни делали с файлом дальше */
export async function warnings(): Promise<Record<string, string | undefined>> {
  const { runTool } = await import('@/app/run');
  const { makeStep, runChain } = await import('@/app/scenarios');
  const ctx = { progress() {} };
  const [torn, ok] = [await hurt('cbz'), await sample('pdf')];
  const tool = (id: string) => toolById(id)!;
  const run = async (id: string, files: PdfFile[]) => (await runTool(tool(id), files, { ...tool(id).defaults }, ctx)).files[0].warn;
  const chain = async (files: PdfFile[], ...ids: string[]) => (await runChain(ids.map((id) => makeStep(id)), files, ctx)).files.map((f) => f.warn ?? '').join('|');
  return {
    alone: await run('images-to-pdf', [torn]), any: await run('to-pdf', [torn]), merge: await run('merge', [ok, torn]), healthy: await run('merge', [ok, ok]),
    chain: await chain([torn], 'to-pdf', 'page-numbers', 'compress'), joined: await chain([ok, torn], 'to-pdf', 'merge', 'compress'),
  };
}

/**
 * Safari растягивает рамку отдельного слова до целых точек, а рамку строки отдаёт точной.
 * Повторяем это в остальных браузерах: сама раскладка у них та же.
 */
function roundWords(): () => void {
  const patch = (e: Event) => {
    const w = (e.target as HTMLIFrameElement).contentWindow as (Window & typeof globalThis) | null;
    if (!w?.Range) return;
    const own = w.Range.prototype.getClientRects;
    w.Range.prototype.getClientRects = function () {
      const list = [...own.call(this)];
      const node = this.startContainer;
      if (node.nodeType !== 3 || node !== this.endContainer) return list as unknown as DOMRectList;
      const all = w.document.createRange();
      all.selectNodeContents(node);
      const rows = [...own.call(all)];
      return list.map((r) => {
        const row = rows.find((x) => Math.abs(x.top - r.top) < 1 && r.left > x.left - 0.1 && r.right < x.right + 0.1);
        if (!row || r.width > row.width - 0.02) return r;
        const left = Math.floor(r.left);
        return new DOMRect(left, r.top, Math.min(Math.ceil(r.right), row.right) - left, r.height);
      }) as unknown as DOMRectList;
    };
  };
  document.addEventListener('load', patch, true);
  return () => document.removeEventListener('load', patch, true);
}

/** Что стояло в вёрстке, что прочиталось из готового PDF и где стоят слова */
export async function typeset(round: boolean): Promise<{ name: string; set: string[]; read: string[]; at: number[] }[]> {
  const mixed = `<p>He was <b>as</b> flexible, and <i>his</i> first list of <a href="https://example.com">sites</a> for us is <u>less</u> formal.</p>
    <p style="text-align:justify">${'The <b>less</b> formal list is <i>as</i> follows, and it <a href="https://example.com">is set</a> just as firmly as this first list is. '.repeat(3)}</p>
    <p style="font-size:7pt;text-align:justify">${'It is just as small as it is, still it fits. '.repeat(5)}</p>
    <pre>if (small)\n    return  first + list;</pre><table><tr><td>as follows</td><td style="text-align:right">its first</td></tr></table>`;
  const undo = round ? roundWords() : () => {};
  try {
    const out = [];
    for (const [name, html] of [['English', SAMPLES.en.html], ['Русский', SAMPLES.ru.html], ['Вперемешку', mixed]]) {
      const bytes = await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: false }, quiet);
      const view = await (await import('@/worker/views')).View.open({ name: 'a.pdf', bytes });
      const words = (await Promise.all(view.pages.map((_, i) => view.lines(i)))).flat().flatMap((l) => l.words);
      view.close();
      const plain = new DOMParser().parseFromString(html.replace(/<(br|\/(td|th|p|h\d|tr|pre))>/g, ' $&'), 'text/html').body.textContent;
      out.push({ name, set: plain.trim().split(/\s+/), read: words.map((w) => w.text), at: words.map((w) => w.x) });
    }
    return out;
  } finally {
    undo();
  }
}

/** Узкая колонка с мягкими переносами, как в электронных книгах: текст подряд и строки по отдельности */
export async function hyphenated(round: boolean): Promise<{ set: string; read: string; lines: { text: string; from: number; to: number }[] }> {
  const soft = 'Со\u00adвер\u00adшен\u00adно\u00adлет\u00adние пе\u00adре\u00adплёт\u00adчи\u00adки шьют тол\u00adстые кни\u00adги о бу\u00adма\u00adге, а <b>стар\u00adшие пе\u00adре\u00adплёт\u00adчи\u00adки</b> про\u00adве\u00adря\u00adют каж\u00adдый лист. '.repeat(2);
  const own = 'Internationalization characteristically straightforward representation. '.repeat(2);
  const undo = round ? roundWords() : () => {};
  const html = `<div style="width:230px"><p>${soft}</p><p style="text-align:justify">${soft}</p><p lang="en" style="-webkit-hyphens:auto;hyphens:auto">${own}</p></div>`;
  const file = { name: 'a.pdf', bytes: await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: false }, quiet).finally(undo) };
  const [flow] = await call('toText', [file, { layout: 'flow', dropRunning: false, pageMarks: false }]);
  const view = await (await import('@/worker/views')).View.open(file);
  const lines = (await view.lines(0)).map((l) => ({ text: l.text, from: l.words[0].x, to: l.x + l.w }));
  view.close();
  const one = (s: string) => s.replace(/<[^>]+>|\u00ad/g, '').replace(/\s+/g, ' ').trim();
  return { set: one(`${soft} ${soft} ${own}`), read: one(new TextDecoder().decode(flow.bytes)), lines };
}

/** Ширина номера списка и такого же слова в самом пункте */
export async function markers(): Promise<{ font: string; widths: number[] }[]> {
  const out = [];
  for (const font of ['arial', 'courier', 'ptsans']) {
    const bytes = await htmlToPdf('<ol start="10"><li>10.</li><li style="font-weight:700">11.</li><li style="font-style:italic">12.</li></ol>', { paper: 'A4', landscape: false, margin: 20, font, size: 14, numbers: false }, quiet);
    const view = await (await import('@/worker/views')).View.open({ name: 'a.pdf', bytes });
    out.push(...(await view.lines(0)).map((l) => ({ font: `${font} ${l.text}`, widths: l.words.map((w) => w.w) })));
    view.close();
  }
  return out;
}

/** Картинки для проверки рамок и миниатюр: левая половина синяя, правая оранжевая, внизу зелёная полоса */
export async function deskPictures(): Promise<void> {
  const draw = async (w: number, h: number, type = 'image/png', turned = false) => {
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d')!;
    // Лежащий на боку снимок рисуем повёрнутым: вернуть его должна пометка в файле
    if (turned) g.setTransform(0, -1, 1, 0, 0, h);
    const [W, H] = turned ? [h, w] : [w, h];
    for (const [color, x, y, ww, hh] of [['#0071e3', 0, 0, W / 2, H], ['#ff9500', W / 2, 0, W / 2, H], ['#34c759', 0, H * 0.75, W, H * 0.25]] as const) {
      g.fillStyle = color;
      g.fillRect(x, y, ww, hh);
    }
    return new Uint8Array(await (await c.convertToBlob({ type, quality: 0.95 })).arrayBuffer());
  };
  const sideways = await draw(600, 800, 'image/jpeg', true);
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const phone = new Uint8Array([...sideways.subarray(0, 2), 0xff, 0xe1, 0, exif.length + 2, ...exif, ...sideways.subarray(2)]);
  const [tiff] = await call('convertImage', [{ name: 'скан.png', bytes: await draw(300, 400) }, { format: 'tiff', quality: 1, back: '#ffffff' }]);
  const { addBytes } = await desk();
  await addBytes([{ name: 'Широкая.png', bytes: await draw(800, 400) }, { name: 'Высокая.png', bytes: await draw(400, 800) }, { name: 'Телефон.jpg', bytes: phone }, { name: 'Скан.tif', bytes: tiff.bytes }], true);
}

/** Размеры и цвета картинки в долях от её сторон */
export async function look(bytes: Uint8Array, ...points: [number, number][]): Promise<{ width: number; height: number; colors: number[][] }> {
  const v = await call('viewImage', [{ name: 'x', bytes }, {}]);
  const bmp = await createImageBitmap(new Blob([v.bytes as BlobPart]));
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  return { width: v.width, height: v.height, colors: points.map(([x, y]) => [...g.getImageData(Math.floor(x * bmp.width), Math.floor(y * bmp.height), 1, 1).data]) };
}
export const deskLook = async (name: string, ...points: [number, number][]) => look((await desk()).useDesk.getState().files.find((f) => f.name === name)!.bytes, ...points);
/** То же про миниатюру на столе */
export async function thumbLook(name: string, ...points: [number, number][]) {
  const f = (await desk()).useDesk.getState().files.find((x) => x.name === name)!;
  if (!f.thumb) return null;
  return { ratio: f.ratio, ...(await look(new Uint8Array(await (await fetch(f.thumb)).arrayBuffer()), ...points)) };
}
