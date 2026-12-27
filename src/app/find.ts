export interface Findable {
  title: string;
  words: string;
  lead: string;
}

/** Буквы без значков и апострофы без разницы: «перевёрнутый» и «перевернутый», «marca d’água» и «marca d'agua» находят одно и то же */
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘`]/g, "'").replaceAll('ß', 'ss');

/** Поиск по названию, описанию и народным словам: «склеить» найдёт «Объединить» */
export function rank<T extends Findable>(list: T[], q: string): T[] {
  const parts = norm(q).split(/\s+/).filter(Boolean);
  if (!parts.length) return list;
  return list.map((e) => {
    const [title, words, lead] = [norm(e.title), norm(e.words), norm(e.lead)];
    // «Word в PDF» и «PDF в Word» состоят из одних и тех же слов: важно, с какого края стоит PDF
    const back = parts.length > 1 && parts.at(-1) === 'pdf' ? title.startsWith('pdf ') : parts.length > 2 && parts[0] === 'pdf' && title.endsWith(' pdf');
    let score = back ? -5 : 0;
    for (const p of parts) {
      // Отбрасываем окончание, чтобы «печати» находили «печать»
      const stem = p.length > 5 ? p.slice(0, -2) : p.length > 4 ? p.slice(0, -1) : p;
      // Слово целиком в народных названиях не слабее начала заголовка: «склеить» это прежде всего «Объединить»
      const s = title.startsWith(p) || words.split(/[\s,]+/).includes(p) ? 9 : title.includes(stem) ? 6 : words.includes(stem) ? 4 : lead.includes(stem) ? 2 : 0;
      if (!s) return { e, score: 0 };
      score += s;
    }
    return { e, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.e);
}
