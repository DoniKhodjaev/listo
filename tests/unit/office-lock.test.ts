import fs from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { unlockOffice } from '@/core/ops/office-lock';

const load = (name: string) => new Uint8Array(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
const text = (docx: Uint8Array) => strFromU8(unzipSync(docx)['word/document.xml']);

describe('документы Word под паролем', () => {
  it.each([['locked-2007.docx', 'секрет1'], ['locked-2010.docx', 'Секрет 2']])('%s открывается своим паролем и не открывается чужим', async (name, password) => {
    const bytes = load(name);
    const xml = text(await unlockOffice({ name, bytes, password }));
    expect(xml).toContain('Документ под паролем открыт');
    expect(xml).toMatch(/<\/w:document>$/);
    await expect(unlockOffice({ name, bytes, password: password.toUpperCase() })).rejects.toThrow(/не подошёл/);
    await expect(unlockOffice({ name, bytes })).rejects.toThrow(/защищён паролем/);
  }, 30_000);

  it('файл без пароля и старый DOC остаются как есть', async () => {
    const zip = Uint8Array.of(0x50, 0x4b, 3, 4, ...new Array(2000).fill(0));
    expect(await unlockOffice({ name: 'a.docx', bytes: zip, password: 'x' })).toBe(zip);
    // В старом DOC те же сектора, но потоки называются иначе
    const doc = load('locked-2007.docx');
    const at = Buffer.from(doc).indexOf(Buffer.from('EncryptedPackage', 'utf16le'));
    doc.set(Buffer.from('WordDocument____', 'utf16le'), at);
    expect(await unlockOffice({ name: 'a.doc', bytes: doc })).toBe(doc);
  });

  it('битый контейнер не вешает программу', async () => {
    const bytes = load('locked-2007.docx');
    // Каждый сектор указывает сам на себя: по такой цепочке можно ходить вечно
    const v = new DataView(bytes.buffer, bytes.byteOffset);
    for (let i = 0; i < 128; i++) v.setUint32(512 + i * 4, i, true);
    const r = await unlockOffice({ name: 'a.docx', bytes, password: 'секрет1' }).then(() => 'открылся', (e: Error) => e.name);
    expect(['открылся', 'PasswordError', 'UserError']).toContain(r);
  });
});
