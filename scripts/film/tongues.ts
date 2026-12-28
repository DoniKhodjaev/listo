// Языки программы, каждый своими буквами. Столько ли их в самой программе, проверяет tests/unit/film.test.ts

/** Программа читает их со скана */
export const READS = ('Русский|English|Українська|Беларуская|Қазақша|Oʻzbekcha|Ўзбекча|Кыргызча|Тоҷикӣ|Татарча|Azərbaycanca|Հայերեն|ქართული|Deutsch|Français|Español|Italiano|Português|Polski|'
  + 'Čeština|Slovenčina|Nederlands|Svenska|Norsk|Dansk|Suomi|Eesti|Latviešu|Lietuvių|Magyar|Română|Български|Српски|Srpski|Hrvatski|Slovenščina|Ελληνικά|Türkçe|עברית|العربية|'
  + 'فارسی|हिन्दी|ไทย|Tiếng Việt|Indonesia|简体中文|繁體中文|日本語|한국어|Latina|Català|Galego|Euskara|Bosanski|Shqip|Íslenska|Afrikaans|Bahasa Melayu|Filipino').split('|');
/** Слово «договор» на каждом языке, на который программа переводит. Первые семь ролик с голосом показывает целой страницей */
export const WORDS: Record<string, string> = Object.fromEntries(('English:Contract|Français:Contrat|Español:Contrato|Deutsch:Vertrag|Italiano:Contratto|Українська:Договір|Русский:Договор|'
  + 'Português:Contrato|Polski:Umowa|Nederlands:Overeenkomst|Română:Contract|Türkçe:Sözleşme|Tiếng Việt:Hợp đồng|Bahasa Indonesia:Perjanjian|Беларуская:Дагавор|Български:Договор|'
  + 'Bosanski:Ugovor|Català:Contracte|Čeština:Smlouva|Dansk:Kontrakt|Ελληνικά:Σύμβαση|Eesti:Leping|Euskara:Kontratua|Suomi:Sopimus|Galego:Contrato|Hrvatski:Ugovor|Magyar:Szerződés|'
  + 'Íslenska:Samningur|Lietuvių:Sutartis|Latviešu:Līgums|Bahasa Melayu:Kontrak|Norsk:Kontrakt|Slovenčina:Zmluva|Slovenščina:Pogodba|Shqip:Kontratë|Српски:Уговор|Svenska:Avtal|'
  + 'Filipino:Kontrata|Afrikaans:Kontrak|Azərbaycanca:Müqavilə').split('|').map((x) => x.split(':')));
/** Программа переводит на них */
export const INTO = Object.keys(WORDS);

const rules = new Intl.PluralRules('ru');
/** Слово при числе: 59 языков, 61 язык, 62 языка */
export const noun = (n: number, lang: 'ru' | 'en'): string => (lang === 'en' ? 'languages' : { one: 'язык', few: 'языка' }[rules.select(n) as string] ?? 'языков');
/** Сколько языков в списке: «59 языков» */
export const count = (list: string[], lang: 'ru' | 'en'): string => `${list.length} ${noun(list.length, lang)}`;
