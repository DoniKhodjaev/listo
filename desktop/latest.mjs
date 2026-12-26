/** Вышла ли новая версия. Спрашиваем у GitHub номер последней и адрес файла для этой системы, о человеке ничего не сообщаем. */
import { say } from './words.mjs';

/** Под этими именами файлы лежат в каждом выпуске: .github/workflows/release.yml */
export function fileFor({ platform, arch, portable, appImage }) {
  if (platform === 'win32') return portable ? 'Listo-Portable.zip' : 'Listo-Setup.exe';
  if (platform === 'darwin') return `Listo-Mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`;
  return appImage ? 'Listo-Linux.AppImage' : 'Listo-Linux.deb';
}

/** @returns {Promise<{ version: string, page: string, file: string }>} file: сам файл, а если его в выпуске нет, страница выпуска */
export async function latest(get, repo, file) {
  let r;
  try {
    r = await get(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store' });
  } catch {
    throw new Error(say().offline);
  }
  if (!r.ok) throw new Error(say().noNews(r.status));
  const { tag_name: tag, html_url: page, assets } = await r.json();
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  const own = `https://github.com/${repo}/releases/`;
  if (!version || page !== `${own}tag/${tag}`) throw new Error(say().noNews(tag));
  const mine = assets?.find((a) => a.name === file)?.browser_download_url;
  return { version, page, file: mine === `${own}download/${tag}/${file}` ? mine : page };
}
