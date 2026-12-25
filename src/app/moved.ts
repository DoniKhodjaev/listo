/**
 * До версии 1.1 программа называлась Ottisk. Настройки переносят app.html и index.html, файлы и библиотеку db.ts,
 * а здесь скачанные словари. Копию прежнего сайта для работы без интернета убираем: его адреса больше нет.
 */
export async function moveCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  for (const name of (await caches.keys()).filter((n) => n.startsWith('ottisk-'))) {
    if (/-(ocr|mt)$/.test(name)) {
      const [from, to] = await Promise.all([caches.open(name), caches.open(name.replace('ottisk', 'listo'))]);
      for (const key of await from.keys()) await to.put(key, (await from.match(key))!);
    }
    await caches.delete(name);
  }
  for (const r of (await navigator.serviceWorker?.getRegistrations?.()) ?? []) if (r.scope.endsWith('/ottisk/') && !location.href.startsWith(r.scope)) await r.unregister();
}
