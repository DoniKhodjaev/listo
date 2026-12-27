import { beforeAll, describe, expect, it } from 'vitest';
import { PDFName } from '@cantoo/pdf-lib';
import { silentCtx as ctx } from '@/core/env';
import { loadPdf } from '@/core/doc';
import { runQpdf } from '@/core/qpdf';
import { withPdfium } from '@/core/pdfium';
import * as sec from '@/core/ops/security';
import { applyOcr } from '@/core/ops/text';
import { attach, setMeta } from '@/core/ops/decorate';
import { merge } from '@/core/ops/organize';
import { installNodeEnv } from './node-env';
import { addLink, darkness, inspect, makePdf, samplePng } from './fixtures';

beforeAll(installNodeEnv);

const open: sec.ProtectOptions = { allowPrint: 'full', allowCopy: true, allowEdit: true, allowComments: true, allowForms: true, allowAssemble: true, algorithm: 'aes256' };

describe('пароли', () => {
  it('ставит и снимает пароль, в том числе русский', async () => {
    const f = await makePdf({ pages: 2 });
    const [r] = await sec.protect(f, { ...open, openPassword: 'Пароль-1' });
    await expect(withPdfium({ name: 'x', bytes: r.bytes }, (d) => d.pageCount)).rejects.toThrow(/защищён паролем/);
    await expect(sec.unlock({ name: 'x', bytes: r.bytes, password: 'нет' })).rejects.toThrow(/не подошёл/);
    const [u] = await sec.unlock({ name: 'x', bytes: r.bytes, password: 'Пароль-1' });
    expect(await inspect(u.bytes)).toMatchObject({ ok: true, pages: 2 });
    expect((await sec.unlock(f))[0].note).toMatch(/не было/);
  });
  it('запреты без пароля на открытие', async () => {
    const f = await makePdf({ pages: 1 });
    const [r] = await sec.protect(f, { ...open, ownerPassword: 'хозяин', allowPrint: 'none', allowCopy: false, allowEdit: false });
    const q = await runQpdf([r.bytes], ['--show-encryption', '{0}']);
    expect(q.log).toMatch(/print high resolution: not allowed/);
    expect(q.log).toMatch(/extract for any purpose: not allowed/);
    expect(q.log).toMatch(/modify forms: allowed/);
    expect(await withPdfium({ name: 'x', bytes: r.bytes }, (d) => d.pageCount)).toBe(1);
    const [auto] = await sec.protect(f, { ...open, openPassword: 'a', allowCopy: false });
    expect(auto.note).toMatch(/запреты снимает пароль [A-Za-z2-9]{12}/);
    await expect(sec.protect(f, { ...open, openPassword: 'a', ownerPassword: 'a', allowCopy: false })).rejects.toThrow(/должны отличаться/);
    // Файл с запретами спокойно проходит через остальные инструменты
    expect((await inspect((await merge([{ name: 'x', bytes: r.bytes }, f], { bookmarks: false, padOdd: false }, ctx))[0].bytes)).pages).toBe(2);
  });
});

describe('очистка', () => {
  it('убирает скрытое и ничего не ломает', async () => {
    let f = await makePdf({ pages: 1, draw: (d) => { d.addJavaScript('x', 'app.alert(1)'); addLink(d, 0, 'https://tracker.example'); } });
    f = { ...f, bytes: (await attach(f, { files: [{ name: 'a.txt', bytes: new Uint8Array([1]) }] }))[0].bytes };
    f = { ...f, bytes: (await setMeta(f, { author: 'Секретный Автор' }))[0].bytes };
    f = { ...f, bytes: (await applyOcr(f, { replace: false, pages: [{ index: 0, trust: 90, words: [{ text: 'невидимка', x: 50, y: 500, w: 80, h: 12 }] }] })).bytes };
    expect((await inspect(f.bytes)).text[0]).toContain('невидимка');
    const [r] = await sec.sanitize(f, { scripts: true, metadata: true, attachments: true, comments: true, links: true, hiddenText: true, structure: true });
    expect(r.note).toMatch(/невидимый текст: 1/);
    expect(r.note).toMatch(/сценарии и автодействия: 1/);
    expect(r.note).toMatch(/вложения: 1/);
    expect(r.note).toMatch(/ссылки: 1/);
    const i = await inspect(r.bytes);
    expect(i.ok).toBe(true);
    expect(i.text[0]).not.toContain('невидимка');
    expect(i.text[0]).toContain('договор');
    const d = await loadPdf({ name: 'x', bytes: r.bytes });
    expect(d.getAuthor()).toBeUndefined();
    expect(d.catalog.lookup(PDFName.of('Names'))?.toString() ?? '').not.toMatch(/JavaScript|EmbeddedFiles/);
  });
});

describe('электронная подпись', () => {
  let pfx: Uint8Array;
  beforeAll(async () => {
    pfx = (await sec.createCertificate({ name: 'Анна Петрова', organization: 'ООО «Ромашка»', years: 3, password: 'пфх1' }))[0].bytes;
  });
  const base = { password: 'пфх1', visible: 'stamp' as const, page: 0, corner: 'br' as const, width: 70, margin: 12, reason: 'Согласовано', location: 'Казань' };

  it('подписывает, и проверка это подтверждает', async () => {
    const f = await makePdf({ pages: 2, rotate: 90 });
    const [r] = await sec.sign(f, { ...base, pfx });
    const i = await inspect(r.bytes);
    expect(i).toMatchObject({ ok: true, pages: 2 });
    expect(i.text[1]).toContain('Страница 2');
    // Исходный файл внутри цел байт в байт
    expect(r.bytes.subarray(0, f.bytes.length)).toEqual(f.bytes);
    const [s] = await sec.verifySignatures({ name: 'x', bytes: r.bytes });
    expect(s).toMatchObject({ integrity: 'ok', whole: true, inTime: true, reason: 'Согласовано', location: 'Казань', algorithm: 'SHA-256' });
    expect(s.signer).toMatchObject({ subject: 'Анна Петрова', organization: 'ООО «Ромашка»', selfSigned: true });
    // Отметка видна в правом нижнем углу
    expect(await darkness(r.bytes, 1, 0.7, 0.8, 0.28, 0.18, 200)).toBeGreaterThan(0.03);
    expect(await darkness(r.bytes, 0, 0.7, 0.8, 0.28, 0.18, 200)).toBe(0);
  });

  it('замечает правку после подписания', async () => {
    const [r] = await sec.sign(await makePdf({ pages: 1 }), { ...base, pfx, visible: 'none' });
    const bad = r.bytes.slice();
    bad[700] ^= 1;
    expect((await sec.verifySignatures({ name: 'x', bytes: bad }))[0].integrity).toBe('broken');
  });

  it('подпись, внутри которой лежит другой текст, за целую не выдаётся', async () => {
    const forge = (await import('node-forge')).default;
    const plain = (await sec.createCertificate({ name: 'Anna', years: 3, password: 'pfx1' }))[0].bytes;
    const [r] = await sec.sign(await makePdf({ pages: 1 }), { ...base, password: 'pfx1', pfx: plain, visible: 'none' });
    const raw = Buffer.from(r.bytes).toString('latin1');
    const [, b, c, d] = /\/ByteRange \[(\d+) +(\d+) +(\d+) +(\d+) *\]/.exec(raw)!.slice(1).map(Number);
    const bag = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(Buffer.from(plain).toString('latin1')), false, 'pfx1');
    const key = bag.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]![0].key!;
    const cert = bag.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]![0].cert!;
    /** Подпись с текстом внутри вместо подписи на самом документе */
    const around = (inside: string) => {
      const p7 = forge.pkcs7.createSignedData();
      p7.content = forge.util.createBuffer(inside);
      p7.addCertificate(cert);
      p7.addSigner({ key, certificate: cert, digestAlgorithm: forge.pki.oids.sha256 });
      p7.sign();
      const bytes = r.bytes.slice().fill(48, b + 1, c - 1);
      bytes.set(new TextEncoder().encode(forge.asn1.toDer(p7.toAsn1()).toHex()), b + 1);
      return sec.verifySignatures({ name: 'x', bytes });
    };
    const signed = raw.slice(0, b) + raw.slice(c, c + d);
    expect((await around('something else'))[0]).toMatchObject({ integrity: 'broken', note: '' });
    expect((await around(signed))[0].integrity).toBe('ok');
    // Старый вид подписи adbe.pkcs7.sha1: внутри отпечаток документа
    expect((await around(forge.md.sha1.create().update(signed).digest().getBytes()))[0].integrity).toBe('ok');
  });

  it('в созданном сертификате нет страны, которую человек не называл', async () => {
    const forge = (await import('node-forge')).default;
    const bag = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(Buffer.from(pfx).toString('latin1')), false, base.password);
    const cert = bag.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]![0].cert!;
    expect(cert.subject.getField('C')).toBeNull();
    expect(cert.issuer.getField('C')).toBeNull();
  });

  it('вторая подпись не ломает первую', async () => {
    const [one] = await sec.sign(await makePdf({ pages: 1 }), { ...base, pfx, visible: 'image', image: samplePng(200, 80), corner: 'bl' });
    const [two] = await sec.sign({ name: 'x.pdf', bytes: one.bytes }, { ...base, pfx });
    const s = await sec.verifySignatures({ name: 'x', bytes: two.bytes });
    expect(s.map((x) => [x.field, x.integrity, x.whole])).toEqual([['Подпись 1', 'ok', false], ['Подпись 2', 'ok', true]]);
    await expect(sec.sign(await makePdf(), { ...base, pfx, password: 'не тот' })).rejects.toThrow(/не подошёл/);
    expect(await sec.verifySignatures(await makePdf())).toEqual([]);
  });
});
