/** Вышла ли новая версия. Спрашиваем у GitHub номер последней и адрес файла для этой системы, о человеке ничего не сообщаем. */
import { say } from './words.mjs';

/** Под этими именами файлы лежат в каждом выпуске: .github/workflows/release.yml */
export function fileFor({ platform, arch, portable, appImage }) {
  if (platform === 'win32') return portable ? 'Listo-Portable.zip' : 'Listo-Setup.exe';
  if (platform === 'darwin') return `Listo-Mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`;
  return appImage ? 'Listo-Linux.AppImage' : 'Listo-Linux.deb';
}

/**
 * file: сам файл, а если его в выпуске нет, страница выпуска. size и sum: его размер и отпечаток SHA-256.
 * @returns {Promise<{ version: string, page: string, file: string, size: number, sum: string }>}
 */
export async function latest(get, repo, file) {
  let r;
  try {
    r = await get(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error(say().offline);
  }
  if (!r.ok) throw new Error(say().noNews(r.status));
  const { tag_name: tag, html_url: page, assets } = await r.json();
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  const own = `https://github.com/${repo}/releases/`;
  if (!version || page !== `${own}tag/${tag}`) throw new Error(say().noNews(tag));
  const mine = assets?.find((a) => a.name === file && a.browser_download_url === `${own}download/${tag}/${file}`);
  return { version, page, file: mine?.browser_download_url ?? page, size: mine?.size ?? 0, sum: /^sha256:([\da-f]{64})$/.exec(mine?.digest)?.[1] ?? '' };
}
