import { useEffect, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { lang, onLang } from '@/i18n';
import { watchKeyboard } from '@/ui/keyboard';
import { watchTaps } from '@/ui/taps';
import { watchTyping } from '@/ui/typing';
import './app.css';
import { App } from './App';
import { closeDb } from './db';
import { addFiles, insist, restoreDesk, whenBack, whenStored } from './desk';
import { desktop } from './desktop';
import { freshenMenu, fromExplorer, look } from './explorer';
import { takeIncoming } from './incoming';
import { restoreLibrary } from './library';
import { fromMenu } from './menu';
import { moveCaches } from './moved';
import { startNews } from './news';
import { startOffline } from './offline';
import { restoreScenarios } from './scenarios';
import { hear } from './tabs';
import { restoreWatch } from './watch';
import './install';
import { applyLang, startSettings } from './settings';

startSettings();
watchKeyboard();
watchTaps();
watchTyping();
void moveCaches().catch(console.warn);
const restored = insist(restoreDesk());
// Хранилище молчит — присланное открываем и без вчерашних файлов
const onDesk = whenBack().then(takeIncoming).then(look);
void restoreLibrary();
void restoreScenarios().then(restoreWatch);
// В другой вкладке всё стёрли: здесь тоже ничего не должно остаться
hear('wiped', () => { closeDb(); location.reload(); });
desktop?.onMenu(fromMenu);
// Сначала стол, потом файл из Проводника: так он ляжет поверх вчерашних
void onDesk.finally(() => desktop?.onOpen(fromExplorer));
startNews();

// Файл, открытый «с помощью» установленного веб-приложения
type Launch = { files: FileSystemFileHandle[] };
(window as unknown as { launchQueue?: { setConsumer(cb: (p: Launch) => void): void } }).launchQueue?.setConsumer((p) => {
  void onDesk.then(async () => look(await addFiles(await Promise.all(p.files.map(async (handle) => ({ file: await handle.getFile(), handle }))), { once: true })));
});

void startOffline(Promise.all([restored, onDesk]).then(whenStored));

/** При смене языка экран собирается заново: всё, что на столе и в редакторе, живёт не в нём */
function Root() {
  const now = useSyncExternalStore(onLang, lang);
  useEffect(() => void freshenMenu().catch(console.error), [now]);
  return <App key={now} />;
}
// В слишком старом браузере вместо программы стоит объяснение: app.html
const root = document.getElementById('root');
if (root) void applyLang().then(() => createRoot(root).render(<Root />));
