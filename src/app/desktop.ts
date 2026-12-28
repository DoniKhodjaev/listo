import type { Lang } from '@/i18n';

/** Мост к программе для компьютера. В браузере его нет, и всё работает без него. */
export interface DiskFile {
  name: string;
  path: string;
  bytes: Uint8Array;
}

/** Пункты меню Проводника по видам файлов. id: инструмент, который откроется. */
export type ExplorerMenu = Record<'pdf' | 'image' | 'office', { id: string; title: string }[]>;

/** Что происходит на той стороне: код открыли, файл идёт (доля от 0 до 1), файл пришёл, файл забрали */
export type PhoneEvent = { kind: 'seen' } | { kind: 'load'; share: number } | { kind: 'file'; name: string; bytes: Uint8Array } | { kind: 'sent'; name: string };

/** Последняя вышедшая версия: её страница на GitHub и файл для этой системы */
export interface Release {
  version: string;
  page: string;
  file: string;
  size: number;
  /** Программа поставит её сама. Иначе файл скачает браузер, а поставит человек */
  self: boolean;
  /** Windows спросит разрешение администратора: программа стоит для всех пользователей */
  admin: boolean;
}

/** Сканер, который нашла программа. place: по сети или подключён к этому компьютеру. note: где стоит или его адрес */
export interface Scanner {
  id: string;
  name: string;
  place: 'net' | 'own';
  note: string;
}

/** Откуда сканер берёт листы: со стекла, из лотка или из лотка с двух сторон. Размеры в миллиметрах */
export interface ScanSource {
  id: 'glass' | 'tray' | 'both';
  width: number;
  height: number;
  dpi: number[];
}

/** Нулевой размер: снять всё, что видит сканер */
export interface ScanOrder {
  source: ScanSource['id'];
  color: 'color' | 'gray';
  dpi: number;
  width: number;
  height: number;
}

export interface DesktopApi {
  version: string;
  /** Язык системы, если человек не выбрал свой */
  lang: Lang;
  /** Программа поставлена из Microsoft Store: новые версии ставит сам магазин */
  store: boolean;
  pathOf(file: File): string;
  openFiles(): Promise<DiskFile[]>;
  readFile(path: string): Promise<Uint8Array>;
  /** Спросить место и сохранить. null — человек передумал */
  saveAs(name: string, bytes: Uint8Array): Promise<string | null>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  chooseFolder(): Promise<string | null>;
  /** Записать в папку, не затирая одноимённые файлы. Возвращает итоговые пути */
  saveMany(folder: string, files: { name: string; bytes: Uint8Array }[]): Promise<string[]>;
  reveal(path: string): void;
  /** act: инструмент, который выбрали в меню Проводника */
  onOpen(cb: (files: DiskFile[], act?: string) => void): void;
  /** Размеры в миллиметрах */
  urlToPdf(url: string, o: { width: number; height: number; landscape: boolean; background: boolean; margin: number }): Promise<Uint8Array>;
  print(name: string, bytes: Uint8Array): Promise<void>;
  listFolder(folder: string): Promise<{ name: string; size: number; time: number }[]>;
  fonts(): Promise<{ family: string; file: string }[]>;
  /** Начать обмен с телефоном: адрес для QR-кода и сети, в которых телефон может найти компьютер. Работает, пока не закроют. */
  phoneOpen(o: { address?: string; files?: { name: string; bytes: Uint8Array }[] }): Promise<{ url: string; address: string; networks: { name: string; address: string }[] }>;
  phoneClose(): Promise<void>;
  latest(): Promise<Release>;
  /** Скачать ту версию, о которой ответил latest, и сверить её. on: доля от 0 до 1 */
  update(on: (share: number) => void): Promise<void>;
  stopUpdate(): Promise<void>;
  /** Закрыться, обновиться и открыться снова. false: человек передумал закрывать, правки не сохранены */
  restart(): Promise<false>;
  /** Действия в меню Проводника: можно ли их включить, включены ли, не устарели ли (сменили язык, папку или версию программы) */
  explorer(): Promise<{ can: boolean; on: boolean; stale: boolean }>;
  setExplorer(menu: ExplorerMenu | null): Promise<void>;
  /** Открывает ли система PDF в Listo по двойному щелчку и можно ли предложить это отсюда */
  opener(): Promise<{ can: boolean; on: boolean }>;
  /** В Windows открывает её настройки: выбрать там может только сам человек */
  setOpener(): Promise<void>;
  /** Команда listo в терминале. can: её включают отсюда, how: строка, которую человек выполнит в терминале сам. null: здесь она не нужна */
  command(): Promise<{ can: boolean; on: boolean; how?: string } | null>;
  setCommand(on: boolean): Promise<void>;
  /** Файл из интернета: программе ответит и сайт, который не пускает к себе чужие страницы */
  fetchFile(url: string, on: (share: number) => void): Promise<{ url: string; disposition: string | null; type: string; bytes: Uint8Array }>;
  stopFetch(): Promise<void>;
  /** Метка времени от сервера: страницам в браузере такие серверы не отвечают */
  stampTime(server: string, query: Uint8Array): Promise<Uint8Array>;
  onPhone(cb: (e: PhoneEvent) => void): () => void;
  /** Найти сканеры. on получает список, как только он вырос: первый виден сразу, а весь поиск длится несколько секунд */
  scanners(on: (list: Scanner[]) => void): Promise<Scanner[]>;
  scannerAt(address: string): Promise<Scanner>;
  scannerLook(id: string): Promise<{ sources: ScanSource[] }>;
  /** Начать снимать. Страницы забирает nextPage: null, когда листы кончились или работу остановили */
  scan(id: string, o: ScanOrder): Promise<void>;
  nextPage(): Promise<Uint8Array | null>;
  stopScan(): Promise<void>;
  /** Ход работы на кнопке в панели задач: от 0 до 1, null убирает */
  progress(value: number | null): void;
  /** Тема и язык: их повторяют рамка окна, меню правой кнопки и окна выбора файлов. Остальное нужно команде в терминале */
  look(o: { theme: 'system' | 'light' | 'dark'; lang: Lang; chosen: boolean; workers: number; ocrLangs?: string[] }): void;
  /** Сценарии для команды listo run: хранилища окна она не видит, поэтому программа держит их копию в файле */
  keepWorkflows(text: string): Promise<void>;
  /** Пункт из строки меню macOS */
  onMenu(cb: (what: string) => void): void;
  /** Окно закрывают: последний шанс дописать черновики */
  onClose(cb: () => Promise<void>): void;
}

declare global {
  interface Window {
    listo?: DesktopApi;
  }
}

/** Свои ошибки программа пишет человеку сама и на его языке. Мост переносит только текст, поэтому помечаем их уже здесь */
const told = (api: DesktopApi) => Object.fromEntries(Object.entries(api).map(([name, f]) => [name, typeof f !== 'function' ? f : (...a: unknown[]) => {
  const r = (f as (...a: unknown[]) => unknown)(...a) as Promise<unknown> | undefined;
  return typeof r?.catch === 'function' ? r.catch((e: Error) => { throw Object.assign(new Error(e.message), { told: true }); }) : r;
}])) as unknown as DesktopApi;

export const desktop: DesktopApi | undefined = typeof window === 'undefined' || !window.listo ? undefined : told(window.listo);

/** Имя программы в списках самой Windows. Пакету из магазина его даёт desktop/store/AppxManifest.xml: «Listo» там занято */
export const nameInWindows = desktop?.store ? 'OpenListo' : 'Listo';
