import PostalMime from 'postal-mime';
import { describe, expect, it } from 'vitest';
import { askLetter, backLetter, eml, header } from '@/app/letter';
import type { SignRequest } from '@/core/signing';

const file = { name: 'Договор № 18 — на подпись.pdf', bytes: Uint8Array.from({ length: 60_001 }, (_, i) => (i * 7919) % 256), mime: 'application/pdf' };
const req: SignRequest = {
  id: 'r', title: 'Договор № 18', from: { name: 'Анна Белова', email: 'anna@example.com' }, note: 'Проверьте реквизиты.\nСпасибо!', due: '2027-01-15', queue: true, made: '2026-12-25T10:00:00Z', zone: 180, hash: '', dates: 'dd.mm.yyyy',
  people: [{ id: 'a', name: 'Иван Петров', email: 'ivan@example.com' }, { id: 'b', name: 'John "JJ" Smith' }], spots: [], answers: [],
};

describe('письма с запросом', () => {
  it('открывается почтовой программой: адрес, тема, текст и вложение целы', async () => {
    const letter = askLetter(req, req.people[0], file, 'https://example.com/app.html#/t/sign-request');
    const bytes = eml(letter);
    const source = new TextDecoder().decode(bytes);
    // Черновик, а не полученное письмо
    expect(source).toMatch(/^X-Unsent: 1\r$/m);
    expect(source).not.toMatch(/[^\x00-\x7f]/);
    expect(source).not.toMatch(/[^\r]\n/);
    expect(Math.max(...source.split('\r\n').map((l) => l.length))).toBeLessThan(200);
    const mail = await PostalMime.parse(bytes);
    expect(mail.to).toEqual([{ name: 'Иван Петров', address: 'ivan@example.com' }]);
    expect(mail.subject).toBe('Подпишите, пожалуйста: Договор № 18');
    const text = mail.text!.replace(/\r\n/g, '\n');
    expect(text).toContain('Здравствуйте, Иван Петров!');
    expect(text).toContain('до 15 января 2027.');
    expect(text).toContain('Проверьте реквизиты.\nСпасибо!');
    expect(text).toContain('https://example.com/app.html#/t/sign-request');
    // По очереди: сказано, кому переслать дальше
    expect(text).toContain('следующему подписанту: John "JJ" Smith');
    expect(text.trimEnd().endsWith('Анна Белова')).toBe(true);
    expect(mail.attachments.map((a) => [a.filename, a.mimeType])).toEqual([[file.name, file.mime]]);
    expect(new Uint8Array(mail.attachments[0].content as ArrayBuffer)).toEqual(file.bytes);
  });

  it('без почты получателя адрес не выдумывает, без сайта зовёт в программу', async () => {
    const letter = askLetter({ ...req, queue: false, due: undefined, note: undefined, from: { name: '' } }, req.people[1], file, '');
    const mail = await PostalMime.parse(eml(letter));
    expect(mail.to ?? []).toEqual([]);
    expect(mail.text).toContain('в программе «Оттиск»');
    expect(mail.text).toContain('в ответ на это письмо');
    expect(mail.text).not.toMatch(/undefined|null|\n\n\n/);
  });

  it('ответ отправителю говорит, все ли подписали', () => {
    const one = { ...req, answers: [{ who: 'a', at: '2026-12-26T10:00:00Z', zone: 180, values: {} }] };
    expect(backLetter(one, file).text).toMatch(/с моей подписью[\s\S]*Иван Петров\n$/);
    expect(backLetter({ ...one, answers: [...one.answers, { ...one.answers[0], who: 'b' }] }, file).text).toContain('кто и когда подписал');
    expect(backLetter(one, file).to).toEqual(req.from);
  });

  it('длинные заголовки режет по буквам, перевод строки в них не пролезает', () => {
    const long = header(`${'Очень длинное название договора '.repeat(6)}\r\nBcc: spy@example.com`);
    expect(long.split('\r\n').every((l) => l.trim().length <= 75 && /^ ?=\?UTF-8\?B\?[\w+/=]+\?=$/.test(l))).toBe(true);
    expect(header('Plain subject')).toBe('Plain subject');
    expect(header('a\r\nBcc: spy@example.com')).toBe('a Bcc: spy@example.com');
  });
});
