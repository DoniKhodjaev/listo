/**
 * Одну и ту же полосу читают двое. Tesseract знает слова языка и редко ошибается на чистом листе, нейросеть видит буквы
 * там, где лист грязный. Здесь два чтения становятся одним: в каждом месте побеждает буква, которую вернее объясняют
 * оба, с поправкой на письмо слова, на форму краски и на соседей. Числа ниже замерены на испорченных листах, у которых
 * настоящий текст известен.
 */
import type { Script } from './alphabets';
import { base, CASES, habitNet, habitTess, hasTwin, inScript, isDigit, isLetter, isLower, isSign, isUpper, link, RARE, scriptOf } from './alike';
import { boxOf, hangs, heightsOf, inked, looks, misfit, type Heights, type Sight } from './ink';
import type { Letter } from './letters';
import { settle, thousands } from './spell';

export type { Sight } from './ink';

export interface Tongue {
  /** Какие письма есть среди выбранных языков */
  scripts: readonly Script[];
  /** Каким написана большая часть листа */
  home: Script;
  /** Буквы выбранных языков, строчные */
  letters: ReadonlySet<string>;
}

export interface ReadWord {
  text: string;
  letters: Letter[];
  /** Уверенность, 0..1 */
  trust: number;
}

/** Место на полосе: что здесь прочла нейросеть и что Tesseract */
interface Place {
  n: Letter | null;
  t: Letter | null;
  /** Нейросеть сюда не смотрела или ничего здесь не смогла прочесть */
  alone: boolean;
}

/* ---------- Сколько веры чтецу ---------- */

/** Доля ошибок при такой уверенности, между замеренными точками ведём плавно */
const curve = (...points: [number, number][]) => (p: number): number => {
  const i = points.findIndex(([q]) => p <= q);
  if (i === 0) return points[0][1];
  if (i < 0) return points[points.length - 1][1];
  const [[a, x], [b, y]] = [points[i - 1], points[i]];
  return x * (y / x) ** ((p - a) / (b - a));
};
const netLetter = curve([0.3, 0.55], [0.5, 0.33], [0.7, 0.17], [0.85, 0.06], [0.925, 0.022], [0.97, 0.006], [0.995, 0.0004]);
const netSign = curve([0.3, 0.45], [0.5, 0.2], [0.7, 0.05], [0.85, 0.02], [0.97, 0.005], [0.995, 0.0005]);
const tessLetter = curve([0.2, 0.25], [0.5, 0.12], [0.75, 0.06], [0.87, 0.02], [0.93, 0.004], [0.96, 0.001]);
const tessDigit = curve([0.2, 0.12], [0.5, 0.06], [0.85, 0.03], [0.92, 0.007], [0.96, 0.0003]);
const tessSign = curve([0.3, 0.6], [0.65, 0.5], [0.8, 0.2], [0.9, 0.06], [0.96, 0.005]);
/** Близнецов нейросеть не различает и делит между ними уверенность, а в форме буквы при этом уверена */
const sure = (l: Letter) => (l.also ?? []).reduce((p, [c, q]) => p + (link(l.c, c) === 0 ? q : 0), l.p);
const wrongNet = (l: Letter) => (isSign(l.c) ? netSign : netLetter)(sure(l));
const wrongTess = (l: Letter) => (isLetter(l.c) ? tessLetter : isDigit(l.c) ? tessDigit : tessSign)(l.p);

/* ---------- Совмещение ---------- */

/** Поставить два чтения друг против друга, буква к букве */
export function align(net: Letter[], tess: Letter[]): { n: Letter | null; t: Letter | null }[] {
  const GAP = 0.75;
  const [n, m] = [net.length, tess.length];
  const d = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const cost = (a: Letter, b: Letter) => {
    const k = Math.max(link(a.c, b.c), link(b.c, a.c));
    const same = a.c === b.c ? 0 : k === 0 ? 0.05 : k > RARE ? 0.45 : (a.c === ' ') !== (b.c === ' ') ? 1.45 : 1;
    // Одна буква занимает точек тридцать: дальше чем на букву места расходиться не должны
    return same + Math.min(1.5, Math.max(0, Math.abs(mid(a) - mid(b)) / 80 - 0.35));
  };
  for (let i = 1; i <= n; i++) d[i][0] = i * GAP;
  for (let j = 1; j <= m; j++) d[0][j] = j * GAP;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j - 1] + cost(net[i - 1], tess[j - 1]), d[i - 1][j] + GAP, d[i][j - 1] + GAP);
  const out: { n: Letter | null; t: Letter | null }[] = [];
  for (let i = n, j = m; i || j;) {
    if (i && j && Math.abs(d[i][j] - d[i - 1][j - 1] - cost(net[i - 1], tess[j - 1])) < 1e-9) out.push({ n: net[--i], t: tess[--j] });
    else if (i && Math.abs(d[i][j] - d[i - 1][j] - GAP) < 1e-9) out.push({ n: net[--i], t: null });
    else out.push({ n: null, t: tess[--j] });
  }
  return out.reverse();
}
const mid = (l: Letter) => (l.x0 + l.x1) / 2;
/** Tesseract меряет место буквы точнее нейросети */
const best = (p: Place) => (p.t ?? p.n)!;

/** Все места полосы по порядку. spans — куски, которые видела нейросеть */
function placesOf(tess: Letter[], net: Letter[], spans: [number, number][]): Place[] {
  const out: Place[] = [];
  let at = -Infinity;
  const between = (list: Letter[], a: number, b: number) => list.filter((l) => mid(l) >= a && mid(l) < b);
  for (const [a, b] of [...spans, [Infinity, Infinity]]) {
    for (const t of between(tess, at, a)) out.push({ n: null, t, alone: true });
    const [seen, heard] = [between(net, a, b), between(tess, a, b)];
    // На куске с уверенно прочитанным словом нейросеть промолчала: это не пустое место, а её неудача
    const mute = seen.every((l) => l.c === ' ') && heard.some((l) => l.p > 0.9 && !JUNK.test(l.c));
    for (const p of align(seen, heard)) out.push({ ...p, alone: mute });
    at = b;
  }
  return out;
}

/** Разложить места по словам. Пробел ставим, когда просвет для него достаточно широк: чем меньше чтецов его увидели, тем шире */
function wordsOf(places: Place[], look: Sight): Place[][] {
  const words: Place[][] = [];
  const small = look.gaps.map(([a, b]) => b - a).filter((w) => w < 14).sort((a, b) => a - b);
  /** Просвет между словами заметно шире обычного просвета между буквами */
  const clear = Math.max(7, Math.min(10, 2 + 1.6 * (small[small.length >> 1] ?? 5)));
  const list: { place: Place; wide: number; need: number; both: boolean; wall: boolean; ones: number }[] = [];
  let [n, t] = [0, false];
  let last = -Infinity;
  const one = (p?: Place) => +!!p && +/[1Il|]/.test(best(p!).c);
  for (const p of places) {
    const [gapN, gapT] = [p.n?.c === ' ', p.t?.c === ' '];
    if (gapN) n = Math.max(n, p.n!.p);
    if (gapT) t = true;
    const place: Place = { n: gapN ? null : p.n, t: gapT ? null : p.t, alone: p.alone };
    // В узкой графе рамки Tesseract уезжают на целую букву. Если под его рамкой пусто, а под буквой нейросети краска, прав не он
    if (place.n && place.t && !inked(place.t, look) && inked(place.n, look)) place.t = null;
    if ((!place.n && !place.t) || !there(place, look)) continue;
    const x = mid(best(place));
    list.push({
      place, wide: look.gaps.reduce((s, [a, b]) => Math.max(s, Math.min(b, x) - Math.max(a, last)), 0),
      need: t && n >= 0.6 ? 5 : t || n ? clear : 0, both: t && n >= 0.6,
      wall: look.walls.some((w) => w > last && w < x), ones: one(list.at(-1)?.place) + one(place),
    });
    [n, t, last] = [0, false, x];
  }
  // Пробел, которого не увидел никто, ставим, если просвет не уже остальных пробелов строки. Вокруг единицы он широк и сам по себе.
  const seen = list.slice(1).filter((s) => s.need && s.wide >= s.need && !s.wall).map((s) => s.wide).sort((a, b) => a - b);
  const alone = seen.length > 1 ? Math.min(24, Math.max(clear, seen[seen.length >> 1] * 0.85)) : 24;
  /** На смазанном снимке буквы вокруг слиплись, и просвета не видно даже между словами. Тогда пробелу хватит того, что его видят оба. */
  const glued = (i: number) => {
    const near = [...list.slice(Math.max(1, i - 4), i), ...list.slice(i + 1, i + 5)];
    return near.length > 3 && near.filter((s) => s.wide < 3).length * 2 >= near.length;
  };
  list.forEach((s, i) => {
    if (!i || s.wall || (s.both && glued(i)) || s.wide >= (s.need || Math.min(24, alone + s.ones * 4))) words.push([]);
    words[words.length - 1].push(s.place);
  });
  return words;
}

const JUNK = /[|~_‹›®©=[\]{}<>^]/;
/** Есть ли здесь буква вообще. Просвет с оборота листа чтец тоже читает, но настоящей краски под ним нет */
function there({ n, t, alone }: Place, look: Sight): boolean {
  if (!inked((t ?? n)!, look)) return false;
  if (alone) return !JUNK.test(t!.c) || t!.p >= 0.95;
  if (n && t) return Math.max(n.p, t.p) >= 0.5 || !isSign(n.c);
  if (n) return n.p >= (isSign(n.c) ? 0.4 : 0.5);
  if (JUNK.test(t!.c)) return false;
  // Апостроф мал, и Tesseract в нём часто не уверен. Но если краска висит вверху и до середины строки не достаёт, это он
  if (/['’‘`ʼʻ]/.test(t!.c) && t!.p >= 0.35 && hangs(t!, look)) return true;
  // Кавычку, которая так висит, с пятном не спутать
  const quote = /["“”]/.test(t!.c) && hangs(t!, look);
  return t!.p >= (isLetter(t!.c) || quote ? 0.7 : isDigit(t!.c) ? 0.85 : /['’‘`ʼʻ.,:;*]/.test(t!.c) ? 0.65 : 0.9);
}

/** Рост букв меряем там, где чтецы не спорят */
function sizesOf(places: Place[], look: Sight): Heights | null {
  return heightsOf(places.flatMap((p) => {
    const l = best(p);
    if (Math.max(p.n?.p ?? 0, p.t?.p ?? 0) < 0.85 || (p.n && p.t && link(p.n.c, p.t.c) < 0)) return [];
    const box = boxOf(l, look, !!p.t);
    return box ? [{ c: l.c, box }] : [];
  }));
}

/* ---------- Выбор ---------- */

/** Всё, что здесь назвали, вместе со вторыми догадками */
const said = ({ n, t }: Place): string[] => [n?.c, ...(n?.also ?? []).map(([c]) => c), t?.c].filter((c): c is string => !!c);

/** Насколько вероятно прочесть такое, если на листе стоит c */
function fits(c: string, { n, t }: Place): number {
  let score = 0;
  if (n) {
    const wrong = wrongNet(n);
    const k = link(n.c, c);
    let s = k === 0 ? Math.log(1 - wrong) : Math.max(Math.log(wrong) + k, habitNet(n.c, c));
    // Вторые догадки делят между собой то, чего не хватило первой
    for (const [o, q] of n.also ?? []) if (link(o, c) === 0) s = Math.max(s, Math.log((q * wrong) / Math.max(0.02, 1 - sure(n))));
    score += s;
  }
  if (t) {
    const wrong = wrongTess(t);
    const k = link(t.c, c);
    score += k === 0 ? Math.log(1 - wrong) : Math.max(Math.log(wrong) + k, habitTess(t.c, c));
  }
  return score;
}

interface Choice {
  c: string;
  score: number;
  /** Уверенность, 0..1 */
  p: number;
}

/** Что вокруг буквы */
interface Around {
  left: string;
  right: string;
  /** Остальные буквы слова */
  rest: string;
  /** Перед буквой стоит цена */
  price: boolean;
  /** Соседи ещё не выбраны, но это точно буквы */
  among: boolean;
}
const NOBODY: Around = { left: '', right: '', rest: '', price: false, among: false };

/** Насколько такая буква уместна рядом с такими соседями */
function suits(c: string, { left, right, rest, price, among }: Around): number {
  if (isDigit(c)) return (isDigit(right) ? 1.2 : isLetter(right) ? -0.8 : 0) + (isDigit(left) ? 0.8 : isLetter(left) ? -0.3 : 0);
  // «№» стоит перед числом, перед буквой его ставят редко, а перед знаком умножения — никогда: «NJJ-3916», «12 N*m»
  if (c === '№') return isLetter(right) ? -2.5 : right === '*' ? -6 : 0;
  if (isSign(c)) return c === '₽' ? (price ? 3 : -3) : /[!?;|$§]/.test(c) && (among || isLetter(right) || isDigit(right) || right === '-') ? -2.5 : 0;
  let score = (isDigit(right) ? (/[ЗзОоO]/.test(c) ? -4 : -1.2) : isLetter(right) ? 0.8 : 0) + (isDigit(left) ? -0.8 : isLetter(left) ? 0.3 : 0);
  // Римские цифры: «XI», а не «Xl»
  if (/[Il]/.test(c)) return score + (/^[IVXLCDMХІ]+$/.test(rest) ? (c === 'I' ? 2 : -2) : isLower(left) && c === 'I' ? -2 : 0);
  if (!isUpper(c) && !isLower(c)) return score;
  // Заглавная после строчной бывает редко
  if (isLower(left)) score += isUpper(c) ? -2 : 0.5;
  if (rest.length > 1 && [...rest].every(isUpper)) score += isUpper(c) ? 1.2 : -1.2;
  return score;
}

/** Чего стоит примета. Низкой заглавная не бывает, а высокой строчная кажется, когда слиплась с соседней */
const [LOW, TALL, GLUED, SHAPE] = [7, 4.8, 3.6, 2.5];

/** Меряем полосу: какие на ней есть буквы и где стоит строка. Без роста выбираем по одним чтецам */
function choose(p: Place, s: Script, tongue: Tongue, around: Around, look: Sight, heights: Heights | null): Choice {
  const names = said(p);
  const list = new Set(names.flatMap((c) => inScript(c, s)));
  for (const c of [...list]) if (CASES.test(c)) list.add(isUpper(c) ? c.toLowerCase() : c.toUpperCase());
  if (isDigit(around.right) && names.some((c) => /[Зз]/.test(c))) list.add('3');
  const box = heights && boxOf(best(p), look, !!p.t);
  if (box) {
    // Степень чтецы путают с обычной цифрой, но она мала и висит над строкой. После цифры так стоит и конец числа на кривой строке
    if (!isDigit(around.left)) for (const [c, v] of ['2²', '?²', '3³']) if (names.includes(c) && looks(v, box, heights) > 0.5) list.add(v);
    // Хвостик, которого не заметил никто
    for (const c of [...list]) for (const v of 'қңҳҷ') if (tongue.letters.has(v) && base(v) === c.toLowerCase() && looks(v, box, heights) > 0.5) list.add(isUpper(c) ? v.toUpperCase() : v);
    // Рубль, в котором оба увидели букву, выдаёт палочка. Без цены он стоит только один: «Сумма, ₽»
    const { price, left, right, rest } = around;
    if (tongue.letters.has('ы') && names.some((c) => /[PpРр]/.test(c)) && (price || (box.own && !rest && !isDigit(left) && !isDigit(right))) && looks('₽', box, heights) > 0.5) {
      list.add('₽');
      around = { ...around, price: true };
    }
  }
  let first: Choice = { c: names[0], score: -20, p: 0 };
  let sum = 0;
  for (const c of list) {
    let score = fits(c, p) + suits(c, around);
    if (isLetter(c) && !/[ºª]/.test(c) && !tongue.letters.has(c.toLowerCase())) score -= 3;
    if (box) score += SHAPE * looks(c, box, heights) - (isLower(c) ? (box.own ? TALL : GLUED) : LOW) * misfit(c, box, heights);
    sum += Math.exp(score);
    if (score > first.score) first = { c, score, p: 0 };
  }
  first.p = sum ? (Math.exp(first.score) / sum) * (1 - unseen(first.c, p)) : 0;
  return first;
}

/** Выбираем только среди прочитанного, а настоящей буквы там может не быть вовсе. Насколько это вероятно */
function unseen(c: string, { n, t }: Place): number {
  const wrong = [n && link(n.c, c) === 0 ? wrongNet(n) : 1, t && link(t.c, c) === 0 ? wrongTess(t) : 1];
  return Math.min(0.5, ...wrong);
}

/** Насколько слово на письме всего листа вероятнее чужого. Соседи на чужом письме это перевешивают: такие слова ходят вместе */
const [HOME, GUEST] = [2.5, 3.6];
const clamp = (v: number, most: number) => Math.max(-most, Math.min(most, v));

/** Перевес письма у куска слова: чем больше, тем вернее он написан кириллицей */
function lean(run: Place[], tongue: Tongue, look: Sight): number {
  if (tongue.scripts.length < 2) return tongue.scripts[0] === 'cyrillic' ? 99 : -99;
  const among = run.filter((p) => isLetter((p.n ?? p.t)!.c) || isLetter(best(p).c)).length > 1;
  const as = (p: Place, s: Script) => choose(p, s, tongue, { ...NOBODY, among }, look, null).score;
  return run.reduce((sum, p) => sum + clamp(as(p, 'cyrillic') - as(p, 'latin'), 4), 0);
}

/** Tesseract знает слова: среди других слов английское из пяти букв он одними русскими не прочтёт */
const native = (w: Place[]) => w.filter(({ t }) => t && t.p > 0.8 && scriptOf(t.c) === 'cyrillic').length > 4 && w.some((p) => isLower(best(p).c));

/** Написано ли слово одинаково в обоих письмах. Тогда буквы молчат, и решают чтецы, соседи и весь лист */
const twins = (run: Place[]) => run.every(({ n, t }) => [n, t].every((l) => !l || !isLetter(l.c) || hasTwin(l.c)));

/**
 * Каким письмом близнецов назвали чтецы. Сами они его не видят и говорят почти наугад, кроме двух случаев. Tesseract знает
 * слова: латинские строчные и длинные он среди других слов узнаёт. А нейросеть подгоняет буквы под соседей, и если код между
 * русскими словами назвала латинским, то это он и есть
 */
function votes(run: Place[], near: number[], code: boolean): number {
  const vote = (c: string) => (scriptOf(c) === 'cyrillic' ? 1 : scriptOf(c) === 'latin' ? -1 : 0);
  const net = run.reduce((sum, { n }) => sum + (n ? [[n.c, n.p] as const, ...(n.also ?? [])] : []).reduce((s, [c, p]) => s + vote(c) * p, 0), 0);
  const tess = run.reduce((sum, { t }) => sum + (t && t.p > 0.8 ? vote(t.c) : 0), 0);
  const long = run.some((p) => isLower(best(p).c)) ? 3 : 4;
  const line = near.length > 0 && twins(run);
  const seen = line && code && net < 0 && near.every((v) => v > 0);
  const known = line && tess <= -long;
  return (seen ? clamp(net * 3, 3) : clamp(net * 0.5, 1)) + (known ? clamp(tess * 1.5, 3.5) : clamp(tess * 0.2, 0.5));
}

/**
 * tess — буквы вместе с пробелами между словами. net — чтение нейросети, а seen — куски полосы, на которые она смотрела:
 * читает она медленно, и на чистом листе ей показывают только сомнительные места. Без seen она прочла всю полосу
 */
export function blend(tess: Letter[], net: Letter[] | null, look: Sight, tongue: Tongue, seen?: [number, number][]): ReadWord[] {
  const words = wordsOf(placesOf(tess, net ?? [], net ? (seen ?? [[-Infinity, Infinity]]) : []), look);
  const cells = words.map((w) => look.walls.filter((x) => x < mid(best(w[0]))).length);
  const all = sizesOf(words.flat(), look);
  /** В соседних ячейках шрифт бывает разный */
  const byCell = new Map([...new Set(cells)].map((c) => [c, sizesOf(words.filter((_, i) => cells[i] === c).flat(), look) ?? all]));
  const home = tongue.home === 'cyrillic' ? 1 : -1;
  /** Стоит ли слово в одном ряду с предыдущим. Через границу ячейки и через просвет между колонками, раза в три шире пробела, соседей нет */
  const joined = (i: number) => i > 0 && cells[i] === cells[i - 1] && best(words[i][0]).x0 - best(words[i - 1].at(-1)!).x1 < 60;
  const leans = words.map((w, i) => lean(w, tongue, look) + (native(w) && (joined(i) || joined(i + 1)) ? 3 : 0));
  /** Письмо ближайшего соседа, у которого оно видно и без подсказок. 0 — такого нет */
  const beside = (i: number, step: number) => {
    while (joined(step > 0 ? i + 1 : i)) if (Math.abs(leans[(i += step)]) >= 2) return Math.sign(leans[i]);
    return 0;
  };
  const out: ReadWord[] = [];
  words.forEach((w, i) => {
    const heights = byCell.get(cells[i]) ?? null;
    const letters = w.map((p) => isLetter(best(p).c) || isLetter((p.n ?? p.t)!.c));
    const text = w.map((p) => best(p).c).join('');
    const initial = /^(\p{Lu}\.)+$/u.test(text);
    const code = /\p{L}/u.test(text) && /\p{Nd}/u.test(text);
    // Слову, которое одинаково пишется обоими письмами, подсказывают соседи. Инициал пишут как фамилию за ним, а номер модели —
    // как название перед ним
    const [left, right] = [beside(i, -1), beside(i, 1)];
    const near = [left, right].filter(Boolean);
    const kin = initial && right ? [right] : code && left ? [left] : near;
    const before = joined(i) ? out.at(-1)!.text : '';
    const number = /\d$/.test(before);
    // На русском листе рядом с чужим названием стоят и свои «с», «В», «АО». Слово из близнецов чужое, когда латинским его назвали оба
    // чтеца, когда это единица или буква формулы: «SSD 1 TB», «y = kx». А одна строчная буква — ещё и посреди чужой фразы: «once a day»,
    // но «Bosch, а Siemens». Сокращению из заглавных нужен голос нейросети: Tesseract и «HP» читает по-русски
    const ours = (list: (Letter | null)[]) => list.filter((l) => l && scriptOf(l.c) === 'cyrillic').length > list.filter((l) => l && scriptOf(l.c) === 'latin').length;
    const size = letters.filter(Boolean).length;
    const capital = w.some((p) => isUpper(best(p).c));
    const small = size < 2 && !capital;
    const formula = size < 2 && [i - 1, i + 1].some((j) => joined(Math.max(i, j)) && words[j].length === 1 && /[=+*×<>]/.test(best(words[j][0]).c));
    const phrase = [i - 1, i + 1].some((j) => joined(Math.max(i, j)) && leans[j] <= -2 && !words[j].some((p) => isUpper(best(p).c)));
    const own = home > 0 && !initial && !code && twins(w) && !(number && size === 2) && !formula
      && (small ? !phrase : ours(w.map(({ n }) => n)) || (!(capital && size > 1) && ours(w.map(({ t }) => (t && t.p > 0.8 ? t : null)))));
    // В слове не из одних близнецов буквы говорят сами. Перевесить лист им помогут только соседи с обеих сторон, а союзу «и» — и они нет
    const guests = !own && (twins(w) || (kin.length > 1 && w.length > 1)) ? kin.filter((v) => v !== home).length / Math.max(1, kin.length) : 0;
    // Букву, которая стоит одна, чтецы называют совсем наугад
    const vote = (run: Place[]) => (initial || (!code && size < 2) ? 0 : votes(run, near, code));
    const whole = leans[i] + vote(w) + home * (HOME - GUEST * guests);
    const scripts: Script[] = [];
    for (let a = 0; a < w.length;) {
      // «USB-кабель», «CF259X»: у каждого куска из одних букв письмо своё, остальное слово только подсказывает
      let b = a + 1;
      while (b < w.length && letters[b] === letters[a]) b++;
      const own = lean(w.slice(a, b), tongue, look) + vote(w.slice(a, b));
      // Дефис делит слово на почти самостоятельные части: «API-ключ»
      const apart = [w[a - 1], w[b]].some((p) => p && /[-–—/]/.test(best(p).c));
      const s: Script = own + clamp(whole - own, apart ? 1 : 2) >= 0 ? 'cyrillic' : 'latin';
      for (; a < b; a++) scripts.push(s);
    }
    // «300 ₽», «300 ₽/шт.». А короткое число перед «Р.» — это номер в списке: «3 Р. Ахмедов»
    const price = number && tongue.letters.has('ы') && !letters[1] && (!w[1] || best(w[1]).c !== '.' || /\d{3}$|[.,]\d\d$/.test(before));
    const first = w.map((p, k) => ({ p, s: scripts[k], c: choose(p, scripts[k], tongue, NOBODY, look, heights).c }));
    // Одну букву Tesseract порой читает как две: «Л» — «JI», «П» — «11». Если в соседнем месте победила не его буква, вторая лишняя
    const other = (x?: { p: Place; c: string }) => !!x?.p.n && !!x.p.t && !isSign(x.p.t.c) && link(x.p.t.c, x.c) < -2;
    const real = first.filter(({ p }, k) => p.n || isSign(p.t!.c) || !(other(first[k - 1]) || other(first[k + 1])));
    // Второй раз — уже зная соседей
    const told = real.map(({ p, s }, k) => {
      const rest = real.filter((x, j) => j !== k && isLetter(x.c)).map((x) => x.c).join('');
      const { c, p: trust } = choose(p, s, tongue, { left: real[k - 1]?.c ?? '', right: real[k + 1]?.c ?? '', rest, price: price && !k, among: false }, look, heights);
      return {
        letter: { c, p: trust, x0: best(p).x0, x1: best(p).x1 },
        fits: (o: string) => fits(o, p),
        heard: (o: string) => said(p).some((v) => link(v, o) === 0),
      };
    });
    const russian = tongue.letters.has('ы') && (home > 0 || scripts[0] === 'cyrillic');
    for (const list of thousands(settle(told, tongue.letters, russian, number), look)) {
      out.push({ text: list.map((l) => l.c).join(''), letters: list, trust: list.reduce((s, l) => s + l.p, 0) / list.length });
    }
  });
  return out;
}
