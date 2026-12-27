import { BrowserWindow, net, session } from 'electron';
import { say } from './words.mjs';

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Открыть адрес в невидимом окне и сохранить страницу в PDF. Чужая страница живёт отдельно от программы и её данных. */
export async function urlToPdf(url, o) {
  const target = new URL(url);
  if (!/^https?:$/.test(target.protocol)) throw new Error(say().needHttp);
  const own = session.fromPartition(`web-${Date.now()}`);
  own.setPermissionRequestHandler((_w, _p, done) => done(false));
  own.on('will-download', (e) => e.preventDefault());
  // Сайты узнают обычный Chrome и не отдают упрощённую страницу
  own.setUserAgent(own.getUserAgent().replace(/\s(listo|electron)\/\S+/gi, ''));
  const win = new BrowserWindow({ show: false, width: 1280, height: 1600, webPreferences: { session: own, sandbox: true, contextIsolation: true, backgroundThrottling: false, spellcheck: false } });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.setAudioMuted(true);
    const late = wait(60_000).then(() => 'late');
    const load = win.loadURL(target.href).then(() => 'ok', (e) => {
      // Переадресация внутри страницы прерывает первую загрузку, это не ошибка
      if (e.code === 'ERR_ABORTED') return 'ok';
      throw new Error(e.code === 'ERR_NAME_NOT_RESOLVED' ? say().noSite(target.hostname) : e.code === 'ERR_INTERNET_DISCONNECTED' ? say().offline : say().siteFailed(e.code ?? e.message));
    });
    if ((await Promise.race([load, late])) === 'late' && !win.webContents.getURL()) throw new Error(say().siteLate);
    // Прокрутка будит картинки, которые грузятся по мере чтения
    await Promise.race([wait(12_000), win.webContents.executeJavaScript(`(async () => {
      const step = innerHeight * 0.8;
      for (let y = 0, n = 0; y < document.documentElement.scrollHeight && n < 60; y += step, n++) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
      scrollTo(0, 0);
      await document.fonts.ready;
      await Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; })));
    })()`).catch(() => {})]);
    await wait(300);
    const inch = (mm) => mm / 25.4;
    const m = Math.max(0, inch(o.margin ?? 10));
    return await win.webContents.printToPDF({
      pageSize: { width: inch(o.width), height: inch(o.height) },
      landscape: !!o.landscape,
      printBackground: !!o.background,
      margins: { top: m, bottom: m, left: m, right: m },
      generateTaggedPDF: true,
      generateDocumentOutline: true,
    });
  } finally {
    win.destroy();
    void own.clearStorageData();
  }
}

/**
 * Попросить метку у сервера, который выбрал человек. Уходит только короткий запрос с отпечатком подписи.
 * Наружу эта дверь узкая: длинного не пошлёт, а в ответ примет одну лишь метку.
 */
export async function stampTime(server, query) {
  const target = URL.canParse(server) ? new URL(server) : null;
  if (!target || !/^https?:$/.test(target.protocol)) throw new Error(say().needHttp);
  if (!(query?.length < 200)) throw new Error('query');
  const silent = () => new Error(say().clockSilent(target.host));
  const strange = () => new Error(say().notClock(target.host));
  let r;
  try {
    r = await net.fetch(target.href, {
      method: 'POST', body: Buffer.from(query), headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
      signal: AbortSignal.timeout(20_000), credentials: 'omit', referrerPolicy: 'no-referrer', bypassCustomProtocolHandlers: true,
    });
  } catch (e) {
    throw /ERR_NAME_NOT_RESOLVED/.test(e.message) ? new Error(say().noSite(target.hostname)) : /ERR_INTERNET_DISCONNECTED/.test(e.message) ? new Error(say().offline) : silent();
  }
  if (r.status >= 500 || r.status === 429) throw silent();
  if (!r.ok || !/^application\/timestamp-reply\b/i.test(r.headers.get('content-type') ?? '')) {
    void r.body?.cancel().catch(() => {});
    throw strange();
  }
  const parts = [];
  let n = 0;
  try {
    for await (const part of r.body) {
      parts.push(part);
      n += part.length;
      if (n > 100_000) break;
    }
  } catch { throw silent(); }
  if (n > 100_000) throw strange();
  return new Uint8Array(Buffer.concat(parts));
}

const LIMIT = 1024 * 2 ** 20;
let stop = null;
export const stopFetch = () => stop?.abort();

/** Скачать файл по ссылке, которую вставил человек. Входы в чужие сайты с этого компьютера не используем. */
export async function fetchFile(url, on) {
  if (!/^https?:\/\//i.test(url)) throw new Error(say().needHttp);
  stopFetch();
  const own = (stop = new AbortController());
  let r;
  try {
    r = await net.fetch(url, { signal: own.signal, credentials: 'omit', referrerPolicy: 'no-referrer', bypassCustomProtocolHandlers: true });
  } catch (e) {
    if (own.signal.aborted) throw new Error('stopped');
    const code = /ERR_\w+/.exec(e.message)?.[0];
    throw new Error(code === 'ERR_NAME_NOT_RESOLVED' ? say().noSite(new URL(url).hostname) : code === 'ERR_INTERNET_DISCONNECTED' ? say().offline : say().fileFailed(code ?? e.message));
  }
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? say().fileClosed : r.status === 404 || r.status === 410 ? say().fileGone : say().fileFailed(r.status));
  const total = +(r.headers.get('content-length') ?? 0);
  const parts = [];
  let n = 0;
  let told = 0;
  for await (const part of r.body) {
    parts.push(part);
    n += part.length;
    if (Math.max(n, total) > LIMIT) {
      own.abort();
      throw new Error(say().fileBig);
    }
    if (total && Date.now() - told > 120) {
      told = Date.now();
      on(Math.min(1, n / total));
    }
  }
  return { url: r.url || url, disposition: r.headers.get('content-disposition'), type: r.headers.get('content-type') ?? '', bytes: new Uint8Array(Buffer.concat(parts)) };
}
