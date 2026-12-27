import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as sec from '@/core/ops/security';
import { putTime, readAnswer, timeQuery } from '@/core/ops/timestamp';
import { makeClock } from '../clock';
import { makePdf } from './fixtures';
import { installNodeEnv } from './node-env';

beforeAll(installNodeEnv);

const range = (bytes: Uint8Array) => /\/ByteRange \[(\d+) +(\d+) +(\d+) +(\d+) *\]/.exec(Buffer.from(bytes).toString('latin1'))!.slice(1).map(Number);
const verify = (bytes: Uint8Array) => sec.verifySignatures({ name: 'x.pdf', bytes });

describe('метка времени', () => {
  let pfx: Uint8Array;
  let signed: Uint8Array;
  beforeAll(async () => {
    pfx = (await sec.createCertificate({ name: 'Анна Петрова', years: 3, password: 'пфх1' }))[0].bytes;
    signed = (await sec.sign(await makePdf({ pages: 1 }), { pfx, password: 'пфх1', visible: 'none', page: 0, corner: 'br', width: 70, margin: 12 }))[0].bytes;
  });

  it('встаёт в подпись, не трогая документ, и проверка её показывает', async () => {
    const clock = await makeClock({ at: new Date('2027-03-04T05:06:07Z') });
    const query = await timeQuery(signed);
    const done = await putTime(signed, query, await clock.answer(query));
    expect(done).toMatchObject({ at: '2027-03-04T05:06:07.000Z', by: 'Проверочный сервер времени' });
    // Подписанные куски и длина файла прежние, поменялось только место самой подписи
    const [, b, c, d] = range(signed);
    expect(done.bytes.length).toBe(signed.length);
    expect(done.bytes.subarray(0, b)).toEqual(signed.subarray(0, b));
    expect(done.bytes.subarray(c, c + d)).toEqual(signed.subarray(c, c + d));
    const [s] = await verify(done.bytes);
    expect(s).toMatchObject({ integrity: 'ok', whole: true, inTime: true, time: { at: '2027-03-04T05:06:07.000Z', by: 'Проверочный сервер времени', ok: true } });
    expect((await verify(signed))[0].time).toBeUndefined();
  });

  it('на сервер уходит отпечаток подписи и ничего о документе', async () => {
    const query = await timeQuery(signed);
    expect(query.length).toBeLessThan(90);
    // Каждый запрос со своим случайным числом: старый ответ за новый не выдать
    expect(Buffer.from(await timeQuery(signed)).equals(Buffer.from(query))).toBe(false);
  });

  it('срок сертификата сверяется со временем сервера, а не с часами компьютера', async () => {
    const clock = await makeClock({ at: new Date('2040-01-01T00:00:00Z') });
    const query = await timeQuery(signed);
    expect((await verify((await putTime(signed, query, await clock.answer(query))).bytes))[0].inTime).toBe(false);
  });

  it('чужой ответ, отказ и мусор вместо ответа не принимаются', async () => {
    const [clock, busy] = [await makeClock(), await makeClock({ refuse: 'Too many requests' })];
    const [query, other] = [await timeQuery(signed), await timeQuery(signed)];
    await expect(clock.answer(other).then((a) => putTime(signed, query, a))).rejects.toThrow('Сервер меток времени ответил не на этот запрос');
    await expect(busy.answer(query).then((a) => putTime(signed, query, a))).rejects.toThrow(/Сервер меток времени отказал.*Too many requests/);
    for (const junk of ['<html>', '', '0\u0082']) await expect(putTime(signed, query, new TextEncoder().encode(junk))).rejects.toThrow('Сервер меток времени ответил непонятно');
  });

  it('метка, которую подправили, честной не считается, а сама подпись цела', async () => {
    const clock = await makeClock({ at: new Date('2027-03-04T05:06:07Z') });
    const query = await timeQuery(signed);
    const bytes = (await putTime(signed, query, await clock.answer(query))).bytes.slice();
    // «20270304050607Z» → «20260304050607Z»
    const at = Buffer.from(bytes).indexOf(Buffer.from('20270304050607Z').toString('hex'));
    expect(at).toBeGreaterThan(0);
    bytes[at + 7] = '6'.charCodeAt(0);
    const [s] = await verify(bytes);
    expect(s.integrity).toBe('ok');
    expect(s.time).toMatchObject({ at: '2026-03-04T05:06:07.000Z', ok: false });
  });

  it('метка времени на весь документ из другой программы — не испорченная подпись', async () => {
    const [a, b, c, d] = range(signed);
    const hash = createHash('sha256').update(signed.subarray(a, b)).update(signed.subarray(c, c + d)).digest();
    const token = await (await makeClock({ at: new Date('2027-03-04T05:06:07Z') })).token(hash);
    const bytes = signed.slice();
    bytes.fill(48, b + 1, c - 1);
    bytes.set(new TextEncoder().encode(Buffer.from(token).toString('hex')), b + 1);
    const [s] = await verify(bytes);
    expect(s).toMatchObject({ clock: true, integrity: 'ok', whole: true, date: '2027-03-04T05:06:07.000Z', signer: { subject: 'Проверочный сервер времени' } });
    bytes[700] ^= 1;
    expect((await verify(bytes))[0]).toMatchObject({ clock: true, integrity: 'broken' });
  });

  it('понимает ответы настоящих серверов', async () => {
    const file = (name: string) => new Uint8Array(fs.readFileSync(`tests/fixtures/time/${name}`));
    const names = fs.readdirSync('tests/fixtures/time').filter((x) => x.endsWith('.tsr'));
    expect(names.length).toBe(8);
    for (const name of names) {
      const r = await readAnswer(file('query.tsq'), file(name), new TextEncoder().encode('listo test'));
      expect(r.at.slice(0, 16), name).toBe('2026-12-27T17:45');
      expect(r.by, name).toMatch(/time|tsa/i);
      expect(r.ok, name).toBe(true);
    }
  });
});
