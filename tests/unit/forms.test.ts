import { beforeAll, describe, expect, it } from 'vitest';
import { silentCtx as ctx } from '@/core/env';
import { writeXlsx, toCsv } from '@/core/table';
import { withPdfium } from '@/core/pdfium';
import { bake, type FieldObj } from '@/core/ops/bake';
import * as fm from '@/core/ops/forms';
import { installNodeEnv } from './node-env';
import { inspect, makePdf } from './fixtures';

beforeAll(installNodeEnv);

const blank = async () => {
  const f = await makePdf({ pages: 1, text: () => ['Анкета', 'Кому: {{ФИО}}, город {{Город}}'] });
  const fld = (type: FieldObj['type'], name: string, y: number, more: Partial<FieldObj> = {}): FieldObj => ({ id: name + y, page: 0, kind: 'field', type, name, x: 60, y, w: 200, h: 22, ...more });
  const bytes = await bake(f, { erase: {}, assets: {}, objects: [
    fld('text', 'анкета.ФИО', 300), fld('text', 'Сумма', 340), fld('check', 'Согласие', 380, { w: 16, h: 16 }),
    fld('radio', 'Пол', 410, { w: 16, h: 16, options: ['м'] }), fld('radio', 'Пол', 410, { x: 90, w: 16, h: 16, options: ['ж'] }),
    fld('select', 'Отдел', 440, { options: ['Продажи', 'Склад'] }),
  ] }, ctx);
  return { name: 'бланк.pdf', bytes };
};
const shown = (bytes: Uint8Array) => withPdfium({ name: 'x', bytes }, (d) => d.text(0).replace(/\s+/g, ' '));
const values = async (bytes: Uint8Array) => Object.fromEntries((await fm.listFields({ name: 'x', bytes })).map((f) => [f.name, f.value]));

describe('формы', () => {
  it('заполняет и впечатывает', async () => {
    const f = await blank();
    const v = { 'анкета.ФИО': 'Ёлкина Анна', сумма: '1 500 ₽', Согласие: 'да', Пол: 'Ж', Отдел: 'склад' };
    const [r] = await fm.fillForm(f, { values: v, flatten: false });
    expect(await values(r.bytes)).toEqual({ 'анкета.ФИО': 'Ёлкина Анна', Сумма: '1 500 ₽', Согласие: true, Пол: 'ж', Отдел: 'Склад' });
    const [flat] = await fm.fillForm(f, { values: v, flatten: true });
    expect(await fm.listFields({ name: 'x', bytes: flat.bytes })).toEqual([]);
    const text = await shown(flat.bytes);
    for (const w of ['Ёлкина Анна', '1 500 ₽', 'Склад']) expect(text).toContain(w);
  });

  it('невидимые переносы, скопированные с сайта, слово в поле не рвут', async () => {
    const fill = async (flatten: boolean) => (await fm.fillForm(await blank(), { values: { ФИО: 'Кон\u00adстан\u00adти\u00adно\u200bполь\u00adский' }, flatten }))[0].bytes;
    expect(await values(await fill(false))).toMatchObject({ 'анкета.ФИО': 'Константинопольский' });
    expect(await shown(await fill(true))).toContain('Константинопольский');
  });

  it('таблица превращается в пачку документов: и поля, и метки {{…}}', async () => {
    const f = await blank();
    expect(await fm.placeholders(f)).toEqual(['ФИО', 'Город']);
    const rows = [['ФИО', 'Город', 'Сумма', 'Согласие', 'Лишнее'], ['Петров Пётр', 'Казань', 100, 'да', 'x'], ['Сидорова Ольга Константиновна', 'Москва', 250.5, 'нет', 'y']];
    const table = { name: 'данные.xlsx', bytes: writeXlsx([{ name: 'Лист', rows }], { numbers: true }) };
    const out = await fm.mailMerge(f, { table, fileName: 'Анкета {ФИО} {номер}', output: 'files', flatten: false }, ctx);
    expect(out.map((o) => o.name)).toEqual(['Анкета Петров Пётр 1.pdf', 'Анкета Сидорова Ольга Константиновна 2.pdf']);
    expect(out[0].note).toMatch(/Лишнее/);
    expect(await values(out[1].bytes)).toMatchObject({ 'анкета.ФИО': 'Сидорова Ольга Константиновна', Сумма: '250.5', Согласие: false });
    const text = await shown(out[0].bytes);
    expect(text).toMatch(/Кому: .*Петров Пётр, город Казань/);
    expect(text).not.toContain('{{');
    const [one] = await fm.mailMerge(f, { table: { name: 'д.csv', bytes: new TextEncoder().encode(toCsv(rows)) }, fileName: '', output: 'single', flatten: false }, ctx);
    expect(await inspect(one.bytes)).toMatchObject({ ok: true, pages: 2 });
    await expect(fm.mailMerge(f, { table: { name: 'д.csv', bytes: new TextEncoder().encode('а;б\n1;2') }, fileName: '', output: 'files', flatten: false }, ctx)).rejects.toThrow(/не совпали/);
  });

  it.each(['json', 'xfdf', 'fdf', 'csv', 'xlsx'] as const)('данные туда и обратно: %s', async (format) => {
    const f = await blank();
    const [filled] = await fm.fillForm(f, { values: { ФИО: 'Иванов <И>', Сумма: '10; "20"', Согласие: true, Отдел: 'Склад' }, flatten: false });
    const [data] = await fm.exportForm([{ name: 'а.pdf', bytes: filled.bytes }], { format });
    const [back] = await fm.importForm(f, { data: { name: data.name, bytes: data.bytes }, flatten: false });
    expect(await values(back.bytes)).toMatchObject({ 'анкета.ФИО': 'Иванов <И>', Сумма: '10; "20"', Согласие: true, Отдел: 'Склад' });
  });

  it('очищает и снимает блокировку', async () => {
    const [filled] = await fm.fillForm(await blank(), { values: { ФИО: 'Иванов' }, flatten: false });
    const [locked] = await fm.formService({ name: 'x', bytes: filled.bytes }, { action: 'lock' });
    expect((await fm.listFields({ name: 'x', bytes: locked.bytes })).every((f) => f.readOnly)).toBe(true);
    const [open] = await fm.formService({ name: 'x', bytes: locked.bytes }, { action: 'unlock' });
    expect((await fm.listFields({ name: 'x', bytes: open.bytes })).some((f) => f.readOnly)).toBe(false);
    const [clean] = await fm.formService({ name: 'x', bytes: open.bytes }, { action: 'reset' });
    expect(await values(clean.bytes)).toMatchObject({ 'анкета.ФИО': '' });
    await expect(fm.formService(await makePdf(), { action: 'reset' })).rejects.toThrow(/нет полей/);
  });
});
