import { notLoaded, saysNotLoaded, UserError, type OutFile, type PdfFile } from '@/core/env';
import { lead } from '@/core/lead';
import { Phrases } from '@/core/phrases';
import { baseName, pageList } from '@/core/pages';
import { already, tongue } from '@/core/tongue';
import type { ModelFiles } from '@/core/bergamot';
import { call, stopped } from '@/worker/client';
import type { MtAsk, MtReply } from '@/worker/mt';
import { ocrLangs, useSettings } from '@/app/settings';
import { locale, t } from '@/i18n';
import { Gate, inTurns } from './gate';
import MODELS from './mt-models.json';
import { MT_FROM, title, within } from './mt-langs';
import type { Ctx } from './ocr';

/**
 * Перевод документа на компьютере человека: движок и словари взяты из Firefox.
 * Словарь пары языков скачивается один раз, части сверяются по контрольным суммам.
 */

interface Model {
  /** Версия пакета в npm, а у своего словаря номер коммита */
  v: string;
  /** Словарь лежит в репозитории Listo: там файлы такие же, как у Mozilla, сжатые */
  own?: boolean;
  gemm: string;
  files: Record<string, [path: string, size: number, sha256: string][]>;
}
const models = MODELS as unknown as Record<string, Model>;
const BOX = 'listo-mt';
/** Откуда взять файл. Готовит словари scripts/mt-models.mjs */
export function address(pair: string, path: string): string {
  const { own, v } = models[pair];
  return `https://cdn.jsdelivr.net/${own ? 'gh/DoniKhodjaev/listo' : `npm/@langle/mt-${pair}`}@${v}/${path}`;
}
const parts = (pair: string) => Object.values(models[pair].files).flat();

/** Словари есть только в паре с английским, поэтому остальные пары идут через него */
export const route = (from: string, to: string): string[] => (from === 'en' || to === 'en' ? [`${from}-${to}`] : [`${from}-en`, `en-${to}`]);

/* ---------- Словари ---------- */

const mb = (n: number) => Math.round(n / 1048576);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function openBox(): Promise<Cache> {
  try {
    return await caches.open(BOX);
  } catch {
    throw new UserError(t('Словарь переводчика некуда сохранить: браузер закрыл хранилище. Откройте приложение в обычном окне, не в режиме инкогнито.'));
  }
}

async function ensure(pairs: string[], ctx: Ctx): Promise<void> {
  const box = await openBox();
  const need: { url: string; size: number; sha: string }[] = [];
  for (const pair of pairs) for (const [path, size, sha] of parts(pair)) if (!(await box.match(address(pair, path)))) need.push({ url: address(pair, path), size, sha });
  if (!need.length) return;
  await tidy(box);
  const total = need.reduce((s, x) => s + x.size, 0);
  let got = 0;
  const tell = (n: number) => {
    got += n;
    ctx.progress(got / total, t`Скачиваю словарь переводчика: ${mb(got)} из ${mb(total)} МБ`);
  };
  tell(0);
  await inTurns(need, 3, async ({ url, sha }) => {
    const bytes = await download(url, tell, ctx.signal);
    if (hex(await crypto.subtle.digest('SHA-256', bytes as BufferSource)) !== sha) throw new UserError(t('Словарь переводчика скачался с ошибкой. Попробуйте ещё раз.'));
    try {
      await box.put(url, new Response(bytes as BodyInit, { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch {
      throw new UserError(t`Для словаря переводчика не хватило места. Освободите на диске ${mb(total)} МБ и попробуйте ещё раз.`);
    }
  });
}

/** Словари прежних версий больше никто не откроет, а места они занимают много */
async function tidy(box: Cache): Promise<void> {
  const known = new Set(Object.keys(models).flatMap((pair) => parts(pair).map(([path]) => address(pair, path))));
  for (const r of await box.keys()) if (!known.has(r.url)) await box.delete(r);
}

async function download(url: string, tell: (n: number) => void, signal?: AbortSignal): Promise<Uint8Array> {
  let r: Response;
  const chunks: Uint8Array[] = [];
  try {
    r = await fetch(url, { signal });
    if (r.ok) for (const reader = r.body!.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      tell(value.length);
    }
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new UserError(navigator.onLine ? t('Сервер со словарями не отвечает. Проверьте интернет или попробуйте позже.') : t('Словарь переводчика нужно скачать один раз, а связи с интернетом нет. Подключитесь и попробуйте ещё раз.'));
  }
  if (!r.ok) throw new UserError(t`Словарь переводчика не загрузился: сервер ответил ${r.status}. Попробуйте позже.`);
  return new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
}

async function readModel(pair: string): Promise<ModelFiles> {
  const box = await openBox();
  const out: ModelFiles = {};
  for (const [kind, list] of Object.entries(models[pair].files)) {
    const chunks = await Promise.all(list.map(async ([path]) => (await box.match(address(pair, path)))!.blob()));
    const whole = new Blob(chunks);
    const plain = models[pair].own ? new Response(whole.stream().pipeThrough(new DecompressionStream('gzip') as ReadableWritablePair<Uint8Array, Uint8Array>)) : whole;
    out[kind] = new Uint8Array(await plain.arrayBuffer());
  }
  return out;
}

/** Что уже скачано: для настроек. С боснийского, сербского и хорватского переводит один словарь, поэтому и строка у них одна. */
export async function savedPairs(): Promise<{ title: string; size: number }[]> {
  const box = await caches.open(BOX).catch(() => null);
  const urls = new Set((await box?.keys().catch(() => []))?.map((r) => r.url) ?? []);
  const saved = new Map<string, string[]>();
  for (const pair of Object.keys(models)) {
    const mine = parts(pair).map(([path]) => address(pair, path));
    if (mine.every((url) => urls.has(url))) saved.set(mine[0], [...(saved.get(mine[0]) ?? []), pair]);
  }
  const and = new Intl.ListFormat(locale());
  const { compare } = new Intl.Collator(locale());
  return [...saved.values()].map((pairs) => {
    const from = MT_FROM.map(([code]) => code).filter((code) => pairs.some((p) => p.startsWith(`${code}-`)));
    return { title: `${and.format(from.map((code, i) => (i ? within : title)(code)))} → ${within(pairs[0].split('-')[1])}`, size: parts(pairs[0]).reduce((s, x) => s + x[1], 0) };
  }).sort((a, b) => compare(a.title, b.title));
}

export async function dropPairs(): Promise<void> {
  dismiss();
  await caches.delete(BOX).catch(() => false);
}

/* ---------- Потоки ---------- */

class Hand {
  private w = new Worker(new URL('../worker/mt.ts', import.meta.url), { type: 'module', name: 'listo-mt' });
  private wait = new Map<number, { ok: (v: string[] | null) => void; no: (e: Error) => void }>();
  private pairs = new Set<string>();
  private seq = 0;

  constructor() {
    this.w.onmessage = ({ data: m }: MessageEvent<MtReply>) => {
      const x = this.wait.get(m.id);
      this.wait.delete(m.id);
      if ('ok' in m) x?.ok(m.ok);
      else x?.no(/memory|allocation|out of bounds|aborted/i.test(m.error) ? new UserError(t('Не хватило памяти для перевода. Закройте лишние вкладки и попробуйте ещё раз.'), 'memory') : saysNotLoaded(m.error) ? notLoaded() : new Error(m.error));
    };
    this.w.onerror = (e) => this.close(stopped(e));
  }

  private ask(m: MtAsk): Promise<string[] | null> {
    return new Promise((ok, no) => {
      const id = ++this.seq;
      this.wait.set(id, { ok, no });
      this.w.postMessage({ ...m, id });
    });
  }

  async load(pair: string, files: ModelFiles): Promise<void> {
    if (this.pairs.has(pair)) return;
    this.pairs.add(pair);
    await this.ask({ t: 'load', pair, gemm: models[pair].gemm, files });
  }

  has = (pair: string) => this.pairs.has(pair);
  /** Сколько словарей станет в потоке, если добавить эти */
  with = (pairs: string[]) => new Set([...this.pairs, ...pairs]).size;
  go = async (pair: string, list: string[]) => (await this.ask({ t: 'go', pair, texts: list }))!;

  close(why: Error): void {
    this.w.terminate();
    for (const x of this.wait.values()) x.no(why);
    this.wait.clear();
  }
}

const cores = navigator.hardwareConcurrency || 4;
const small = ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
/** Каждый поток держит свою копию словаря, поэтому больше трёх не заводим */
const most = () => (small ? 1 : Math.max(1, Math.min(3, cores - 1, useSettings.getState().workers)));
let crew: Hand[] = [];
let idle = 0;

function dismiss(why: Error = new DOMException(t('Отменено'), 'AbortError')): void {
  clearTimeout(idle);
  crew.splice(0).forEach((h) => h.close(why));
}

const words = (html: string) => {
  const s = html.replace(/<[^>]*>/g, '');
  return (s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) + (s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0) / 2;
};

/** Перевести список надписей с одного языка на другой. lost — чего в переводе не хватает даже со второго раза. */
async function step(list: string[], pair: string, tell: (words: number) => void): Promise<{ out: string[]; lost: Set<number> }> {
  const [from, to] = pair.split('-');
  const phrases = new Phrases(from, to, list);
  const out = list.map((s) => phrases.known(s) ?? '');
  const ready = list.map((s, i) => (out[i] ? '' : phrases.before(s)));
  const lost = new Set<number>();

  const run = async (jobs: { i: number; html: string }[], take: (i: number, html: string) => void) => {
    // Небольшими порциями: так движок занимает меньше памяти, а полоска двигается ровнее
    const portions: (typeof jobs)[] = [];
    let weight = Infinity;
    for (const j of jobs) {
      const w = words(j.html);
      if (weight + w > 140) {
        portions.push([]);
        weight = 0;
      }
      portions.at(-1)!.push(j);
      weight += w;
    }
    const free = crew.slice(0, Math.max(1, portions.length));
    await inTurns(portions, free.length, async (portion) => {
      const hand = free.pop()!;
      const got = await hand.go(pair, portion.map((j) => j.html));
      free.push(hand);
      portion.forEach((j, k) => take(j.i, got[k]));
      tell(portion.reduce((s, j) => s + words(j.html), 0));
    });
  };

  const again: { i: number; html: string }[] = [];
  await run(ready.flatMap((html, i) => (html ? [{ i, html }] : [])), (i, html) => {
    out[i] = phrases.after(ready[i], html, list[i]);
    const missing = phrases.lost(ready[i], out[i]);
    if (missing.length) again.push({ i, html: phrases.guard(ready[i], missing) });
  });
  for (const last of [false, true]) {
    await run(again.splice(0), (i, html) => {
      const next = phrases.after(ready[i], html, list[i]);
      const missing = phrases.lost(ready[i], next);
      if (missing.length < phrases.lost(ready[i], out[i]).length) out[i] = next;
      if (!missing.length) return;
      const firm = phrases.guard(ready[i], missing, true);
      if (!last && firm !== phrases.guard(ready[i], missing)) again.push({ i, html: firm });
      else lost.add(i);
    });
  }
  return { out, lost };
}

async function translateAll(list: string[], pairs: string[], ctx: Ctx): Promise<{ out: string[]; lost: Set<number> }> {
  const total = list.reduce((s, x) => s + words(x), 0) * pairs.length || 1;
  const size = Math.min(most(), Math.ceil(total / 300));
  clearTimeout(idle);
  // Без работы поток с чужим словарём только занимает память. А больше трёх-четырёх словарей движок не вмещает и падает
  if (crew.some((h) => !pairs.some(h.has) || h.with(pairs) > 3)) dismiss();
  while (crew.length < size) crew.push(new Hand());
  const stop = () => dismiss();
  ctx.signal?.addEventListener('abort', stop, { once: true });
  try {
    let done = 0;
    const tell = (n: number) => ctx.progress(Math.min(1, (done += n) / total), t('Перевожу'));
    tell(0);
    const lost = new Set<number>();
    let now = list;
    for (const pair of pairs) {
      ctx.signal?.throwIfAborted();
      const lazy = crew.filter((h) => !h.has(pair));
      if (lazy.length) {
        const files = await readModel(pair);
        await Promise.all(lazy.map((h) => h.load(pair, files)));
      }
      const r = await step(now, pair, tell);
      now = r.out;
      r.lost.forEach((i) => lost.add(i));
    }
    return { out: now, lost };
  } catch (e) {
    dismiss();
    ctx.signal?.throwIfAborted();
    throw e;
  } finally {
    ctx.signal?.removeEventListener('abort', stop);
    idle = window.setTimeout(() => dismiss(), 60_000);
  }
}

/* ---------- Документ ---------- */

const LATIN = /\p{Script=Latin}/gu;
const CYRILLIC = /\p{Script=Cyrillic}/gu;
/** Каким письмом пишут на языке. Кого здесь нет, тот пишет латиницей, а по-сербски пишут и так, и так */
const SCRIPT: Record<string, RegExp> = {
  ru: CYRILLIC, uk: CYRILLIC, be: CYRILLIC, bg: CYRILLIC, sr: /[\p{Script=Cyrillic}\p{Script=Latin}]/gu, el: /\p{Script=Greek}/gu,
  zh: /\p{Script=Han}/gu, ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, ko: /\p{Script=Hangul}/gu,
};
const bare = (html: string) => html.replace(/<[^>]*>/g, '');

/** Кусок на другом языке не трогаем: в договоре на двух языках вторая колонка уже переведена */
export function mine(html: string, from: string, to: string): boolean {
  const s = bare(html);
  const letters = s.match(SCRIPT[from] ?? LATIN)?.length ?? 0;
  return letters > (from in SCRIPT && from !== 'sr' ? 0 : 1) && !already(s, from, to);
}

/** Чем читать скан на этом языке: коды Tesseract */
export const READERS: Record<string, string[]> = Object.fromEntries((
  'en:eng ru:rus de:deu fr:fra es:spa it:ita pt:por pl:pol uk:ukr nl:nld ro:ron tr:tur vi:vie id:ind be:bel bg:bul bs:bos ca:cat cs:ces da:dan el:ell et:est eu:eus fi:fin gl:glg '
  + 'hr:hrv hu:hun is:isl lt:lit lv:lav ms:msa nb:nor sk:slk sl:slv sq:sqi sr:srp,srp_latn sv:swe tl:fil af:afr zh:chi_sim ja:jpn ko:kor'
).split(' ').map((x) => x.split(':')).map(([code, readers]) => [code, readers.split(',')]));

export interface TranslateOptions {
  from: string;
  to: string;
  output: 'pdf' | 'pair' | 'docx' | 'txt' | 'md';
  /** Прочитать страницы, на которых текст только нарисован */
  scans: boolean;
  pages?: string;
}

/** Документы идут по одному: внутри и так работают все потоки */
const files = new Gate(() => 1);

export const translatePdf = (input: PdfFile, o: TranslateOptions, ctx: Ctx): Promise<OutFile[]> => files.pass(() => one(input, o, ctx), ctx.signal);

async function one(input: PdfFile, o: TranslateOptions, ctx: Ctx): Promise<OutFile[]> {
  const c = { signal: ctx.signal };
  const share = (from: number, to: number): Ctx => ({ signal: ctx.signal, progress: (v, label) => ctx.progress(from + v * (to - from), label) });
  const on = (from: number, to: number) => ({ ...c, onProgress: share(from, to).progress });
  let file = input;
  let plan = await call('translatePlan', [file, { pages: o.pages }], on(0, 0.05));
  if (plan.blank.length && o.scans) {
    const { ocr } = await import('./ocr');
    const langs = o.from === 'auto' ? ocrLangs() : READERS[o.from];
    const [r] = await ocr(file, { langs, force: false, dpi: 300, clean: true, turn: true, deskew: false, pages: plan.blank.join(','), output: 'pdf' }, share(0.05, 0.4));
    file = { name: input.name, bytes: r.bytes };
    plan = await call('translatePlan', [file, { pages: o.pages }], c);
  }
  if (!plan.units.length) {
    throw new UserError(plan.blank.length && !o.scans ? t`В файле «${input.name}» текст только нарисован. Включите «Сначала распознать сканы».` : t`В файле «${input.name}» нет текста, который можно перевести`);
  }

  const from = o.from === 'auto' ? tongue(plan.units.map((u) => bare(u.html)).join(' ')) : o.from;
  if (!MT_FROM.some(([code]) => code === from)) {
    throw new UserError(t`Не получилось определить язык файла «${input.name}», или словаря для него нет. Если документ на одном из языков списка, выберите его в поле «Язык документа».`);
  }
  if (from === o.to) throw new UserError(t`«${input.name}» уже на этом языке: ${within(from)}. Выберите другой язык перевода.`);
  const pairs = route(from, o.to);
  await ensure(pairs, share(0.4, 0.55));

  // Одинаковые надписи переводим один раз: так они и в документе останутся одинаковыми. Номер впереди в счёт не идёт
  const text = (s: string) => s.slice(lead(s).length);
  const all = [...plan.units.map((u) => u.html), ...plan.titles].map(text);
  const unique = [...new Set(all.filter((s) => s && mine(s, from, o.to)))];
  if (!unique.length) throw new UserError(t`В файле «${input.name}» не нашлось текста на выбранном языке: ${within(from)}`);
  const { out, lost } = await translateAll(unique, pairs, share(0.55, 0.92));
  const ready = new Map(unique.map((s, i) => [s, out[i]]));
  const said = (s: string) => (ready.has(text(s)) ? lead(s) + ready.get(text(s)) : null);
  const doubtful = new Set([...lost].map((i) => unique[i]));
  const done = await call('applyTranslation', [file, {
    units: plan.units, texts: plan.units.map((u) => said(u.html)), titles: plan.titles.map((s) => said(s) ?? s), lang: o.to,
  }], on(0.92, 0.98));

  const notes: string[] = [];
  const check = [...new Set(plan.units.filter((u) => doubtful.has(text(u.html))).map((u) => u.page + 1))];
  if (check.length) notes.push(t`Сверьте числа и коды с оригиналом, часть могла измениться. Страницы: ${pageList(check)}`);
  if (done.tight.length) notes.push(t`Перевод длиннее оригинала, шрифт пришлось заметно уменьшить. Страницы: ${pageList(done.tight)}`);
  const extra = { ...(o.from === 'auto' ? { note: t`Язык документа: ${within(from)}` } : {}), ...(notes.length ? { warn: notes.join('. ') } : {}) };
  const pdf: PdfFile = { name: `${baseName(input.name)} ${o.to}.pdf`, bytes: done.bytes };
  const add = (list: OutFile[]) => list.map((f, i) => (i ? f : { ...f, ...extra }));
  ctx.progress(0.98);
  if (o.output === 'pair') return add(await call('sideBySide', [file, pdf, { name: `${baseName(input.name)} ${from}-${o.to}.pdf`, pages: o.pages }], c));
  if (o.output === 'docx') return add(await call('toDocx', [pdf, { pictures: true, dropRunning: false, pageBreaks: true, pages: o.pages }], c));
  if (o.output === 'txt') return add(await call('toText', [pdf, { layout: 'flow', dropRunning: false, pageMarks: false, pages: o.pages }], c));
  if (o.output === 'md') return add(await call('toMarkdown', [pdf, { pictures: false, dropRunning: false, pages: o.pages }], c));
  return [{ name: pdf.name, bytes: pdf.bytes, mime: 'application/pdf', ...extra }];
}
