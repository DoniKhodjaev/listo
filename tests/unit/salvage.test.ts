import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { env, silentCtx as ctx } from '@/core/env';
import { jpegInfo, mendImage } from '@/core/picture';
import { readXlsx, writeXlsx } from '@/core/table';
import { closeXml, mendOffice } from '@/core/mend-office';
import { mendOle, streams } from '@/core/ole';
import { openZip, partsOf } from '@/core/zip';
import { imagesToPdf, unpack, type ImagesToPdfOptions } from '@/core/ops/convert-in';
import { installNodeEnv } from './node-env';
import { inspect, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const same = (a: Uint8Array | undefined, b: Uint8Array) => !!a && Buffer.compare(a, b) === 0;
const random = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
/** Текст, который сжимается не слишком хорошо: у настоящих документов обрыв приходится на середину данных */
const prose = (n: number, seed = 5) => {
  const r = random(seed);
  return strToU8(Array.from({ length: n }, () => Math.floor(r() * 1e9).toString(36)).join(' '));
};
const parts = (): Record<string, Uint8Array> => ({ 'а.txt': prose(300, 1), 'папка/б.bin': prose(2000, 2), 'в.txt': prose(40, 3) });
const pack = (x: Record<string, Uint8Array>): Uint8Array => zipSync({ ...x, 'без сжатия.dat': [prose(500, 4), { level: 0 }] } as Zippable);

describe('архивы', () => {
  it('целый архив читается как есть', () => {
    const z = openZip(pack(parts()));
    expect(z).toMatchObject({ whole: true, torn: [], lost: [] });
    expect(Object.keys(z.files)).toHaveLength(4);
    for (const [n, b] of Object.entries(parts())) expect(same(z.files[n], b)).toBe(true);
    expect(partsOf(z).map(([n]) => n)).toEqual(['а.txt', 'без сжатия.dat', 'в.txt', 'папка/б.bin']);
  });

  it('обрыв в любом месте не отнимает того, что было до него', () => {
    const all = { ...parts(), 'без сжатия.dat': prose(500, 4) } as Record<string, Uint8Array>;
    const b = pack(parts());
    let full = 0;
    for (let cut = 1; cut < 60; cut++) {
      const z = openZip(b.slice(0, Math.floor((b.length * cut) / 60)));
      expect(z.whole).toBe(false);
      for (const [n, data] of Object.entries(z.files)) {
        if (!z.torn.includes(n)) expect(same(data, all[n])).toBe(true);
        else expect(same(data, all[n].subarray(0, data.length))).toBe(true);
      }
      full = Math.max(full, Object.keys(z.files).length - z.torn.length);
    }
    // Пропало только оглавление в самом конце
    expect(full).toBe(4);
  });

  it('испорченные байты никогда не выдаются за целые', () => {
    const all = { ...parts(), 'без сжатия.dat': prose(500, 4) } as Record<string, Uint8Array>;
    const good = pack(parts());
    const r = random(77);
    let saved = 0;
    for (let i = 0; i < 300; i++) {
      const b = good.slice();
      for (let k = 0; k < 3; k++) b[Math.floor(r() * b.length)] ^= 1 + Math.floor(r() * 255);
      let z: ReturnType<typeof openZip>;
      try {
        z = openZip(b);
      } catch (e) {
        // Испорчен мог быть и признак пароля
        expect((e as Error).message).toContain('паролем');
        continue;
      }
      for (const [n, data] of Object.entries(z.files)) if (all[n] && !z.torn.includes(n)) expect(same(data, all[n])).toBe(true);
      saved += Object.keys(all).filter((n) => same(z.files[n], all[n])).length;
    }
    // Три байта портят в среднем пару частей из четырёх, остальные должны уцелеть
    expect(saved).toBeGreaterThan(300 * 1.8);
  });

  it('русские имена из Проводника Windows', () => {
    const b = zipSync({ 'AKT 1.txt': strToU8('один') });
    const dos = Uint8Array.of(0x80, 0xaa, 0xe2); // «Акт» в кодировке DOS
    const t = strFromU8(b, true);
    for (let i = t.indexOf('AKT'); i >= 0; i = t.indexOf('AKT', i + 1)) b.set(dos, i);
    expect(Object.keys(openZip(b).files)).toEqual(['Акт 1.txt']);
  });

  it('закрытый паролем архив назван закрытым, а не повреждённым', () => {
    const b = zipSync({ 'a.txt': strToU8('тайна') });
    b[6] |= 1;
    b[strFromU8(b, true).indexOf('PK\x01\x02') + 8] |= 1;
    expect(() => openZip(b)).toThrow('паролем');
  });

  it('распаковка: без папок, без служебных файлов, о потерях говорим', async () => {
    const zip = zipSync({ 'Акты/Акт 2.pdf': prose(900, 1), 'Акты/Акт 10.pdf': prose(900, 2), '__MACOSX/Акты/._Акт 2.pdf': strToU8('x'), 'Акты/Thumbs.db': strToU8('x'), 'Акты/': new Uint8Array(0) });
    const all = await unpack({ name: 'Акты.zip', bytes: zip });
    expect(all.map((x) => [x.name, x.warn])).toEqual([['Акт 2.pdf', undefined], ['Акт 10.pdf', undefined]]);
    const half = await unpack({ name: 'Акты.zip', bytes: zip.slice(0, zip.length * 0.6) });
    expect(half.some((x) => x.warn)).toBe(true);
    await expect(unpack({ name: 'Пусто.zip', bytes: zipSync({}) })).rejects.toThrow('нет файлов');
    await expect(unpack({ name: 'Мусор.zip', bytes: strToU8('PK это не архив') })).rejects.toThrow('повреждён');
  });
});

describe('оборванная разметка', () => {
  const good = '<?xml version="1.0"?><!DOCTYPE w><!-- <b> --><w:doc xmlns:w="u" a="1 > 0"><w:p>раз &amp; два &#38; <![CDATA[<i>]]></w:p><w:br/></w:doc>';
  it('верную не трогает', () => expect(closeXml(good)).toBeNull());

  it('закрывает и чистит', () => {
    expect(closeXml('<a><b>текст')).toBe('<a><b>текст</b></a>');
    expect(closeXml('<a><b>текст</a>')).toBe('<a><b>текст</b></a>');
    expect(closeXml('<a>раз</b></a>')).toBe('<a>раз</a>');
    expect(closeXml('<a>мел & сыр</a>')).toBe('<a>мел &amp; сыр</a>');
    expect(closeXml('<a>1<<&&>2</a>')).toBe('<a>12</a>');
    expect(closeXml('<a>1<b c="d')).toBe('<a>1</a>');
    expect(closeXml('<a>\u00001\u0007</a>')).toBe('<a>1</a>');
    // Приставка испорчена: такого пространства имён никто не объявлял
    expect(closeXml('<w:a xmlns:w="u"><q:b>1</q:b></w:a>')).toBe('<w:a xmlns:w="u">1</w:a>');
  });

  it('после обрыва в любом месте разметка верна', () => {
    for (let i = 60; i < good.length; i++) {
      const out = closeXml(good.slice(0, i)) ?? good.slice(0, i);
      expect(closeXml(out)).toBeNull();
    }
  });
});

describe('повреждённые документы Office', () => {
  const HEAD = '<?xml version="1.0"?>';
  const text = (n: number) => Array.from({ length: n }, (_, i) => `<w:p><w:r><w:t>Абзац ${i + 1} ${i * 7919}</w:t></w:r></w:p>`).join('');
  const docx = (body = text(200)) => zipSync({
    '[Content_Types].xml': strToU8(`${HEAD}<Types xmlns="t"/>`), '_rels/.rels': strToU8(`${HEAD}<Relationships xmlns="r"/>`),
    'word/document.xml': strToU8(`${HEAD}<w:document xmlns:w="u"><w:body>${body}</w:body></w:document>`), 'word/styles.xml': strToU8(`${HEAD}<w:styles xmlns:w="u"/>`), 'docProps/core.xml': strToU8('<a/>'),
  });

  it('целый не меняется ни на байт', async () => {
    const bytes = docx();
    expect(await mendOffice({ name: 'а.docx', bytes })).toEqual({ bytes });
    // Старый DOC и текст с чужим именем LibreOffice разберёт сам
    for (const name of ['а.doc', 'а.docx']) expect((await mendOffice({ name, bytes: strToU8('не архив') })).warn).toBeUndefined();
  });

  it('из обрезанного достаёт начало текста и собирает верный архив', async () => {
    const bytes = docx();
    const at = strFromU8(bytes, true).indexOf('word/document.xml');
    const r = await mendOffice({ name: 'а.docx', bytes: bytes.slice(0, at + 900) });
    expect(r.warn).toContain('повреждён');
    const zip = unzipSync(r.bytes);
    expect(Object.keys(zip).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    expect(openZip(r.bytes).whole).toBe(true);
    const doc = strFromU8(zip['word/document.xml']);
    expect(doc).toContain('Абзац 1 0');
    expect(doc.endsWith('</w:body></w:document>')).toBe(true);
    expect(closeXml(doc)).toBeNull();
    expect(strFromU8(unzipSync(r.spare!)['[Content_Types].xml'])).toContain('/word/document.xml');
  });

  it('ошибка в тексте целого архива тоже исправляется', async () => {
    const r = await mendOffice({ name: 'а.docx', bytes: docx(`${text(3)}<w:p><w:r><w:t>мел & сыр</w:t></w:r>`) });
    expect(strFromU8(unzipSync(r.bytes)['word/document.xml'])).toContain('мел &amp; сыр</w:t></w:r></w:p></w:body>');
  });

  it('пустой лист вместо документа не выдаёт', async () => {
    const bytes = docx();
    const at = strFromU8(bytes, true).indexOf('word/document.xml');
    for (const cut of [40, at, at + 40]) await expect(mendOffice({ name: 'а.docx', bytes: bytes.slice(0, cut) })).rejects.toThrow('прочитать в нём ничего не удалось');
  });

  it('старый формат: после обрыва всё снова на своих местах', () => {
    const b = new Uint8Array(fs.readFileSync(new URL('../fixtures/locked-2007.docx', import.meta.url)));
    expect(mendOle(b)).toBe(b);
    const was = streams(b, ['EncryptionInfo', 'EncryptedPackage']);
    let saved = 0;
    for (let k = 0.2; k < 0.93; k += 0.05) {
      const cut = b.slice(0, b.length * k);
      const now = mendOle(cut);
      if (!now) continue;
      saved++;
      expect(now.length).toBeGreaterThan(b.length - 1024);
      expect(same(now.subarray(0, cut.length), cut)).toBe(true);
      expect(streams(now, ['EncryptedPackage']).get('EncryptedPackage')!.length).toBe(was.get('EncryptedPackage')!.length);
    }
    expect(saved).toBeGreaterThan(10);
    // Последний сектор не дописан: Word и LibreOffice читают такой файл целиком
    const short = b.slice(0, -100);
    expect(mendOle(short)).toBe(short);
    // Мусор там, где в исправном файле пусто, ничего не меняет
    const dirty = b.slice();
    dirty[400] = 7;
    expect(mendOle(dirty)).toBe(dirty);
    // Без каталога неизвестно, где что лежит
    for (const cut of [1535, 600, 9]) expect(mendOle(b.slice(0, cut))).toBeNull();
  });

  it('RTF: незакрытые скобки закрываем, скобки внутри картинки не считаем', async () => {
    const good = strToU8('{\\rtf1{\\b жирно\\} \\{}{\\pict\\bin4 {{}}} конец}', true);
    expect(await mendOffice({ name: 'а.rtf', bytes: good })).toEqual({ bytes: good });
    const r = await mendOffice({ name: 'а.rtf', bytes: strToU8('{\\rtf1 раз {\\b два', true) });
    expect(strFromU8(r.bytes, true).endsWith('}}')).toBe(true);
    expect(r.warn).toContain('повреждён');
  });

  it('по половине таблицы письма не рассылаем', () => {
    const bytes = writeXlsx([{ name: 'Лист 1', rows: Array.from({ length: 400 }, (_, i) => [`Имя ${i}`, i * 7919]) }], { numbers: true });
    expect(readXlsx(bytes)).toHaveLength(400);
    for (const k of [0.3, 0.7, 0.98]) expect(() => readXlsx(bytes.slice(0, bytes.length * k))).toThrow('Таблица повреждена');
  });
});

describe('повреждённые картинки', () => {
  const o: ImagesToPdfOptions = { paper: 'A4', orientation: 'auto', margin: 0, fit: 'contain', look: 'none', perPage: 1, separate: false };
  const jpg = async () => env().encodeImage({ width: 200, height: 160, data: Uint8ClampedArray.from({ length: 200 * 160 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 2654435761) >>> 24)) }, 'image/jpeg', 0.9);

  it('целые возвращаются теми же байтами', async () => {
    for (const b of [samplePng(), await jpg(), strToU8('<svg xmlns="x"/>')]) expect(mendImage(b)).toBe(b);
  });

  it('оборванный JPEG получает метку конца', async () => {
    const b = await jpg();
    expect(jpegInfo(b)).toMatchObject({ width: 200, height: 160, torn: false });
    const cut = b.slice(0, b.length / 2);
    expect(jpegInfo(cut).torn).toBe(true);
    expect(jpegInfo(mendImage(cut))).toMatchObject({ width: 200, height: 160, torn: false });
    // Разбор заголовка не падает, где бы файл ни оборвался
    for (let i = 0; i < 700; i++) expect(jpegInfo(b.slice(0, i)).torn).toBe(true);
  });

  it('у оборванного PNG верх цел, а пропавшее пусто', async () => {
    const b = samplePng(400, 300);
    const was = await env().decodeImage(b);
    const now = await env().decodeImage(mendImage(b.slice(0, b.length * 0.6)));
    expect([now.width, now.height]).toEqual([400, 300]);
    expect(Buffer.compare(Buffer.from(was.data.subarray(0, 400 * 4 * 20)), Buffer.from(now.data.subarray(0, 400 * 4 * 20)))).toBe(0);
    const last = now.data.subarray(-4);
    expect(last[3] === 0 || last.every((x) => x === 255)).toBe(true);
  });

  it('битая страница комикса не мешает остальным, и о ней сказано', async () => {
    const pages = { '1.png': samplePng(), '2.jpg': await jpg(), '3.png': strToU8('пусто'), '4.jpg': (await jpg()).slice(0, 3000), '10.png': samplePng() };
    const [r] = await imagesToPdf([{ name: 'Комикс.cbz', bytes: zipSync(pages) }], o, ctx);
    expect((await inspect(r.bytes)).sizes).toHaveLength(4);
    expect(r.warn).toBe('не удалось прочитать картинок: 1; картинка повреждена, часть её пропала: 4.jpg');
    await expect(imagesToPdf([{ name: 'Комикс.cbz', bytes: zipSync({ '1.png': strToU8('пусто') }) }], o, ctx)).rejects.toThrow('ни одной картинки');
  });

  it('одиночная картинка, которую не прочитать, названа по имени', async () => {
    const png = samplePng();
    await expect(imagesToPdf([{ name: 'Хорошая.png', bytes: png }, { name: 'Скан.png', bytes: png.slice(0, 30) }], o, ctx)).rejects.toThrow('«Скан.png»');
    const [r] = await imagesToPdf([{ name: 'Хорошая.png', bytes: png }], o, ctx);
    expect(r.warn).toBeUndefined();
  });
});
