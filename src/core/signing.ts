import { locale, texts } from '@/i18n';
import { layLines } from './fonts';
import type { DateStyle } from './lexicon';
import type { Box } from './pdfium';

/** Запрос на подпись: то, что нужно и движку, и экранам. Сам PDF пишет и читает ops/request.ts. */

export type SpotKind = 'sign' | 'initials' | 'stamp' | 'name' | 'date' | 'text' | 'check';
export const SPOT_TITLES: Record<SpotKind, string> = texts({ sign: 'Подпись', initials: 'Инициалы', stamp: 'Печать', name: 'Имя', date: 'Дата', text: 'Текст', check: 'Галочка' });
/** Что ставят картинкой */
export const drawn = (k: SpotKind) => k === 'sign' || k === 'initials' || k === 'stamp';

/** Цвета подписантов: одни и те же на экране и в файле */
export const PARTY_COLORS = ['#0071e3', '#c2570c', '#1a7a34', '#7d3fc8', '#c2255c', '#0b7285', '#7a5c00', '#51606f'];
export const partyColor = (i: number) => PARTY_COLORS[Math.max(0, i) % PARTY_COLORS.length];

export interface Party {
  id: string;
  name: string;
  email?: string;
}

export interface SignSpot extends Box {
  id: string;
  who: string;
  kind: SpotKind;
  /** Страница с нуля */
  page: number;
  /** Что вписать: «Должность», «Паспорт» */
  label?: string;
  must: boolean;
  /** Имя поля в PDF. Место ищем по нему: страницы могли переставить. */
  field: string;
}

export interface SpotValue {
  text?: string;
  on?: boolean;
  /** Ключ картинки в файле */
  picture?: string;
}

export interface SignAnswer {
  who: string;
  /** Когда подписали и на сколько минут местное время опережает UTC */
  at: string;
  zone: number;
  values: Record<string, SpotValue>;
}

export interface SignRequest {
  id: string;
  title: string;
  from: { name: string; email?: string };
  note?: string;
  /** До какого дня подписать: ГГГГ-ММ-ДД */
  due?: string;
  /** Подписывают по очереди, в порядке списка */
  queue: boolean;
  made: string;
  zone: number;
  /** SHA-256 файла, который отправитель взял за основу */
  hash: string;
  dates: DateStyle;
  people: Party[];
  spots: SignSpot[];
  answers: SignAnswer[];
  /** Сколько листов подписания добавлено в конец. Есть только у готового документа. */
  sheets?: number;
}

/** Кто ещё не подписал */
export const waiting = (r: SignRequest): Party[] => r.people.filter((p) => !r.answers.some((a) => a.who === p.id));
/** Кто может подписать сейчас */
export const nextUp = (r: SignRequest): Party[] => (r.queue ? waiting(r).slice(0, 1) : waiting(r));

export interface RequestInput {
  title?: string;
  from: { name: string; email?: string };
  note?: string;
  due?: string;
  queue: boolean;
  dates: DateStyle;
  people: Party[];
  spots: Omit<SignSpot, 'field'>[];
}

export interface AnswerInput {
  who: string;
  at: string;
  zone: number;
  values: Record<string, { text?: string; on?: boolean; picture?: Uint8Array }>;
}

export const filled = (v: { text?: string; on?: boolean; picture?: unknown } | undefined) => !!(v?.picture || v?.on || v?.text?.trim());

/** Какой кегль и сколько строк поместятся в место. То же самое показываем на экране до подписи. */
export function fitText(text: string, box: { w: number; h: number }, measure: (s: string, size: number) => number): { lines: string[]; size: number } {
  const room = Math.max(1, box.w - 4);
  if (box.h > 34 || text.includes('\n')) {
    for (let size = 11; ; size -= 0.5) {
      const lines = layLines(text, room, (s) => measure(s, size));
      if (lines.length * size * 1.25 <= box.h || size <= 5) return { lines, size };
    }
  }
  const size = Math.min(12, box.h * 0.72);
  return { lines: [text], size: Math.max(4, Math.min(size, (size * room) / Math.max(1, measure(text, size)))) };
}

/** Момент по часам того, кто подписывал */
export function moment(at: string, zone: number): string {
  const m = Math.abs(zone) % 60;
  const utc = `UTC${zone < 0 ? '−' : '+'}${Math.floor(Math.abs(zone) / 60)}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
  return `${new Date(+new Date(at) + zone * 60_000).toLocaleString(locale(), { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} (${utc})`;
}
