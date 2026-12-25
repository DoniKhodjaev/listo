// Tesseract ищет все языки в одной папке. Русский и английский там и лежат,
// остальные приложение скачивает в кэш браузера: отсюда Tesseract получает их, как будто они рядом.
const real = self.fetch.bind(self);
self.fetch = async (url, options) => {
  const code = /(\w+)\.traineddata/.exec(String(url))?.[1];
  if (code && self.caches) {
    const hit = await caches.open('ottisk-ocr').then((box) => box.match(`https://cdn.jsdelivr.net/npm/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`), () => undefined);
    if (hit) return hit;
  }
  return real(url, options);
};
importScripts('./vendor/tesseract/worker.min.js');
