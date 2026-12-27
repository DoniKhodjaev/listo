import { lang, t } from '@/i18n';
import { Icon } from '@/ui/icons';
import { Button, IconButton } from '@/ui/kit';
import { system, systemName, touch } from '@/ui/system';
import { useDesk } from './desk';
import { asApp, install, useInstall, useWay } from './install';
import { go } from './router';
import { setSettings, useSettings } from './settings';
import { toastError } from './toast';

const put = () => void install().catch(toastError);
const downloads = () => void window.open(`./${lang() === 'en' ? '' : `${lang()}/`}#download`);

/** Файлы открывает только браузер, который отдаёт их установленным сайтам: Chrome, Edge и их родня */
const opens = !touch && 'launchQueue' in window;

/** Раздел настроек: как поставить сайт и где взять программу */
export function AsApp() {
  const way = useWay();
  const done = useInstall((s) => s.done) || asApp;
  if (!done && !way && touch) return null;
  return (
    <section>
      <h2>{t('Установка')}</h2>
      <div>
        {done && <p className="set-ok"><Icon name="checkCircle" size={20} />{t('Listo установлен и открывается в своём окне')}</p>}
        {done && opens && system === 'windows' && <p>{t('Чтобы двойной щелчок по PDF открывал Listo, нажмите на любой PDF правой кнопкой, выберите «Открыть с помощью», потом «Выбрать другое приложение» и отметьте Listo.')}</p>}
        {done && opens && system === 'mac' && <p>{t('Чтобы двойной щелчок по PDF открывал Listo, выделите любой PDF в Finder и нажмите ⌘I. Там, где указано, чем открывать файл, выберите Listo и примените это ко всем таким файлам.')}</p>}
        {way === 'ask' && (
          <div className="set">
            <span className="lab">{t('Поставить этот сайт как программу')}</span>
            <Button onClick={put}>{t('Установить')}</Button>
            <p className="hint">{opens ? t('Появятся свой значок и своё окно, а PDF можно будет открывать двойным щелчком.') : t('Появится значок, и файлы можно будет отправлять в Listo из других программ.')}</p>
          </div>
        )}
        {way === 'share' && <p>{t('Откройте меню «Поделиться» и выберите «На экран „Домой“». Listo появится среди программ и будет открываться без адресной строки.')}</p>}
        {way === 'share' && <p>{t('Браузеры на iPhone и iPad стирают файлы сайтов, которыми не пользовались неделю. У Listo на экране «Домой» они остаются, но стол там сначала пустой.')}</p>}
        {way === 'dock' && <p>{t('В Safari откройте меню «Файл» и выберите «Добавить в Dock». У Listo появятся свой значок и своё окно, а стол там будет свой, сначала пустой.')}</p>}
        {way === 'menu' && <p>{t('В меню браузера выберите «Установить» или «Добавить на главный экран». Появится значок, и Listo будет открываться без адресной строки.')}</p>}
        {!touch && (
          <div className="set">
            <span className="lab">{systemName ? t`Отдельная программа для ${systemName}` : t('Отдельная программа для компьютера')}</span>
            <Button icon="arrowUpRight" onClick={downloads}>{t('Где скачать')}</Button>
            <p className="hint">{t('Умеет то, чего браузер не разрешает: печатает сам документ, превращает в PDF страницу по адресу, принимает файлы с телефона.')}</p>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Одна строка под столом. Видна тому, кто вернулся к своим файлам, и только пока её не закрыли.
 * Safari и браузеры на iPhone стирают данные сайта после семи дней без него. У сайта на экране «Домой» счёт свой: webkit.org/blog/10218
 */
export function AsAppTip() {
  const way = useWay();
  const shut = useSettings((s) => s.noTip);
  const back = useDesk((s) => s.files.some((f) => f.added < performance.timeOrigin));
  if (shut || !back || !way || way === 'menu') return null;
  const [text, label, run] = way === 'ask'
    ? [opens ? t('Listo можно поставить как программу: со своим окном и двойным щелчком по PDF.') : t('Listo можно поставить на главный экран.'), t('Установить'), put]
    : way === 'share'
      ? [t('Браузер может стереть этот стол, если неделю сюда не заходить. У Listo на экране «Домой» файлы не пропадают.'), t('Как добавить'), () => go('/settings')]
      : [t('Safari может стереть этот стол, если неделю сюда не заходить. В программе для macOS файлы не пропадают.'), t('Где скачать'), downloads];
  return (
    <p className="tip-line">
      <span>{text}</span>
      <Button size="small" onClick={run}>{label}</Button>
      <IconButton small icon="x" label={t('Больше не показывать')} onClick={() => setSettings({ noTip: true })} />
    </p>
  );
}
