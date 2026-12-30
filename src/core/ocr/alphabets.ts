/**
 * Буквы языков сверх обычных «а–я» и «a–z». Нейросеть знает сотни букв и на грязном скане охотно увидит чужую,
 * поэтому сверяемся с теми языками, которые выбрал человек.
 */
const CYRILLIC: Record<string, string> = {
  rus: 'ё', ukr: 'іїєґ', bel: 'ёіў', kaz: 'ёәіңғүұқөһ', uzb_cyrl: 'ёўқғҳ', kir: 'ёңөү', tgk: 'ёғӣқӯҳҷ', tat: 'ёәөүҗңһ', bul: 'ѝ', srp: 'ђјљњћџ', mkd: 'ѓѕјљњќџѐѝ',
};
const LATIN: Record<string, string> = {
  eng: 'éï', uzb: 'ʻʼ', aze: 'çəğıöşü', deu: 'äöüß', fra: 'àâæçéèêëîïôœùûüÿ', spa: 'áéíñóúü', ita: 'àèéìîòóù', por: 'áâãàçéêíóôõúü', pol: 'ąćęłńóśźż',
  ces: 'áčďéěíňóřšťúůýž', slk: 'áäčďéíĺľňóôŕšťúýž', nld: 'áéëèïíóöúü', swe: 'åäöé', nor: 'åæøéòó', dan: 'åæøé', fin: 'äöåšž', est: 'äõöüšž', lav: 'āčēģīķļņšūž',
  lit: 'ąčęėįšųūž', hun: 'áéíóöőúüű', ron: 'ăâîșțşţ', srp_latn: 'čćđšž', hrv: 'čćđšž', slv: 'čšž', bos: 'čćđšž', tur: 'çğıöşüâîû', ind: 'é', lat: 'āēīōūæœ',
  cat: 'àçèéíïòóúü', glg: 'áéíñóúü', eus: 'çñü', sqi: 'çë', isl: 'áðéíóúýþæö', afr: 'áéèêëíîïóôöúûüý', msa: '', fil: 'áàâéèêíìîñóòôúùû',
};

export type Script = 'cyrillic' | 'latin';
/** Модели, которые читают строки. Третья знает иероглифы, японскую азбуку и латиницу */
export type Model = Script | 'han';

/** Каким письмом пишут на этом языке. Пусто — буквы у него свои, и нейросеть их не читает */
export const scriptOf = (lang: string): Script | '' => (lang in CYRILLIC ? 'cyrillic' : lang in LATIN ? 'latin' : '');

/** Все строчные буквы выбранных языков */
export function alphabet(langs: string[]): Set<string> {
  const out = new Set<string>();
  for (const l of langs) {
    const script = scriptOf(l);
    if (script) for (const c of (script === 'cyrillic' ? 'абвгдежзийклмнопрстуфхцчшщъыьэюя' : 'abcdefghijklmnopqrstuvwxyz') + (CYRILLIC[l] ?? LATIN[l])) out.add(c);
  }
  return out;
}
