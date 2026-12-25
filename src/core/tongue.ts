/** На каком языке написан текст. Нужен голосу, который читает вслух, переводу и атрибуту lang в сохранённых страницах. */

const SCRIPTS: [RegExp, string][] = [
  [/[Ѐ-ӿ]/g, 'cyrl'], [/[a-zÀ-ɏạ-ỹ]/gi, 'latn'], [/[Ͱ-Ͽ]/g, 'el'], [/[԰-֏]/g, 'hy'], [/[ა-ჿ]/g, 'ka'], [/[֐-׿]/g, 'he'], [/[؀-ۿ]/g, 'arab'],
  [/[ऀ-ॿ]/g, 'hi'], [/[ก-๿]/g, 'th'], [/[가-힯]/g, 'ko'], [/[぀-ヿ]/g, 'ja'], [/[一-鿿]/g, 'zh'],
];

/** Служебные слова: они встречаются в любом тексте и почти не повторяются между языками */
const WORDS: Record<string, string> = {
  en: 'the and of to in is that for with this are be by on not from or as it was',
  de: 'der die und das ist nicht mit den von zu ein eine für auf sich dem auch wird oder im',
  fr: 'le la les et des est une dans que pour qui du par pas sur vous avec au ce sont',
  es: 'el los las que del por una con para es se en al como más su lo este está',
  it: 'il di che è per una con non del della sono si da gli anche nel alla dei più le',
  pt: 'o que não uma para com os do da em por mais dos como ao são se na no você',
  pl: 'nie jest się na do że to jak od przez dla oraz są lub być jego tym który po',
  cs: 'je se na že to s ve pro jsou nebo by jak podle byl které jeho při tak ze jako',
  sk: 'je sa na že to pre sú alebo ako podľa bol ktoré jeho pri tak zo by nie od sú',
  nl: 'de het een en van niet is dat op te zijn voor met aan die ook wordt naar bij of',
  sv: 'och att det som en är av för på med den till inte har om ett eller vi kan från',
  da: 'og at det en er af for på med den til ikke har som et der de kan vi eller',
  nb: 'og at det en er av for på med den til ikke har som et kan vi eller fra ble',
  fi: 'ja on ei se että oli hän mutta ovat tai kun joka myös niin mukaan sekä kuin ole tämä',
  et: 'ja on ei see et ka oli kui või mis ning tema selle aga kes ta nii oma pärast',
  lv: 'un ir ar no par uz ka vai kas lai tas bet pēc tiek arī nav pie šis var kā',
  lt: 'ir yra kad su iš į tai kaip bet ar buvo jis pagal arba nuo bei apie dėl kurie gali',
  hu: 'a az és hogy nem is egy ez van meg de volt csak már vagy mint ha el lehet sem',
  ro: 'și de la în cu nu este că din pe pentru care mai sunt o fi sau prin au al',
  tr: 've bir bu için ile olarak da de çok daha olan gibi en kadar sonra ancak veya her ne',
  hr: 'je i u na se da su za od koji ili što kao biti s ne bio iz nije te',
  sl: 'je in v na se da so za ki ali kot biti z ne bil iz ni pa tudi po',
  vi: 'và của là có cho được không trong với một các này người đã khi để những từ về theo',
  id: 'dan yang di dengan untuk dari ini pada adalah tidak dalam atau akan oleh itu ke sebagai juga dapat ada',
};
const SETS = Object.entries(WORDS).map(([code, list]) => [code, new Set(list.split(' '))] as const);

/** Код языка вроде «ru» или «en». Пустая строка, если букв почти нет. */
export function tongue(text: string): string {
  const sample = text.slice(0, 20_000);
  const [script, letters] = SCRIPTS.map(([re, name]) => [name, sample.match(re)?.length ?? 0] as const).reduce((a, b) => (b[1] > a[1] ? b : a));
  if (letters < 3) return '';
  const has = (re: RegExp) => (sample.match(re)?.length ?? 0) / letters;
  if (script === 'cyrl') {
    if (has(/[ђјљњћџ]/gi) > 0.01) return 'sr';
    if (has(/[әғқңұһ]/gi) > 0.01) return 'kk';
    if (has(/ў/gi) > 0.002) return 'be';
    if (has(/[їєґ]/gi) > 0.002 || has(/і/gi) > 0.02) return 'uk';
    return has(/ъ/gi) > 0.008 && !/[ыэё]/i.test(sample) ? 'bg' : 'ru';
  }
  if (script === 'arab') return has(/[پچژگک]/g) > 0.01 ? 'fa' : 'ar';
  // В японском тексте иероглифов часто больше, чем каны
  if (script === 'zh') return has(/[぀-ヿ]/g) > 0.05 ? 'ja' : 'zh';
  if (script !== 'latn') return script;
  const words = sample.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  const score = SETS.map(([code, set]) => [code, words.reduce((n, w) => n + +set.has(w), 0)] as const).reduce((a, b) => (b[1] > a[1] ? b : a));
  return score[1] ? score[0] : 'en';
}
