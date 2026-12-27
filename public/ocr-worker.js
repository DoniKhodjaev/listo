// Tesseract ищет все языки в одной папке. Русский и английский там и лежат, остальные приложение скачивает
// на свою полку, src/services/shelf.ts: отсюда Tesseract получает их, как будто они рядом.
const real = self.fetch.bind(self);
self.fetch = async (url, options) => {
  const code = /(\w+)\.traineddata/.exec(String(url))?.[1];
  if (code) {
    const name = `npm/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`;
    const hit = location.protocol === 'app:'
      ? await real(`./dictionaries/ocr/${name}`).then((r) => (r.ok ? r : undefined), () => undefined)
      : self.caches && await caches.open('listo-ocr').then((box) => box.match(`https://cdn.jsdelivr.net/${name}`), () => undefined);
    if (hit) return hit;
  }
  return real(url, options);
};
importScripts('./vendor/tesseract/worker.min.js');
