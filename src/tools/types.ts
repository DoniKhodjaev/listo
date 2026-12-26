import type { OutFile, PdfFile } from '@/core/env';
import type { Asset } from '@/app/db';
import type { FileKind } from '@/core/kinds';
import type { Box } from '@/core/pdfium';
import { texts } from '@/i18n';
import type { Choice } from '@/ui/kit';

export type Opts = Record<string, any>;

export interface ToolCtx {
  signal?: AbortSignal;
  progress(done: number, label?: string): void;
}

export interface Mark extends Box {
  title: string;
}

export interface FileValue {
  name: string;
  bytes: Uint8Array;
  /** Если взято из библиотеки */
  id?: string;
}

interface Common {
  k: string;
  label?: string;
  hint?: string;
  when?: (o: Opts) => boolean;
}

export type FieldDef = Common &
  (
    | { t: 'text'; placeholder?: string }
    | { t: 'area'; placeholder?: string; rows?: number }
    | { t: 'password'; placeholder?: string }
    | { t: 'number'; min?: number; max?: number; step?: number; unit?: string }
    | { t: 'slider'; min: number; max: number; step?: number; show?: (v: number) => string }
    | { t: 'select'; options: readonly Choice[] }
    | { t: 'seg'; options: readonly Choice[] }
    | { t: 'check' }
    | { t: 'color'; colors?: string[]; none?: boolean }
    /** all: пустое поле означает «все страницы» */
    | { t: 'pages'; all?: boolean }
    | { t: 'anchor' }
    | { t: 'font' }
    | { t: 'blend' }
    | { t: 'paper'; extra?: Choice[] }
    /** Текст с подстановками вроде {стр} */
    | { t: 'template'; tokens: readonly Choice[]; rows?: number }
    | { t: 'file'; accept: string }
    | { t: 'files' }
    | { t: 'asset'; types: Asset['type'][] }
    | { t: 'langs' }
    | { t: 'patterns' }
    /** Слои открытого файла: имя → виден ли */
    | { t: 'layers' }
    | { t: 'note'; text: string }
  );

export type GroupId = 'pages' | 'edit' | 'text' | 'make' | 'export' | 'safe' | 'size' | 'forms' | 'image' | 'flow';

export interface Tool {
  id: string;
  title: string;
  group: GroupId;
  /** Одно предложение: что получится */
  lead: string;
  /** Слова для поиска, которых нет в названии */
  words?: string;
  takes: FileKind[];
  /** each — каждый файл отдельно и одновременно; all — все вместе; none — с чистого листа */
  mode: 'each' | 'all' | 'none';
  min?: number;
  /** Глагол на кнопке: тем же словом называется результат */
  action: string;
  fields: FieldDef[];
  defaults: Opts;
  /**
   * page — показать страницу до и после; sheets — показать получившиеся листы.
   * picture — картинка до и после на уменьшенной копии; weight — на настоящей, чтобы видеть и размер файла
   */
  preview?: 'page' | 'sheets' | 'picture' | 'weight';
  /** Что отметить на странице вместо готового результата: так видно, что найдёт инструмент */
  marks?(file: PdfFile, o: Opts, ctx: ToolCtx): Promise<Mark[]>;
  /** Что можно указать мышью: одну рамку, несколько или точку */
  pick?: 'area' | 'areas' | 'spot';
  /** PDF → PDF: годится для сценариев и редактора */
  pipe?: boolean;
  /** Нужен свой экран вместо общей формы */
  screen?: string;
  /** Работает только в программе для компьютера */
  desktop?: boolean;
  run?(files: PdfFile[], o: Opts, ctx: ToolCtx): Promise<OutFile[]>;
}

export const GROUPS: [GroupId, string][] = texts([
  ['pages', 'Страницы'],
  ['edit', 'Оформление и правка'],
  ['text', 'Текст и распознавание'],
  ['make', 'Сделать PDF'],
  ['export', 'Преобразовать из PDF'],
  ['safe', 'Защита и подпись'],
  ['forms', 'Анкеты и бланки'],
  ['size', 'Размер и ремонт'],
  ['image', 'Картинки||группа'],
  ['flow', 'Рабочее место'],
]);
