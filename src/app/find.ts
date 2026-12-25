export interface Findable {
  title: string;
  words: string;
  lead: string;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, /* ru */ 'е');

/** Поиск по названию, описанию и народным словам: «склеить» найдёт «Объединить» */
export function rank<T extends Findable>(list: T[], q: string): T[] {
  const parts = norm(q).split(/\s+/).filter(Boolean);
  if (!parts.length) return list;
  return list.map((e) => {
    const [title, words, lead] = [norm(e.title), norm(e.words), norm(e.lead)];
    let score = 0;
    for (const p of parts) {
      // Отбрасываем окончание, чтобы «печати» находили «печать»
      const stem = p.length > 5 ? p.slice(0, -2) : p.length > 4 ? p.slice(0, -1) : p;
      // Слово целиком в народных названиях не слабее начала заголовка: «склеить» это прежде всего «Объединить»
      const s = title.startsWith(p) || words.split(/[\s,]+/).includes(p) ? 9 : title.includes(stem) ? 6 : words.includes(stem) ? 4 : lead.includes(stem) ? 2 : 0;
      if (!s) return { e, score: 0 };
      score += s;
    }
    return { e, score };
  }).filter((x) => x.score).sort((a, b) => b.score - a.score).map((x) => x.e);
}
