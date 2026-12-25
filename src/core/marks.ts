/** Есть ли в файле слово латиницей. Так, не разбирая документ, узнаём подписанные файлы и запросы на подпись. */
export function contains(bytes: Uint8Array, word: string): boolean {
  const mark = new TextEncoder().encode(word);
  outer: for (let i = bytes.indexOf(mark[0]); i >= 0; i = bytes.indexOf(mark[0], i + 1)) {
    for (let k = 1; k < mark.length; k++) if (bytes[i + k] !== mark[k]) continue outer;
    return true;
  }
  return false;
}

/** Электронная подпись всегда записывает, какие байты она закрывает */
export const hasSeal = (bytes: Uint8Array) => contains(bytes, '/ByteRange');

/** Запрос на подпись лежит отдельным потоком, а его заголовок в PDF никогда не сжимают. Вторую метку ставила версия 1.0. */
export const REQUEST = ['ListoRequest', 'OttiskRequest'];
export const hasRequest = (bytes: Uint8Array) => REQUEST.some((w) => contains(bytes, `/${w}`));

export const fingerprint = async (bytes: Uint8Array): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)), (b) => b.toString(16).padStart(2, '0')).join('');
