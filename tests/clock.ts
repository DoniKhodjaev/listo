import { webcrypto } from 'node:crypto';
import * as asn from 'asn1js';
import * as pk from 'pkijs';

const engine = new pk.CryptoEngine({ name: 'node', crypto: webcrypto as never });
const word = (type: string, value: string) => new pk.AttributeTypeAndValue({ type, value: new asn.Utf8String({ value }) });

export interface Clock {
  /** Ответ на запрос, как у настоящего сервера времени (RFC 3161) */
  answer(query: Uint8Array): Promise<Uint8Array>;
  /** Метка на готовый отпечаток, без запроса: так её ставят другие программы */
  token(hash: Uint8Array): Promise<Uint8Array>;
}

/** Свой маленький сервер времени: проверки не ходят в интернет. at — который час он называет */
export async function makeClock(o: { name?: string; at?: Date; refuse?: string } = {}): Promise<Clock> {
  const keys = (await webcrypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const cert = new pk.Certificate({ version: 2, serialNumber: new asn.Integer({ value: 77 }) });
  for (const who of [cert.issuer, cert.subject]) who.typesAndValues.push(word('2.5.4.3', o.name ?? 'Проверочный сервер времени'));
  cert.notBefore.value = new Date('2020-01-01T00:00:00Z');
  cert.notAfter.value = new Date('2045-01-01T00:00:00Z');
  cert.extensions = [new pk.Extension({ extnID: '2.5.29.37', critical: true, extnValue: new pk.ExtKeyUsage({ keyPurposes: ['1.3.6.1.5.5.7.3.8'] }).toSchema().toBER(false) })];
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey, engine);
  await cert.sign(keys.privateKey, 'SHA-256', engine);

  let serial = 100;
  const seal = async (messageImprint: pk.MessageImprint, nonce?: asn.Integer) => {
    const info = new pk.TSTInfo({ version: 1, policy: '1.2.3.4.1', messageImprint, serialNumber: new asn.Integer({ value: serial++ }), genTime: o.at ?? new Date(), nonce });
    const signed = new pk.SignedData({
      version: 3,
      encapContentInfo: new pk.EncapsulatedContentInfo({ eContentType: '1.2.840.113549.1.9.16.1.4', eContent: new asn.OctetString({ valueHex: info.toSchema().toBER(false) }) }),
      signerInfos: [new pk.SignerInfo({ version: 1, sid: new pk.IssuerAndSerialNumber({ issuer: cert.issuer, serialNumber: cert.serialNumber }) })],
      certificates: [cert],
    });
    await signed.sign(keys.privateKey, 0, 'SHA-256', undefined, engine);
    return new pk.ContentInfo({ contentType: '1.2.840.113549.1.7.2', content: signed.toSchema(true) });
  };
  return {
    async answer(query) {
      const ask = pk.TimeStampReq.fromBER(new Uint8Array(query).buffer);
      const no = o.refuse ? new pk.PKIStatusInfo({ status: 2, statusStrings: [new asn.Utf8String({ value: o.refuse })] }) : null;
      const reply = new pk.TimeStampResp(no ? { status: no } : { status: new pk.PKIStatusInfo({ status: 0 }), timeStampToken: await seal(ask.messageImprint, ask.nonce) });
      return new Uint8Array(reply.toSchema().toBER(false));
    },
    async token(hash) {
      const imprint = new pk.MessageImprint({ hashAlgorithm: new pk.AlgorithmIdentifier({ algorithmId: '2.16.840.1.101.3.4.2.1' }), hashedMessage: new asn.OctetString({ valueHex: hash.slice().buffer }) });
      return new Uint8Array((await seal(imprint)).toSchema().toBER(false));
    },
  };
}
