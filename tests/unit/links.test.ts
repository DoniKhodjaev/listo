import { describe, expect, it } from 'vitest';
import { direct, nameOf } from '@/services/links';

const to = (s: string, own = false) => direct(s, own).href;
const pdf = new TextEncoder().encode('%PDF-1.7 …');

describe('ссылки «поделиться»', () => {
  it('превращаются в ссылки на сам файл', () => {
    const drive = 'https://drive.usercontent.google.com/download?export=download&confirm=t&id=1AbC-d_9';
    for (const s of ['https://drive.google.com/file/d/1AbC-d_9/view?usp=sharing', 'drive.google.com/file/u/0/d/1AbC-d_9/edit', ' https://drive.google.com/open?id=1AbC-d_9 ', 'https://drive.google.com/uc?export=view&id=1AbC-d_9']) expect(to(s)).toBe(drive);
    expect(to('https://drive.google.com/file/d/1AbC/view?resourcekey=0-xyz')).toContain('&resourcekey=0-xyz');
    expect(to('https://docs.google.com/document/d/1AbC/edit#heading=h.1')).toBe('https://docs.google.com/document/d/1AbC/export?format=pdf');
    expect(to('https://docs.google.com/spreadsheets/u/1/d/1AbC/edit?gid=0')).toBe('https://docs.google.com/spreadsheets/d/1AbC/export?format=pdf');
    expect(to('https://docs.google.com/presentation/d/1AbC/edit')).toBe('https://docs.google.com/presentation/d/1AbC/export/pdf');
    expect(to('https://www.dropbox.com/scl/fi/abc/My%20file.pdf?rlkey=k&dl=0')).toBe('https://dl.dropboxusercontent.com/scl/fi/abc/My%20file.pdf?rlkey=k');
    expect(to('https://www.dropbox.com/scl/fi/abc/a.pdf?rlkey=k&dl=0', true)).toBe('https://www.dropbox.com/scl/fi/abc/a.pdf?rlkey=k&dl=1');
    expect(to('https://firm.sharepoint.com/:b:/s/team/Eabc?e=1')).toBe('https://firm.sharepoint.com/:b:/s/team/Eabc?e=1&download=1');
    expect(to('https://github.com/mozilla/pdf.js/blob/master/web/a.pdf')).toBe('https://raw.githubusercontent.com/mozilla/pdf.js/master/web/a.pdf');
  });

  it('остальные адреса не трогает, а непонятные объясняет', () => {
    expect(to('https://example.com/a.pdf?x=1')).toBe('https://example.com/a.pdf?x=1');
    expect(to('example.com/a.pdf')).toBe('https://example.com/a.pdf');
    for (const s of ['', 'просто текст', 'file:///C:/a.pdf', 'javascript:alert(1)', 'http://localhost']) expect(() => to(s), s).toThrow(/не похоже на адрес/);
    expect(() => to('https://drive.google.com/drive/folders/1AbC')).toThrow(/папку/);
  });

  it('имя берёт из ответа, а без него из адреса, и дописывает расширение', () => {
    const at = 'https://example.com/files/%D0%90%D0%BA%D1%82.pdf?x=1';
    expect(nameOf(at, null, 'application/pdf', pdf)).toBe('Акт.pdf');
    expect(nameOf(at, 'attachment; filename="x.pdf"; filename*=UTF-8\'\'%D0%94%D0%BE%D0%B3%D0%BE%D0%B2%D0%BE%D1%80%20%E2%84%96%201.pdf', '', pdf)).toBe('Договор № 1.pdf');
    expect(nameOf(at, 'inline; filename="a \\"b\\".pdf"', '', pdf)).toBe('a _b_.pdf');
    expect(nameOf('https://example.com/download?id=5', null, 'application/octet-stream', pdf)).toBe('download.pdf');
    expect(nameOf('https://example.com/', null, 'text/csv', new Uint8Array(40))).toBe('Файл.csv');
    // Чужой путь в имени не пройдёт
    expect(nameOf(at, 'attachment; filename="..\\\\..\\\\a.pdf"', '', pdf)).not.toMatch(/[\\/]/);
  });
});
