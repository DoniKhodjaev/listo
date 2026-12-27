/** Терминал, из которого вызвали Listo. По ту сторону моста desktop/terminal.mjs и desktop/named.mjs. */
export interface Source {
  path: string;
  name: string;
  /** Назван сам, а не попал под маску и не лежит в названной папке */
  chosen: boolean;
}

export interface Place {
  /** Рядом с каким исходным файлом */
  beside?: string;
  /** Куда велел человек: слово из команды */
  out?: string;
  name: string;
  overwrite?: boolean;
}

export interface Terminal {
  words: string[];
  /** То, что выбрали в настройках окна */
  settings: { workers?: number; ocrLangs?: string[] };
  /** Пароли из переменных LISTO_… */
  env: Record<string, string>;
  /** Кто читает вывод: человек с экрана или другая программа. Человеку показываем ход работы и пояснения */
  screen: { out: boolean; err: boolean; width: number };
  /** Файл, папка или маска → файлы */
  find(word: string): Promise<Source[]>;
  read(path: string): Promise<Uint8Array>;
  /** То, что передала предыдущая программа */
  input(): Promise<Uint8Array>;
  target(word: string): Promise<{ folder: boolean; path: string; exists: boolean }>;
  /** Записать результат. Возвращает путь: короткий, если файл внутри текущей папки */
  save(o: Place, bytes: Uint8Array): Promise<string>;
  print(what: string | Uint8Array): Promise<void>;
  complain(text: string): Promise<void>;
  progress(share: number, label?: string): void;
  /** Сценарии человека: окно программы складывает их в файл */
  workflows(): Promise<Uint8Array | null>;
  exit(code: number): void;
}

declare global {
  interface Window {
    terminal?: Terminal;
  }
}
