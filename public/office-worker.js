// Готовит LibreOffice достаточно потоков.
// Сборка держит наготове четыре, а документ с фотографиями просит пять и больше. Новый поток браузер
// запускает, только когда главный освободится, а главный ждёт именно его, и перевод зависает навсегда.
// Ограничение MAX_CONCURRENCY сборка тоже ставит, но слишком поздно: LibreOffice его уже не видит.
const READY = 8;
const load = self.importScripts.bind(self);
// Ошибка запуска внутри обещания иначе осталась бы незамеченной, и программа ждала бы ответа до конца срока
self.addEventListener('unhandledrejection', (e) => { throw e.reason; });
self.importScripts = (...urls) => {
  const module = self.Module;
  if (module && !module.preRun) {
    // Тысячи служебных строк о шрифтах и окнах, которых в браузере нет
    module.print = module.printErr = () => {};
    module.preRun = [() => {
      self.ENV.SAL_LOG = '0';
      self.ENV.MAX_CONCURRENCY = '4';
      for (let i = 0; i < READY; i++) self.PThread.allocateUnusedWorker();
    }];
  }
  load(...urls);
};
load('./vendor/libreoffice/browser.worker.global.js');
