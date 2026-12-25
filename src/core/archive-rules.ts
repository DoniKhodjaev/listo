import { texts } from '@/i18n';

/** Требования PDF/A по именам. Отдельно от самой проверки: экрану не нужны движки, которые она тянет за собой. */

export type Rule =
  | 'file' | 'locked' | 'whole' | 'xref' | 'streams' | 'mark' | 'fields' | 'info' | 'fonts' | 'fontinfo' | 'unicode' | 'color' | 'profile' | 'transparency'
  | 'images' | 'print' | 'external' | 'annots' | 'forms' | 'actions' | 'files' | 'layers' | 'tags';
export interface Check { id: Rule; ok: boolean; /** Номера с нуля */ pages: number[]; detail: string[] }
export interface ArchiveReport {
  /** Что файл говорит о себе сам: «2B», «1A» или пусто */
  claim: string;
  level: string;
  pages: number;
  checks: Check[];
}

export const LEVELS = ['1B', '1A', '2B', '2U', '2A', '3B', '3U', '3A'];
export const levelName = (level: string) => `PDF/A-${level.toLowerCase()}`;

/** Коротко, что не так: для предупреждения после преобразования */
export const FAULTS: Record<Rule, string> = texts({
  file: 'неверное начало или конец файла', locked: 'пароль', whole: 'повреждения', xref: 'сжатая таблица объектов', streams: 'запрещённое сжатие', mark: 'нет метки PDF/A',
  fields: 'нестандартные поля в описании', info: 'расхождения в сведениях о документе', fonts: 'шрифты не вложены', fontinfo: 'неполное описание шрифтов', unicode: 'неизвестны буквы шрифта',
  color: 'цвета без профиля', profile: 'неподходящий цветовой профиль', transparency: 'прозрачность', images: 'сглаживание или замены у картинок', print: 'настройки печатной машины',
  external: 'ссылки на внешнее содержимое', annots: 'скрытые пометки или пометки без рисунка', forms: 'динамическая форма', actions: 'сценарии и действия', files: 'вложения', layers: 'слои', tags: 'нет разметки документа',
});
