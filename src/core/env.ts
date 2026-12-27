/**
 * Окружение движка. Ядро не знает, где запущено: в браузерном воркере,
 * в программе для компьютера или в тестах Node. Всё внешнее приходит отсюда.
 */
import { t } from '@/i18n';
export interface Raster {
  width: number;
  height: number;
  /** RGBA, 4 байта на пиксель */
  data: Uint8ClampedArray;
}

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export interface Env {
  /** Файл из public/ по относительному пути */
  asset(path: string): Promise<Uint8Array>;
  pdfiumWasm(): Promise<ArrayBuffer>;
  /** Путь или URL к qpdf.wasm */
  qpdfWasm(): string;
  decodeImage(bytes: Uint8Array, mime?: string): Promise<Raster>;
  encodeImage(raster: Raster, mime: ImageMime, quality?: number): Promise<Uint8Array>;
  /** MozJPEG: медленнее браузерного, но при том же размере файла картинка чётче. Качество 1..100 */
  encodeJpeg(raster: Raster, quality: number): Promise<Uint8Array>;
  resizeImage(raster: Raster, width: number, height: number): Promise<Raster>;
}

let current: Env | null = null;

export function setEnv(env: Env): void {
  current = env;
}

export function env(): Env {
  if (!current) throw new Error(t('Движок не инициализирован'));
  return current;
}

export interface PdfFile {
  name: string;
  bytes: Uint8Array;
  password?: string;
  /** Что пропало, пока файл переводили в PDF */
  warn?: string;
}

export interface OutFile {
  name: string;
  bytes: Uint8Array;
  mime: string;
  /** Короткая пометка для списка результатов */
  note?: string;
  /** Часть исходного файла пропала. В отличие от note доходит до человека и через сценарий из многих действий. */
  warn?: string;
}

export interface OpCtx {
  progress(done: number, label?: string): void;
}

export const silentCtx: OpCtx = { progress() {} };

/** Ошибка, текст которой можно показать человеку как есть */
export class UserError extends Error {
  code: string;
  constructor(message: string, code = 'user') {
    super(message);
    this.name = 'UserError';
    this.code = code;
  }
}

/** Часть самой программы не загрузилась: пропала связь или на сайте уже другая версия. Файл человека тут ни при чём */
export const notLoaded = () => new UserError(t('Часть программы не загрузилась. Проверьте интернет и попробуйте ещё раз. Если не поможет, обновите страницу.'), 'load');
/** Так о том же самом говорят Chrome, Firefox и Safari */
export const saysNotLoaded = (text: string) => /dynamically imported module|importing a module|failed to fetch|load failed|networkerror when/i.test(text);

export class PasswordError extends UserError {
  file: string;
  constructor(file: string, wrong: boolean) {
    super(wrong ? t`Пароль к файлу «${file}» не подошёл` : t`Файл «${file}» защищён паролем`, wrong ? 'password-wrong' : 'password');
    this.name = 'PasswordError';
    this.file = file;
  }
}
