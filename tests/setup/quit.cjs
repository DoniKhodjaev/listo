// Закрывает программу так же, как сам Electron, когда в macOS или Linux нажали Ctrl+C: он ловит обрыв раньше нас.
// Нужно проверке «прервать можно в любой миг» в tests/desktop/terminal.spec.ts, QUIT_AT говорит, через сколько миллисекунд после запуска
const { app } = require('electron');

void app.whenReady().then(() => {
  const ms = Number(process.env.QUIT_AT);
  if (ms) setTimeout(() => app.quit(), ms);
  else app.quit();
});
