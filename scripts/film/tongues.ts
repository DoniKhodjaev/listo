// Языки программы, каждый своими буквами. Столько ли их в самой программе, проверяет tests/unit/film.test.ts

/** Программа читает их со скана */
export const READS = ('Русский|English|Українська|Беларуская|Қазақша|Oʻzbekcha|Ўзбекча|Кыргызча|Тоҷикӣ|Татарча|Azərbaycanca|Հայերեն|ქართული|Deutsch|Français|Español|Italiano|Português|Polski|'
  + 'Čeština|Slovenčina|Nederlands|Svenska|Norsk|Dansk|Suomi|Eesti|Latviešu|Lietuvių|Magyar|Română|Български|Српски|Srpski|Hrvatski|Slovenščina|Ελληνικά|Türkçe|עברית|العربية|'
  + 'فارسی|हिन्दी|ไทย|Tiếng Việt|Indonesia|简体中文|繁體中文|日本語|한국어|Latina|Català|Galego|Euskara|Bosanski|Shqip|Íslenska|Afrikaans|Bahasa Melayu|Filipino').split('|');
/** Программа переводит на них. Первые семь ролик показывает целой страницей */
export const INTO = ('English|Français|Español|Deutsch|Italiano|Українська|Русский|Português|Polski|Nederlands|Română|Türkçe|Tiếng Việt|Bahasa Indonesia|Беларуская|Български|Bosanski|Català|'
  + 'Čeština|Dansk|Ελληνικά|Eesti|Euskara|Suomi|Galego|Hrvatski|Magyar|Íslenska|Lietuvių|Latviešu|Bahasa Melayu|Norsk|Slovenčina|Slovenščina|Shqip|Српски|Svenska|Filipino|'
  + 'Afrikaans|Azərbaycanca').split('|');
