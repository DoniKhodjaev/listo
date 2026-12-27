/** Подписи к тому, что ищет «Скрыть данные». Ключи те же, что у REDACT_PATTERNS в движке. */
import { lang, onLang, texts, type Lang } from '@/i18n';

export const REDACT_LABELS: [string, string][] = texts([
  ['phone', 'Телефоны'], ['email', 'Адреса почты'], ['card', 'Номера карт'], ['iban', 'Счета IBAN'], ['date', 'Даты'], ['sum', 'Суммы денег'],
  ['passport', 'Паспорт РФ'], ['snils', 'СНИЛС'], ['inn', 'ИНН'], ['account', 'Счета в банке РФ'], ['ssn', 'Номер соцстрахования США'],
  ['dni', 'DNI, NIE и CIF Испании'], ['steuer', 'Налоговый номер и номер соцстрахования Германии'], ['nir', 'Номер соцстрахования Франции'], ['cpf', 'CPF и CNPJ Бразилии'],
]);

const HOME: Record<Lang, string[]> = {
  ru: ['phone', 'email', 'passport', 'snils', 'inn', 'card', 'account', 'date', 'sum'],
  en: ['phone', 'email', 'ssn', 'card', 'iban', 'date', 'sum'],
  es: ['phone', 'email', 'dni', 'card', 'iban', 'date', 'sum'],
  de: ['phone', 'email', 'steuer', 'card', 'iban', 'date', 'sum'],
  fr: ['phone', 'email', 'nir', 'card', 'iban', 'date', 'sum'],
  pt: ['phone', 'email', 'cpf', 'card', 'date', 'sum'],
};
/** Сначала то, что встречается в документах на языке программы */
export const redactLabels = (): [string, string][] => {
  const at = (k: string) => (HOME[lang()].indexOf(k) + 1) || 99;
  return [...REDACT_LABELS].sort(([a], [b]) => at(a) - at(b));
};

/** Что отмечено сразу. Даты, суммы и счета человек включает сам: в договоре они обычно нужны. */
export const FIRST_PATTERNS: string[] = [];
const fill = () => { FIRST_PATTERNS.splice(0, FIRST_PATTERNS.length, ...HOME[lang()].filter((k) => !['date', 'sum', 'account'].includes(k))); };
fill();
onLang(fill);
