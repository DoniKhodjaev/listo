// Готовит LibreOffice к работе.
// Сборка держит наготове четыре потока, и обычный документ занимает их все. Новый поток браузер
// запускает, только когда главный освободится, а главный ждёт именно его, и перевод зависает навсегда.
// Ограничение MAX_CONCURRENCY сборка тоже ставит, но слишком поздно: LibreOffice его уже не видит.
const READY = 8;
// Память LibreOffice берёт с запасом: 1 ГБ сразу и до 4 ГБ потом. Телефоны столько не обещают, тогда просим меньше.
// Если не дали и гигабайта, ошибку браузера об этом узнает src/services/office.ts
function memory() {
  for (const maximum of [65536, 49152, 32768, 24576]) {
    try {
      return new WebAssembly.Memory({ initial: 16384, maximum, shared: true });
    } catch { /* просим меньше */ }
  }
  return new WebAssembly.Memory({ initial: 16384, maximum: 16384, shared: true });
}
const load = self.importScripts.bind(self);
// Готовый код LibreOffice приходит вместе с просьбой запуститься: src/services/office.ts
let code;
self.addEventListener('message', (e) => { code ??= e.data.code; });
// Ошибка запуска внутри обещания иначе осталась бы незамеченной, и программа ждала бы ответа до конца срока
self.addEventListener('unhandledrejection', (e) => { throw e.reason; });
self.importScripts = (...urls) => {
  const module = self.Module;
  if (module && !module.preRun) {
    // Тысячи служебных строк о шрифтах и окнах, которых в браузере нет
    module.print = module.printErr = () => {};
    // LibreOffice запускаем мы сами. Иначе рядом стартовала бы и его собственная main, а когда у процессора
    // мало свободных потоков, два одновременных запуска ждут друг друга вечно
    module.noInitialRun = true;
    module.wasmMemory = memory();
    module.instantiateWasm = (imports, ok) => {
      WebAssembly.instantiate(code, imports).then((instance) => ok(instance, code));
      return {};
    };
    module.preRun = [() => {
      self.ENV.SAL_LOG = '0';
      self.ENV.MAX_CONCURRENCY = '4';
      for (let i = 0; i < READY; i++) self.PThread.allocateUnusedWorker();
    }];
  }
  load(...urls);
};
load('./vendor/libreoffice/browser.worker.global.js');
