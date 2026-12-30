import { kerning, ruler, unknown, type Face } from '../doc';
import type { Raster } from '../env';
import type { Grid } from './lay';
import { stainOf, type Hole, type Paper } from './paper';
import { DIM } from './stamp';
import { alike, drawn, reachOf, STEPS, traced, type Outline, type Pose, type Search } from './type';

/**
 * Каким слово видно на снимке: чем набрано, какого размера, насколько мягкое и тёмное. Длинное слово рассказывает о себе
 * само, а одинокая цифра похожа сразу на всё, поэтому её вид берём у соседей по строке и только сверяем с ней самой.
 */

/** Кусок листа вместе с его бумагой */
export interface Shot {
  r: Raster;
  paper: Paper;
  grid: Grid;
}

/** Слово, вид которого ищем. Все места и длины в точках куска. */
export interface Sight {
  text: string;
  hole: Hole;
  /** Первая краска слова, базовая линия под ней и длина до последней краски */
  x: number;
  y: number;
  w: number;
  size: number;
  /** В радианах */
  angle: number;
  /** Чем строка набрана на первый взгляд */
  bold: boolean;
}

export interface Look {
  font: string;
  bold: boolean;
  italic: boolean;
  /** Буквы в парах вроде «РА» и «То» сдвинуты друг к другу */
  kern: boolean;
  face: Face;
  outline: Outline;
  pose: Pose;
  /** Какую долю света забирает краска в каждом цвете */
  force: number[];
  /** Какая часть зерна бумаги видна сквозь краску: на ровной жирной букве его почти нет */
  grain: number;
  match: number;
  /** Слово прочитано с ошибкой, и вид взят у соседа */
  doubt?: boolean;
}

type Style = Pick<Look, 'font' | 'bold' | 'italic' | 'kern'>;

/** Слово совпало со снимком заметно хуже соседа: скорее всего, оно прочитано с ошибкой и подогнано размытием и шириной */
const misfit = (l: Look, best: Look) => l.match < CLEAR && 1 - l.match > (1 - best.match) * 2.5 + 0.01;

/** Краска одного слова: всё чужое вокруг него погашено */
interface Target {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Доля краски: средняя и в каждом цвете */
  all: Float32Array<ArrayBuffer>;
  each: Float32Array[];
  /** Светлые буквы на тёмном листе */
  light: boolean;
  /** Яркость бумаги под словом */
  paper: number;
  /** Отпечаток этой краски: по нему видно, что она та же самая */
  mark: number;
}

function targetOf({ r, paper }: Shot, hole: Hole): Target {
  const s = stainOf(r, paper, hole);
  const { shade, bare, cover } = paper;
  const each = [0, 1, 2].map(() => new Float32Array(s.w * s.h));
  const all = new Float32Array(s.w * s.h);
  let [sum, lit, count] = [0, 0, 0];
  for (let y = 0, i = 0; y < s.h; y++) for (let x = 0; x < s.w; x++, i++) {
    if (!s.own[i]) continue;
    const p = (s.y + y) * r.width + s.x + x;
    lit += shade[p * 3 + 1];
    count++;
    for (let c = 0; c < 3; c++) {
      // На печати бумаги не видно, но сколько там закрыла буква, уже известно
      const [clean, here, rest] = cover && cover[p] >= 0 && hole.ink ? [bare[p * 3 + c], hole.ink[c], cover[p]] : [shade[p * 3 + c], r.data[p * 4 + c], 1];
      const v = (rest * (clean - here)) / Math.max(DIM, clean);
      each[c][i] = v;
      all[i] += v / 3;
    }
    sum += all[i];
  }
  const light = sum < 0;
  if (light) for (let i = 0; i < all.length; i++) all[i] = -all[i];
  const mark = new Uint32Array(all.buffer).reduce((h, v) => Math.imul(h ^ v, 16777619) >>> 0, 2166136261);
  return { x: s.x, y: s.y, w: s.w, h: s.h, all, each, light, paper: lit / (count || 1), mark };
}

/** Насколько неровна краска в глубине штрихов, там, где слово закрывает точки целиком */
function unevenOf(all: Float32Array, own: Float32Array): number {
  let [n, sum, square] = [0, 0, 0];
  for (let i = 0; i < own.length; i++) if (own[i] > 0.98) {
    n++;
    sum += all[i];
    square += all[i] ** 2;
  }
  return n > 8 ? Math.sqrt(Math.max(0, square / n - (sum / n) ** 2)) : 1;
}

export const letters = (text: string): number => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
/** С какой длины слову можно верить без соседей */
export const LONG = 6;
/** Хуже этого слово со снимком совпадает, если прочитано с ошибкой, закрыто печатью или набрано шрифтом, которого у нас нет */
const CLEAR = 0.93;
/** С какого сдвига пары букв, в долях кегля, по самому слову видно, есть он или нет */
const PAIR = 0.04;

/** Каким шрифтом набраны слова одного размера: что узнали, насколько уверенно и сколько слов для этого примерили */
export type Families = Map<number, { font: string; match: number; tries: number }>;

/** Что уже примеряли: то же слово, тем же шрифтом, на те же точки снимка. По порядку: место и вид относительно слова, краска, сходство. */
export type Fits = Map<string, Pick<Look, 'pose' | 'force' | 'grain' | 'match'>>;
/** Сколько примерок помним */
const TRIED = 600;

/** Слово и его соседи по строке, от ближнего к дальнему */
export interface Asked {
  word: Sight;
  near: Sight[];
}

export interface Looker {
  /** Вид слов одной строки. Набранные одинаково и выйдут одинаковыми: размер, толщина, мягкость и цвет у них общие. */
  look(asked: Asked[]): Promise<Look[]>;
  /** Насколько на то же место подходит другой текст */
  fits(word: Sight, look: Look, text: string): Promise<number>;
  cover(look: Look, text: string): Promise<Face>;
  /** Новых слов не будет, и снимок можно отпустить: что надо знать о рассмотренных, уже известно */
  close(): void;
}

/** Рассматривает слова одного куска. page — чем набрана вся страница. Сдвинуты ли на ней пары букв, бывает и неизвестно. */
export async function looker(shot: Shot, page: { font: string; kern?: boolean }, { families, fits }: { families: Families; fits: Fits }): Promise<Looker> {
  const book = await ruler();
  const { paper: { sigma }, grid: { k } } = shot;
  let source: Shot | null = shot;
  const targets = new Map<Sight, Target>();
  const target = (s: Sight): Target => targets.get(s) ?? targets.set(s, targetOf(source!, s.hole)).get(s)!;

  /** Примерить на слово шрифт. from — вид, с которого начать, если о нём уже что-то известно. */
  const fitted = async (s: Sight, style: Style, text: string, from: Partial<Pose>, o: Search = {}): Promise<Look> => {
    const t = target(s);
    const face = await book.cover(await book.face(style.font, style), text);
    const outline = traced(face, text, style.kern);
    const { size, angle } = s;
    const flat = reachOf(outline, { x: 0, y: 0, size, stretch: 1, grow: 0, lean: 0, sx: 0, sy: 0, crisp: 1, angle: 0 });
    const stretch = from.stretch ?? Math.min(1.2, Math.max(0.85, (s.w + 2) / flat.w));
    const soft = 0.4 + size * 0.012;
    const start = { x: s.x - ((flat.x + 1) * stretch * (from.size ?? size)) / size, y: s.y, size, stretch, grow: 0, lean: 0, sx: soft, sy: soft, crisp: 1, angle, ...from };
    const most = t.light ? Infinity : 1.05;
    const near = { ...start, x: start.x - t.x, y: start.y - t.y };
    const id = JSON.stringify([text, style.font, style.bold, style.italic, style.kern, t.mark, t.w, t.h, o, Object.values(near).map((v) => +v.toFixed(6))]);
    const tried = fits.get(id) ?? (() => {
      const { pose, match } = alike(t.all, t.w, t.h, outline, near, { most, ...o });
      const own = drawn(outline, pose, t.w, t.h);
      const full = own.reduce((n, v) => n + v * v, 0) || 1;
      const force = t.each.map((e) => Math.min(most, e.reduce((n, v, i) => n + v * own[i], 0) / full));
      return { pose, match, force, grain: Math.min(1, (unevenOf(t.all, own) * t.paper) / Math.max(1, sigma)) };
    })();
    fits.delete(id);
    fits.set(id, tried);
    if (fits.size > TRIED) fits.delete(fits.keys().next().value!);
    const { pose, match, force, grain } = tried;
    return { ...style, face, outline, force, grain, match, pose: { ...pose, x: pose.x + t.x, y: pose.y + t.y } };
  };
  /** Наклон буквы внутри строки. Сами буквы стоят на листе одинаково, а изогнутая строка идёт под каждым словом иначе. */
  const leant = ({ lean, angle }: Pose, own: number) => lean + (angle - own);
  const viewOf = (pose: Pose, angle: number): Partial<Pose> => {
    const { size, stretch, grow, sx, sy, crisp } = pose;
    return { size, stretch, grow, lean: leant(pose, angle), sx, sy, crisp };
  };

  /** Длинное слово примеряем ко всем начертаниям, а если ни одно не подошло, то и к другим семействам */
  const known = new Map<Sight, Promise<Look>>();
  const study = (s: Sight): Promise<Look> => {
    const old = known.get(s);
    if (old) return old;
    const now = (async () => {
      const kind = Math.round((s.size / k) * 2);
      const known = families.get(kind);
      const own = known?.font ?? page.font;
      let best = await fitted(s, { font: own, bold: s.bold, italic: false, kern: page.kern ?? false }, s.text, {});
      let first = best;
      const spread = (l: Look) => l.outline.width * l.pose.stretch;
      // Прямой шрифт, сильно заваленный вправо, скорее всего курсив
      const rank = (l: Look) => l.match - Math.abs(l.pose.lean) * 0.05;
      const others = async (list: Style[], more: number, fresh: boolean) => {
        for (const style of list) {
          const outline = traced(await book.cover(await book.face(style.font, style), s.text), s.text, style.kern);
          const got = await fitted(s, style, s.text, fresh ? {} : { ...first.pose, grow: 0, stretch: spread(first) / outline.width, ...(style.italic !== first.italic && { lean: 0 }) }, fresh ? {} : { steps: STEPS.finer });
          if (rank(got) > rank(best) + more) best = got;
        }
      };
      const styles = async () => {
        // Если по всей странице не видно, сдвинуты ли пары букв, решает само слово. А если видно, то переспрашиваем его, когда оно
        // совпало плохо: в заголовках они бывают сдвинуты, даже когда в тексте нет, — так устроены стили Word.
        const open = page.kern === undefined;
        const pairs = kerning(best.face, s.text);
        if (open ? pairs > PAIR / 2 : pairs > PAIR && rank(best) < 0.97) await others([{ ...best, kern: !best.kern }], open ? 0.002 : 0.006, true);
        const { font, bold, kern } = first = best;
        if (rank(best) < 0.985) await others([{ font, bold: !bold, italic: false, kern }, { font, bold, italic: true, kern }], 0.006, false);
      };
      await styles();
      // Шрифт страницы узнан по длине слов, а она бывает похожей и у чужого. Хорошо видное слово его подтвердит или поправит,
      // а прочитанному с ошибкой не верим и спрашиваем следующее.
      if (best.match < 0.97 && (known ? known.match < CLEAR && known.tries < 3 : letters(s.text) >= LONG)) {
        await others(['arial', 'times', 'courier', 'ptsans', 'ptserif'].filter((f) => f !== own).map((f) => ({ ...best, font: f })), 0.02, true);
        // Жирность и наклон выбирали среди чужих букв: у своих она бывает другой
        if (best.font !== own) await styles();
        const { font, match } = known && known.match > best.match ? known : best;
        families.set(kind, { font, match, tries: (known?.tries ?? 0) + 1 });
      }
      return best;
    })();
    known.set(s, now);
    return now;
  };

  /** Вид одного слова. seen — все слова, которые пришлось для этого рассмотреть. */
  const single = async ({ word, near }: Asked, seen: Map<Sight, Look>): Promise<Look> => {
    // Сначала длинные слова, от ближнего к дальнему, а если они прочитаны с ошибкой, то и короткие
    const rank = (s: Sight) => Math.min(LONG, letters(s.text));
    const plain = await Promise.all(near.map(async (s) => !(await unknown(s.text))));
    const [first, ...rest] = [word, ...near.filter((_, i) => plain[i])].sort((a, b) => rank(b) - rank(a));
    let [long, base] = [first, await study(first)];
    for (const s of rest.slice(0, 3)) {
      if (base.match > CLEAR || letters(s.text) < 3) break;
      const got = await study(s);
      if (got.match > base.match + 0.02) [long, base] = [s, got];
    }
    seen.set(long, base);
    if (long === word) return base;
    const from = viewOf(base.pose, word.angle);
    let best = await fitted(word, base, word.text, from, { steps: STEPS.place });
    for (const style of [{ ...base, bold: !base.bold }, { ...base, italic: !base.italic }]) {
      const got = await fitted(word, style, word.text, { ...from, grow: base.bold === style.bold ? from.grow : 0 }, { steps: STEPS.place });
      // Чужой шрифт рисует короткое слово чуть иначе, и другое начертание подходит на волос лучше само собой. Настоящее подходит лучше заметно.
      const sure = style.italic !== base.italic || letters(word.text) < 3 ? 0.7 : 0.85;
      if (got.match > best.match + 0.015 && 1 - got.match < (1 - best.match) * sure) best = got;
    }
    const own = await fitted(word, best, word.text, best.pose, { steps: STEPS.finer, hold: 30 / Math.max(1, letters(word.text)) });
    // Слово прочитано с ошибкой: от него самого берём только место, а вид — у соседа
    if (misfit(own, base)) return { ...(await fitted(word, best, word.text, from, { steps: [] })), force: base.force, grain: base.grain, doubt: true };
    seen.set(word, own);
    return own;
  };

  return {
    async look(asked) {
      const seen = new Map<Sight, Look>();
      const own = await Promise.all(asked.map((a) => single(a, seen)));
      return Promise.all(own.map(async (l, n) => {
        const { word } = asked[n];
        const same = [...seen].filter(([, o]) => o.font === l.font && o.bold === l.bold && o.italic === l.italic && Math.abs(o.pose.size / l.pose.size - 1) < 0.04 && o.force.every((f, c) => Math.abs(f - l.force[c]) < 0.18));
        if (same.length < 2) return l;
        const top = same.reduce((a, b) => (b[1].match > a[1].match ? b : a))[1];
        const alike = same.filter(([, o]) => !misfit(o, top));
        /** Среднее по этим словам: чем слово длиннее и чем лучше его видно, тем больше ему веры. Знаку без букв верим меньше всех. */
        const mean = (list: typeof alike, of: (o: Look) => number) => {
          const w = list.map(([s, o]) => Math.max(0.2, letters(s.text)) / (1.005 - o.match));
          return list.reduce((s, [, o], i) => s + of(o) * w[i], 0) / w.reduce((s, v) => s + v, 0);
        };
        // Шрифт снимка бывает лишь похож на наш, и цифры у него шире или уже букв: ширину берём по словам того же рода
        const wordy = (text: string) => /\p{L}/u.test(text);
        const kin = letters(word.text) ? alike.filter(([s]) => wordy(s.text) === wordy(word.text)) : alike;
        const pose = { ...l.pose, stretch: mean(kin.length ? kin : alike, (o) => o.pose.stretch), lean: mean(alike, (o) => leant(o.pose, word.angle)), ...Object.fromEntries((['size', 'grow', 'sx', 'sy', 'crisp'] as const).map((k) => [k, mean(alike, (o) => o.pose[k])])) };
        // Набраны одинаково — значит, и пары сдвинуты у всех. Слово, в котором такая пара есть, это уже показало.
        const usual = page.kern ?? false;
        const kern = same.some(([, o]) => o.kern !== usual) !== usual;
        const got = await fitted(word, { ...l, kern }, word.text, pose, { steps: STEPS.place });
        return { ...got, force: got.force.map((_, c) => mean(alike, (o) => o.force[c])), grain: mean(alike, (o) => o.grain) };
      }));
    },
    async fits(word, look, text) {
      return (await fitted(word, look, text, look.pose, { steps: STEPS.finer })).match;
    },
    cover: async (look, text) => book.cover(await book.face(look.font, look), text),
    close: () => void (source = null),
  };
}
