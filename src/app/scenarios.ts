import { create } from 'zustand';
import type { PdfFile } from '@/core/env';
import { extOf, type FileKind } from '@/core/kinds';
import { baseName } from '@/core/pages';
import { colon, inline, num, perLang, proper, quoted, t, texts } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import { TOOLS, toolById } from '@/tools/registry';
import type { FieldDef, Opts, Tool, ToolCtx } from '@/tools/types';
import { awake, quietly, uid } from './db';
import { desktop } from './desktop';
import { REDACT_LABELS } from './labels';
import { runTool, type RunResult } from './run';
import { uniqueNames } from './names';
import { hear, tell } from './tabs';

/** Сценарий: инструменты друг за другом, результат одного идёт на вход следующему */
export interface Step {
  id: string;
  tool: string;
  opts: Opts;
  /** Пароли, которые здесь стояли. На диск они не записываются, и ввести их надо заново */
  asks?: string[];
}

export interface Scenario {
  id: string;
  name: string;
  steps: Step[];
  changed: number;
}

export const STEP_TOOLS = TOOLS.filter((t) => t.run && !t.screen && t.mode !== 'none' && !t.desktop);

/* ---------- Что шаг берёт и что отдаёт ---------- */

const GIVES: Record<string, FileKind | ((o: Opts) => FileKind)> = {
  ocr: (o) => (o.output === 'pdf' ? 'pdf' : o.output === 'docx' || o.output === 'xlsx' ? 'office' : 'text'),
  translate: (o) => (o.output === 'docx' ? 'office' : o.output === 'txt' || o.output === 'md' ? 'text' : 'pdf'),
  attachments: (o) => (o.mode === 'take' ? 'other' : 'pdf'),
  links: (o) => (o.mode === 'list' ? 'data' : 'pdf'),
  'to-excel': (o) => (o.format === 'csv' ? 'data' : 'office'),
  'form-export': (o) => (o.format === 'xlsx' ? 'office' : 'data'),
  'to-word': 'office', 'to-pptx': 'office', 'to-images': 'image', 'extract-images': 'image', 'to-text': 'text', 'to-html': 'text', 'to-markdown': 'text', 'to-epub': 'text',
};
const KIND_NAMES: Record<FileKind, string> = texts({ pdf: 'PDF', image: 'картинки', office: 'документ Word или Excel', text: 'текст', data: 'таблицу', other: 'другие файлы' });

export const gives = (s: Step): FileKind => {
  const g = GIVES[s.tool] ?? 'pdf';
  return typeof g === 'function' ? g({ ...toolById(s.tool)?.defaults, ...s.opts }) : g;
};

/** Эти шаги закрывают файл: любое действие после них снимет пароль или сломает подпись */
const LAST: Record<string, string> = texts({
  protect: 'Поставьте последним: следующий шаг снимет пароль.',
  sign: 'Поставьте последним: любое изменение после подписи её ломает.',
});
export const isLast = (tool: string) => tool in LAST;

export const visible = (t: Tool, o: Opts) => t.fields.filter((f) => !f.when || f.when(o));

/** Поле, пароль из которого пропал вместе с закрытой программой */
export const lostSecret = (s: Step): FieldDef | undefined => toolById(s.tool)?.fields.find((f) => f.t === 'password' && s.asks?.includes(f.k) && !s.opts[f.k]);

/** Что мешает запустить. Находим заранее, а не после получаса распознавания. */
export function problems(steps: Step[]): Map<string, string> {
  const bad = new Map<string, string>();
  steps.forEach((s, i) => {
    const tool = toolById(s.tool);
    const prev = steps[i - 1];
    if (!tool) return bad.set(s.id, t('Такого инструмента больше нет. Уберите шаг.'));
    if (prev && !tool.takes.includes(gives(prev))) return bad.set(s.id, t`Здесь нужен ${tool.takes.map((k) => KIND_NAMES[k])[0]}, а предыдущий шаг отдаёт ${KIND_NAMES[gives(prev)]}. Переставьте шаги.`);
    if (LAST[tool.id] && i < steps.length - 1) return bad.set(s.id, LAST[tool.id]);
    const empty = visible(tool, s.opts).find((f) => (f.t === 'asset' || f.t === 'file' ? !s.opts[f.k]?.bytes?.length : f.t === 'files' ? !s.opts[f.k]?.length : false));
    if (empty) return bad.set(s.id, t`Выберите: ${inline(empty.label ?? t('файл'))}.`);
    // Молча отдать документ без пароля, который человек однажды поставил, нельзя
    const lost = lostSecret(s);
    if (lost) return bad.set(s.id, t`Введите ещё раз: ${inline(lost.label ?? '')}. На диск пароль не записывается.`);
    if (tool.pick === 'area' && s.opts.mode === 'area' && !s.opts.area) return bad.set(s.id, t('Нарисуйте рамку на странице.'));
    if (tool.pick === 'spot' && s.opts.where === 'spot' && !s.opts.spot) return bad.set(s.id, t('Нажмите на страницу, чтобы указать место.'));
    if (tool.id === 'find-replace' && !s.opts.find) return bad.set(s.id, t('Напишите, что найти.'));
  });
  return bad;
}

const quote = (s: unknown) => {
  const v = String(s).replace(/\s+/g, ' ').trim();
  return v && quoted(v.length > 34 ? `${v.slice(0, 32)}…` : v);
};

const langName = (code: string) => proper(OCR_LANGS.find(([k]) => k === code)?.[1] ?? code);

function say(f: FieldDef, v: unknown): string {
  switch (f.t) {
    case 'select': case 'seg': return f.options.find(([k]) => k === String(v))?.[1] ?? '';
    case 'slider': return `${inline(f.label ?? '')} ${f.show?.(+(v as number)) ?? v}`;
    case 'number': return `${inline(f.label ?? '')} ${num(String(v))}${f.unit ? ` ${f.unit}` : ''}`;
    case 'text': case 'area': case 'template': return quote(v);
    case 'pages': return v ? t`страницы: ${v}` : '';
    case 'paper': return v === 'fit' ? '' : String(v);
    case 'check': return v ? inline(f.label ?? '') : '';
    case 'asset': case 'file': return quote((v as { name?: string })?.name ?? '');
    case 'files': return (v as { name: string }[]).map((x) => quote(x.name)).join(', ');
    case 'langs': return (v as string[]).map((c) => langName(c)).join(', ');
    case 'layers': return Object.entries(v as Record<string, boolean>).slice(0, 3).map(([k, on]) => `${on ? t('показать') : t('спрятать')} ${quote(k)}`).join(', ');
    case 'patterns': return (v as string[]).map((k) => inline(REDACT_LABELS.find(([x]) => x === k)?.[1] ?? '')).slice(0, 3).join(', ') + ((v as string[]).length > 3 ? t` и ещё ${(v as string[]).length - 3}` : '');
    default: return '';
  }
}

/** Одна строка о настройках шага: главное и то, что человек поменял */
export function summary(s: Step): string {
  const t = toolById(s.tool);
  if (!t) return '';
  const o = { ...t.defaults, ...s.opts };
  const list = visible(t, o).filter((f) => f.t !== 'password' && f.t !== 'note');
  const main = ['text', 'template', 'level', 'perSheet', 'output', 'langs', 'patterns', 'image', 'pfx', 'mode', 'kind', 'where', 'format'];
  const parts = list.filter((f) => main.includes(f.k) || JSON.stringify(o[f.k]) !== JSON.stringify(t.defaults[f.k])).map((f) => say(f, o[f.k])).filter(Boolean);
  return [...new Set(parts)].slice(0, 3).join(', ');
}

/** Файлы, которые возьмёт первый шаг */
export const takesOf = (steps: Step[]): FileKind[] => toolById(steps[0]?.tool)?.takes ?? ['pdf', 'image', 'office', 'text', 'data'];

/* ---------- Выполнение ---------- */

/** Имя исходного файла остаётся за результатом: хвосты вроде «сжатый, с номерами» копить незачем */
const keepName = (tool: string) => !['rename', 'merge', 'images-to-pdf', 'bates', 'split', 'mail-merge'].includes(tool);

export async function runChain(steps: Step[], files: PdfFile[], ctx: ToolCtx): Promise<RunResult> {
  let now = files.map((file) => ({ file, from: file.name, warn: '' }));
  let notes: (string | undefined)[] = [];
  let mimes: string[] = [];
  const errors: RunResult['errors'] = [];
  for (const [i, s] of steps.entries()) {
    const tool = toolById(s.tool)!;
    const input = uniqueNames(now.map((x) => x.file));
    const origin = new Map(input.map((f, k) => [f.name, now[k].from]));
    const r = await runTool(tool, input, { ...tool.defaults, ...s.opts }, {
      signal: ctx.signal,
      progress: (v, label) => ctx.progress((i + Math.min(v, 0.999)) / steps.length, label ? colon(tool.title, label) : tool.title),
    });
    ctx.signal?.throwIfAborted();
    errors.push(...r.errors.map((e) => ({ name: origin.get(e.name) ?? e.name, text: e.text })));
    const count = new Map<string, number>();
    for (const f of r.from) count.set(f, (count.get(f) ?? 0) + 1);
    notes = r.files.map((f) => f.note);
    mimes = r.files.map((f) => f.mime);
    now = r.files.map((f, k) => {
      const src = r.from[k] || (tool.mode === 'all' && r.files.length === input.length ? input[k].name : '');
      const same = keepName(tool.id) && !!src && count.get(r.from[k]) === 1;
      // О потерянном говорим и в конце цепочки, даже если потеря случилась на первом шаге
      const before = src ? [now[input.findIndex((x) => x.name === src)].warn] : now.map((x) => x.warn && colon(quoted(x.from), x.warn));
      return { file: { name: same ? `${baseName(src)}.${extOf(f.name)}` : f.name, bytes: f.bytes }, from: origin.get(src) ?? '', warn: [...new Set([...before, f.warn])].filter(Boolean).join('; ') };
    });
    if (!now.length) break;
  }
  ctx.progress(1);
  const out = uniqueNames(now.map((x, i) => ({ ...x.file, mime: mimes[i], note: steps.length === 1 ? notes[i] : undefined, warn: x.warn || undefined })));
  return { files: out, from: now.map((x) => x.from), errors };
}

/* ---------- Хранение ---------- */

export const useScenarios = create<{ list: Scenario[]; ready: boolean }>()(() => ({ list: [], ready: false }));
export const scenarioById = (id: string | undefined) => useScenarios.getState().list.find((s) => s.id === id) ?? presets().find((s) => s.id === id);

/** Пароли живут, пока открыта программа: в хранилище браузера им не место */
function withoutSecrets(s: Scenario): Scenario {
  return {
    ...s,
    steps: s.steps.map((x) => {
      const secret = toolById(x.tool)?.fields.filter((f) => f.t === 'password').map((f) => f.k) ?? [];
      const asks = secret.filter((k) => x.opts[k] || x.asks?.includes(k));
      return { ...x, opts: Object.fromEntries(Object.entries(x.opts).filter(([k]) => !secret.includes(k))), asks: asks.length ? asks : undefined };
    }),
  };
}

let timer = 0;
const persist = () => {
  clearTimeout(timer);
  // Записывается весь список, поэтому сначала в нём должны оказаться сохранённые раньше
  timer = setTimeout(() => void restoreScenarios().then(() => {
    share();
    return quietly((d) => d.put('kv', filled().map(withoutSecrets), 'scenarios'));
  }).then(() => tell('scenarios')), 300) as unknown as number;
};
const filled = () => useScenarios.getState().list.filter((s) => s.steps.length);
/** Копия для команды listo run: хранилища окна она не видит */
const share = () => void desktop?.keepWorkflows(`[${filled().map(toText).join()}]`).catch(console.warn);

const stored = async () => ((await quietly((d) => d.get('kv', 'scenarios'))) as Scenario[] | undefined) ?? [];

// В другой вкладке сценарии поменялись. Пустые, ещё не записанные, и пароли в шагах есть только здесь: их сохраняем.
hear('scenarios', async () => {
  const list = await stored();
  useScenarios.setState((s) => ({ list: [...s.list.filter((x) => !x.steps.length), ...list.map((x) => s.list.find((y) => y.id === x.id && y.steps.length && y.changed >= x.changed) ?? x)] }));
});

let restoring: Promise<void> | undefined;
export const restoreScenarios = (): Promise<void> => (restoring ??= (async () => {
  const saved = stored();
  // Хранилище молчит: раздел работает и так, сохранённое добавится, когда придёт
  if (!(await awake())) useScenarios.setState({ ready: true });
  const list = await saved;
  useScenarios.setState((s) => ({ list: [...s.list, ...list.filter((x) => !s.list.some((y) => y.id === x.id))], ready: true }));
  // Хранилище не ответило, и копию на диске пустым списком не затираем
  if (list.length) share();
})());

/** Всё стёрли: иначе первая же правка вернула бы прежние сценарии на диск */
export function forgetScenarios(): void {
  clearTimeout(timer);
  useScenarios.setState({ list: [] });
  share();
}

export function putScenario(s: Scenario): void {
  const next = { ...s, changed: Date.now() };
  useScenarios.setState((st) => ({ list: st.list.some((x) => x.id === s.id) ? st.list.map((x) => (x.id === s.id ? next : x)) : [next, ...st.list] }));
  persist();
}

export function removeScenario(id: string): void {
  useScenarios.setState((s) => ({ list: s.list.filter((x) => x.id !== id) }));
  persist();
}

export const makeStep = (tool: string, opts: Opts = {}): Step => ({ id: uid(), tool, opts: { ...structuredClone(toolById(tool)!.defaults), ...opts } });
export const blankScenario = (): Scenario => ({ id: uid(), name: t('Новый сценарий'), steps: [], changed: Date.now() });
export const copyOf = (s: Scenario, name = s.name): Scenario => ({ id: uid(), name, steps: s.steps.map((x) => ({ ...x, id: uid() })), changed: Date.now() });

/* ---------- Перенос на другой компьютер ---------- */

export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

const toText = (s: Scenario) => JSON.stringify({ listo: 'scenario', name: s.name, steps: withoutSecrets(s).steps }, (_, v) => (v instanceof Uint8Array ? { $bytes: toBase64(v) } : v), 1);
export const scenarioToFile = (s: Scenario): Uint8Array => new TextEncoder().encode(toText(s));

export function scenarioFromFile(bytes: Uint8Array): Scenario | null {
  try {
    const x = JSON.parse(new TextDecoder().decode(bytes), (_, v) => (v && typeof v.$bytes === 'string' ? fromBase64(v.$bytes) : v));
    // До версии 1.1 программа называлась Ottisk, а самая первая писала сюда русское слово
    if (!['scenario', /* ru */ 'сценарий'].includes(x?.listo ?? x?.ottisk) || !Array.isArray(x.steps)) return null;
    const steps = (x.steps as Step[]).filter((s) => STEP_TOOLS.some((t) => t.id === s.tool)).map((s) => ({ ...makeStep(s.tool, s.opts), asks: s.asks }));
    return { ...blankScenario(), name: String(x.name || t('Сценарий')), steps };
  } catch {
    return null;
  }
}

/* ---------- Готовые сценарии ---------- */

const preset = (id: string, name: string, ...steps: [string, Opts?][]): Scenario => ({
  id, name, changed: 0, steps: steps.map(([tool, opts], i) => ({ id: `${id}-${i}`, tool, opts: { ...toolById(tool)!.defaults, ...opts } })),
});

const ready = (): Scenario[] => [
  preset('ready-scan', t('Привести скан в порядок'), ['deskew'], ['remove-blank'], ['ocr'], ['compress', { scans: true }]),
  preset('ready-send', t('Подготовить к отправке'), ['to-pdf'], ['flatten'], ['sanitize'], ['compress']),
  preset('ready-stamp', t('Поставить печать на договоры'), ['to-pdf'], ['stamp', { where: 'near', near: t('М.П.') }], ['flatten']),
  preset('ready-draft', t('Разослать черновик'), ['to-pdf'], ['watermark', { text: t('ЧЕРНОВИК') }], ['page-numbers', { template: t('{стр} из {всего}') }]),
  preset('ready-hide', t('Скрыть личные данные'), ['redact'], ['sanitize']),
  preset('ready-handout', t('Раздать на встрече'), ['merge'], ['nup', { perSheet: '2' }], ['page-numbers']),
  preset('ready-archive', t('Сдать в архив'), ['ocr'], ['bookmarks'], ['to-pdfa']),
  preset('ready-text', t('Достать текст из сканов'), ['ocr'], ['to-markdown']),
];
export const presets = perLang(ready);
export const isPreset = (id: string) => id.startsWith('ready-');
