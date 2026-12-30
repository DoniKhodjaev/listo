import { useCallback, useEffect, useState } from 'react';
import { AUTHOR, commandsOf, notesOf } from '@/author';
import { humanSize } from '@/core/pages';
import { colon, lang, LANGS, t, texts } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { Button, Check, Field, Input, Modal, Segmented, Select, Slider } from '@/ui/kit';
import { Icon } from '@/ui/icons';
import { system, systemName } from '@/ui/system';
import { AsApp } from '../AsApp';
import { awake, database, quietly } from '../db';
import { forgetFiles, useDesk } from '../desk';
import { desktop, nameInWindows, type DesktopApi } from '../desktop';
import { ENGINES } from '../engines';
import { setMenu } from '../explorer';
import { Langs } from '../Fields';
import { restoreLibrary } from '../library';
import { askNews, getRelease, readRelease, useNews } from '../news';
import { fetchRest, useOffline } from '../offline';
import { FIRST_LANGS } from '@/services/langs';
import { dropShelf, openShelf, shelfSize } from '@/services/shelf';
import { dropPairs, savedPairs } from '@/services/translate';
import { Command } from '../Command';
import { forgetScenarios } from '../scenarios';
import { setSettings, useSettings } from '../settings';
import { tell } from '../tabs';
import { toast, toastError } from '../toast';
import { startUpdate, useUpdate } from '../update';
import { forgetWatch, useWatch } from '../watch';
import './screens.css';

const cores = navigator.hardwareConcurrency || 4;

/** Что сделать со скачанным файлом новой версии: зависит от его вида */
const HOW: Record<string, string> = texts({
  self: 'Listo скачает обновление, закроется, обновится и откроется снова. Файлы и настройки останутся.',
  exe: 'Установщик скачает браузер. Запустите его, и программа обновится. Файлы и настройки останутся.',
  zip: 'Архив скачает браузер. Закройте Listo и распакуйте архив поверх прежней папки. Файлы и настройки останутся.',
  dmg: 'Образ скачает браузер. Закройте Listo, откройте образ и перетащите новую программу в «Программы» с заменой. Файлы и настройки останутся. macOS снова остановит первый запуск: разрешите его в «Системных настройках», в разделе «Конфиденциальность и безопасность».',
  deb: 'Пакет скачает браузер. Откройте его и установите поверх прежней программы. Файлы и настройки останутся.',
  AppImage: 'Файл скачает браузер. Положите его на место прежнего и разрешите запуск. Файлы и настройки останутся.',
});

export default function Settings() {
  const s = useSettings();
  const [size, setSize] = useState<number | null>(null);
  const [langs, setLangs] = useState<string[]>([]);
  const [pairs, setPairs] = useState<Awaited<ReturnType<typeof savedPairs>>>([]);
  const [ask, setAsk] = useState(false);
  const refresh = async () => {
    const used = (await navigator.storage?.estimate?.().catch(() => null))?.usage;
    setSize(used === undefined ? null : used + await shelfSize().catch(() => 0));
    const urls = await openShelf('ocr').then((shelf) => shelf.urls()).catch(() => []);
    setLangs(urls.map((url) => /(\w+)\.traineddata/.exec(url)?.[1] ?? '').filter(Boolean));
    setPairs(await savedPairs());
  };
  useEffect(() => {
    document.title = t('Настройки — Listo');
    void refresh();
  }, []);
  const wipe = async () => {
    if (!(await awake())) {
      setAsk(false);
      return toast(t('Стереть не получилось: хранилище браузера не отвечает. Закройте другие вкладки с Listo и попробуйте ещё раз.'), { kind: 'bad', ms: 12_000 });
    }
    await quietly(async () => {
      const d = await database();
      for (const store of ['files', 'assets', 'kv'] as const) await d.clear(store);
    });
    await dropShelf('ocr').catch(() => {});
    await dropPairs();
    useDesk.setState({ files: [], picked: [] });
    Object.keys(useWatch.getState().map).forEach(forgetWatch);
    forgetScenarios();
    tell('wiped');
    await restoreLibrary();
    setAsk(false);
    toast(t('Всё стёрто'), { kind: 'good' });
    void refresh();
  };
  return (
    <div className="page-screen settings">
      <header><h1>{t('Настройки')}</h1></header>
      <section>
        <h2>{t('Вид')}</h2>
        <div>
          <div className="set"><span className="lab">{t('Язык')}</span><Select label={t('Язык')} value={lang()} onValue={(v) => setSettings({ lang: v })} options={LANGS} /></div>
          <div className="set"><span className="lab">{t('Тема')}</span><Segmented label={t('Тема')} value={s.theme} onValue={(theme) => setSettings({ theme })} options={[['system', t('Как в системе')], ['light', t('Светлая')], ['dark', t('Тёмная')]]} /></div>
        </div>
      </section>
      <section>
        <h2>{t('Ваше имя')}</h2>
        <div><Field hint={t('Подставится в заметки и пометки, которые вы оставляете в документах')}><Input value={s.author} onValue={(author) => setSettings({ author })} aria-label={t('Ваше имя')} /></Field></div>
      </section>
      <section>
        <h2>{t('Распознавание текста')}</h2>
        <div>
          <Field label={t('Языки ваших документов')} hint={t('Русский и английский лежат внутри. Остальные скачаются один раз, при первом распознавании. Чем меньше языков, тем быстрее и точнее.')}><Langs value={s.ocrLangs ?? FIRST_LANGS} onValue={(ocrLangs) => ocrLangs.length && setSettings({ ocrLangs })} /></Field>
          {langs.length > 0 && <p className="hint">{t`Скачаны: ${langs.map((c) => OCR_LANGS.find(([x]) => x === c)?.[1] ?? c).join(', ')}`}</p>}
        </div>
      </section>
      {pairs.length > 0 && (
        <section>
          <h2>{t('Перевод документов')}</h2>
          <div>
            <p>{t`Скачаны словари: ${pairs.map((p) => p.title).join(', ')}. На диске они занимают ${humanSize(pairs.reduce((n, p) => n + p.size, 0))}.`}</p>
            <div className="screen-do"><Button icon="trash" onClick={() => void dropPairs().then(refresh).then(() => toast(t('Словари удалены'), { kind: 'good' }))}>{t('Удалить словари')}</Button></div>
          </div>
        </section>
      )}
      <section>
        <h2>{t('Скорость')}</h2>
        <div>
          <Field label={t('Сколько файлов обрабатывать сразу')} value={s.workers} hint={t`Процессор даёт потоков: ${cores}. Больше — быстрее, но нужно больше памяти.`}>
            <Slider label={t('Сколько файлов обрабатывать сразу')} min={1} max={Math.min(12, Math.max(4, cores))} value={s.workers} onValue={(workers) => setSettings({ workers })} />
          </Field>
        </div>
      </section>
      <section>
        <h2>{t('Память')}</h2>
        <div>
          <Check value={s.remember} onValue={(remember) => { setSettings({ remember }); if (!remember) void forgetFiles().then(refresh); }} hint={`${desktop ? t('Файлы хранятся только на этом компьютере.') : t('Файлы хранятся только в этом браузере.')} ${t('Файлы тяжелее 150 МБ не запоминаются. Выключите, если вы здесь не один.')}`}>{t('Оставлять файлы на столе до следующего раза')}</Check>
          <div className="screen-do" style={{ alignItems: 'center', marginTop: 10 }}>
            <Button bad icon="trash" onClick={() => setAsk(true)}>{t('Стереть всё')}</Button>
            {size !== null && <span className="hint">{t`Занято ${humanSize(size)}`}</span>}
          </div>
        </div>
      </section>
      {!desktop && <AsApp />}
      {desktop && <Opener />}
      {desktop && <Explorer />}
      {desktop && <Terminal />}
      {desktop && <Versions />}
      <Offline />
      <section>
        <h2>{t('О программе')}</h2>
        <div>
          <p>{t`Listo ${desktop ? t`${desktop.version} для ${systemName}` : __APP_VERSION__}. Бесплатный, с открытым кодом, лицензия MIT. Файлы никуда не отправляются: вся работа идёт на вашем устройстве.`}</p>
          <p>{desktop && !desktop.store && s.news
            ? t('В интернет программа выходит за новыми языками распознавания и перевода, по адресам, которые вы вставите сами, за номером последней версии и, когда вы согласитесь, за самим обновлением.')
            : t('В интернет программа выходит только за новыми языками распознавания и перевода и по адресам, которые вы вставите сами.')}</p>
          <dl className="engines">
            {ENGINES.map((e) => <div key={e.name}><dt><a href={e.url} target="_blank" rel="noreferrer">{e.name}</a></dt><dd>{e.what}</dd><dd>{e.license}</dd></div>)}
          </dl>
          <p><a href="./licenses.txt" target="_blank" rel="noreferrer">{t('Полный список и тексты лицензий')}</a></p>
          <p>{colon(t('Автор Listo'), '')}<a href={AUTHOR.linkedin || AUTHOR.github} target="_blank" rel="noreferrer">{AUTHOR.name}</a></p>
        </div>
      </section>
      {ask && (
        <Modal title={t('Стереть всё?')} onClose={() => setAsk(false)} foot={<><Button onClick={() => setAsk(false)}>{t('Отмена')}</Button><Button bad onClick={() => void wipe()}>{t('Стереть всё')}</Button></>}>
          <p>{t('Исчезнут файлы со стола, подписи, печати, вырезки, сценарии, скачанные языки и словари. Вернуть их будет нельзя. Документы на диске останутся.')}</p>
        </Modal>
      )}
    </div>
  );
}

/** Двойной щелчок по PDF. Пока Listo не выбран, здесь кнопка, а потом просто ответ, что всё в порядке. */
function Opener() {
  const [state, setState] = useState<{ can: boolean; on: boolean } | null>(null);
  const look = useCallback(() => void desktop!.opener().then(setState, () => {}), []);
  useEffect(() => {
    look();
    // Выбирают в настройках системы, поэтому спрашиваем снова, когда человек вернулся в окно
    addEventListener('focus', look);
    return () => removeEventListener('focus', look);
  }, [look]);
  if (!state || (!state.can && system !== 'mac')) return null;
  return (
    <section>
      <h2>{t('Файлы PDF')}</h2>
      <div>
        {state.on ? <p className="set-ok"><Icon name="checkCircle" size={20} />{t('Двойной щелчок по PDF открывает Listo')}</p> : state.can ? (
          <div className="set">
            <span className="lab">{t('Двойной щелчок по PDF может сразу открывать Listo')}</span>
            <Button onClick={() => void desktop!.setOpener().then(look, toastError)}>{t('Открывать PDF в Listo')}</Button>
            {system === 'windows' && <p className="hint">{t`Откроются настройки Windows. Нажмите там на «.pdf» и выберите ${nameInWindows}.`}</p>}
          </div>
        ) : <p>{t('Чтобы двойной щелчок по PDF открывал Listo, выделите любой PDF в Finder и нажмите ⌘I. Там, где указано, чем открывать файл, выберите Listo и примените это ко всем таким файлам.')}</p>}
      </div>
    </section>
  );
}

function Explorer() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => void desktop!.explorer().then((s) => setOn(s.can ? s.on : null), () => {}), []);
  if (on === null) return null;
  const turn = (next: boolean) => {
    setOn(next);
    setMenu(next).catch((e) => { setOn(!next); toastError(e); });
  };
  return (
    <section>
      <h2>{t('Проводник Windows')}</h2>
      <div>
        <Check value={on} onValue={turn} hint={t('Правая кнопка на PDF: открыть, править, объединить, разделить, сжать, распознать, защитить. На картинках и документах Word, Excel, PowerPoint: сделать PDF. В Windows 11 пункт «Listo» лежит в «Показать дополнительные параметры».')}>{t('Действия в меню файла')}</Check>
      </div>
    </section>
  );
}

/** Инструменты и сценарии без окна программы: listo merge a.pdf b.pdf */
function Terminal() {
  const [state, setState] = useState<Awaited<ReturnType<DesktopApi['command']>>>(null);
  const look = useCallback(() => void desktop!.command().then(setState, () => {}), []);
  useEffect(() => {
    look();
    // Строку выполняют в терминале, поэтому спрашиваем снова, когда человек вернулся в окно
    addEventListener('focus', look);
    return () => removeEventListener('focus', look);
  }, [look]);
  if (!state) return null;
  const { can, on, how } = state;
  const turn = (on: boolean) => {
    setState({ can, on });
    desktop!.setCommand(on).catch((e) => { setState({ can, on: !on }); toastError(e); });
  };
  const about = t('Инструменты и сценарии работают и без окна программы: с одним файлом или сразу со всей папкой.');
  const start = t`Откройте новый терминал и наберите ${'listo help'}.`;
  return (
    <section>
      <h2>{t('Терминал')}</h2>
      <div>
        {can ? <Check value={on} onValue={turn} hint={`${about} ${start}`}>{t('Команда listo')}</Check> : on ? (
          <>
            <p className="set-ok"><Icon name="checkCircle" size={20} />{t('Команда listo работает в терминале')}</p>
            <p className="hint">{`${about} ${start}`}</p>
          </>
        ) : (
          <>
            <p>{`${about} ${system === 'mac' ? t('Чтобы появилась команда listo, один раз выполните в Терминале эту строку. macOS попросит ваш пароль.') : t('Вместо команды listo пишите имя файла и две черты:')}`}</p>
            <Command text={how!} />
          </>
        )}
        <div className="screen-do"><Button onClick={() => void window.open(commandsOf(lang()))}>{t('Все команды и примеры')}</Button></div>
      </div>
    </section>
  );
}

function Versions() {
  const on = useSettings((s) => s.news);
  const fresh = useNews();
  const [state, setState] = useState<'' | 'wait' | 'last'>('');
  const check = () => {
    setState('wait');
    askNews().then((r) => setState(r ? '' : 'last'), (e) => { setState(''); toastError(e); });
  };
  const how = fresh && HOW[fresh.self ? 'self' : fresh.file.split('.').pop()!];
  const now = useUpdate((x) => x.now);
  if (desktop!.store) {
    return (
      <section>
        <h2>{t('Новые версии')}</h2>
        <div className="set">
          <span className="lab">{t`У вас версия ${desktop!.version}.`}</span>
          <Button onClick={() => void window.open(notesOf(desktop!.version))}>{t('Что нового')}</Button>
          <p className="hint">{t('Listo поставлен из Microsoft Store, и новые версии ставит сам магазин.')}</p>
        </div>
      </section>
    );
  }
  return (
    <section>
      <h2>{t('Новые версии')}</h2>
      <div>
        <div className="set">
          <span className="lab" role="status">{fresh ? t`Вышла версия ${fresh.version}. У вас ${desktop!.version}.` : state === 'last' ? t`У вас последняя версия, ${desktop!.version}.` : t`У вас версия ${desktop!.version}.`}</span>
          {fresh ? (
            <div className="screen-do">
              <Button onClick={() => readRelease(fresh)}>{t('Что нового')}</Button>
              {fresh.self
                ? <Button main icon="download" onClick={() => void startUpdate(fresh)}>{now?.stage === 'load' ? t`Загружаю, ${Math.floor(now.share * 100)} %` : now?.stage === 'ready' ? t('Обновить и открыть заново') : t('Обновить')}</Button>
                : <Button main icon="download" onClick={() => getRelease(fresh)}>{t('Скачать')}</Button>}
            </div>
          ) : <Button busy={state === 'wait'} disabled={state === 'wait'} onClick={check}>{t('Проверить сейчас')}</Button>}
          {how && <p className="hint">{how}</p>}
        </div>
        <Check value={on} onValue={(news) => setSettings({ news })} hint={t('Раз в день программа спрашивает у GitHub номер последней версии. О вас и ваших файлах она ничего не сообщает.')}>{t('Сообщать о новых версиях')}</Check>
      </div>
    </section>
  );
}

function Offline() {
  const s = useOffline((x) => x.state);
  const [asked, setAsked] = useState(false);
  if (!s) return null;
  const ready = s.done >= s.total;
  const { office, nets } = s.rest;
  const size = humanSize(office + nets);
  const what = !nets ? t`${size}, чтобы открывать Word, Excel и PowerPoint` : !office ? t`${size}, чтобы точнее читать трудные сканы` : t`${size}, чтобы открывать Word, Excel и PowerPoint и точнее читать трудные сканы`;
  return (
    <section>
      <h2>{t('Без интернета')}</h2>
      <div>
        {!ready && <p>{t`Загружено ${humanSize(s.done)} из ${humanSize(s.total)}. ${s.full ? t('На диске не хватает места для остального.') : s.busy ? t('Работать можно уже сейчас, остальное загрузится само.') : t('Остальное загрузится, когда появится интернет.')}`}</p>}
        {ready && <p>{office + nets ? t('Инструменты и распознавание на русском и английском уже работают без интернета.') : t('Загружено всё. Интернет понадобится только для новых языков распознавания.')}</p>}
        {ready && office + nets > 0 && (
          <div className="screen-do" style={{ alignItems: 'center', marginTop: 10 }}>
            <Button icon="download" busy={asked && s.busy} onClick={() => { setAsked(true); fetchRest(); }}>{t('Загрузить остальное')}</Button>
            <span className="hint">{s.full ? t('На диске не хватает места. Освободите его и повторите.') : what}</span>
          </div>
        )}
      </div>
    </section>
  );
}
