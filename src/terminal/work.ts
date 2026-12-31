/** Команда разобрана, осталось её выполнить: найти файлы, запустить инструмент и разложить результат. */
import { runTool, type RunResult } from '@/app/run';
import { lostSecret, presets, problems, runChain, scenarioFromFile, takesOf, type Scenario, type Step } from '@/app/scenarios';
import { useSettings } from '@/app/settings';
import { explain } from '@/app/toast';
import { UserError, type OutFile, type PdfFile } from '@/core/env';
import { extOf, kindOf, type FileKind } from '@/core/kinds';
import { sniffImage } from '@/core/light';
import { colon, quoted, t } from '@/i18n';
import { inTurns } from '@/services/gate';
import { filesWord, toolById } from '@/tools/registry';
import type { FileValue, Opts, ToolCtx } from '@/tools/types';
import { call } from '@/worker/client';
import { kindList } from './help';
import type { Source, Terminal } from './io';
import { lacks, Misuse, near, plainExt, secretsOf, type Command } from './options';

/** Работу начинать нельзя: всё уже сказано человеку */
class Stop extends Error {}

interface Job {
  takes: FileKind[];
  /** Файлы нужны все сразу, а не по одному */
  together: boolean;
  /** Из скольких файлов есть что собирать */
  min: number;
  go(files: PdfFile[], ctx: ToolCtx): Promise<RunResult>;
}

/** Код выхода: 0, если всё получилось, и 1, если что-то не вышло. О неверной команде говорит ошибка Misuse. */
export async function work(c: Command, io: Terminal): Promise<number> {
  let failed = false;
  const bad = async (name: string, text: string) => {
    failed = true;
    await io.complain(colon(name, text));
  };
  try {
    const job = await jobOf(c, io, bad);
    const list = await sourcesOf(c, job, io, bad);
    // Документ без одной из частей никому не нужен
    if (job.together && failed) return 1;
    if (c.files.length && !failed && list.length < job.min) throw new UserError(t`Нужно хотя бы ${filesWord(job.min)}.`);
    await checkPlace(c, job, list.length, io);
    const out = new Results(c, io, !job.together && list.length > 1);
    if (!c.files.length) await out.put(await job.go([], { progress: (v, label) => io.progress(v, label) }));
    else if (job.together) {
      const files: PdfFile[] = [];
      for (const s of list) files.push(await fileOf(s, c, job, io));
      const r = await job.go(files, { progress: (v, label) => io.progress(v, label) });
      for (const e of r.errors) await bad(e.name, e.text);
      await out.put(r, list);
    } else {
      const share = list.map(() => 0);
      const note = (i: number, v: number, label?: string) => {
        share[i] = Math.max(share[i], v);
        io.progress(share.reduce((a, b) => a + b, 0) / list.length, label && list.length > 1 ? colon(list[i].name, label) : label);
      };
      // Файлов бывают тысячи: в памяти держим только те, что в работе
      await inTurns(list.map((s, i) => ({ s, i })), useSettings.getState().workers + 1, async ({ s, i }) => {
        try {
          await out.put(await job.go([await fileOf(s, c, job, io)], { progress: (v, label) => note(i, v * 0.98, label) }), [s]);
        } catch (e) {
          await bad(s.name, hint(e, c));
        }
        note(i, 1);
      });
    }
    await out.end();
  } catch (e) {
    if (e instanceof Misuse) throw e;
    failed = true;
    if (!(e instanceof Stop)) await io.complain(hint(e, c));
  }
  return failed ? 1 : 0;
}

/** Ошибка словами. К паролю добавляем, как его написать */
const hint = (e: unknown, c: Command) => explain(e) + ((e as { code?: string })?.code === 'password' && !c.password ? `. ${t('Добавьте --password')}` : '');

/* ---------- Что делать ---------- */

async function jobOf(c: Command, io: Terminal, bad: (name: string, text: string) => Promise<void>): Promise<Job> {
  if (c.what === 'run') {
    const steps = await stepsOf(c, io);
    for (const s of steps) {
      const lost = lostSecret(s);
      if (lost) throw lacks(toolById(s.tool)!, lost);
      const wrong = problems(steps).get(s.id);
      if (wrong) {
        await bad(toolById(s.tool)?.title ?? s.tool, wrong);
        throw new Stop();
      }
    }
    return { takes: takesOf(steps), together: steps.some((s) => toolById(s.tool)!.mode === 'all'), min: 1, go: (files, ctx) => runChain(steps, files, ctx) };
  }
  const tool = c.tool!;
  const opts: Opts = { ...c.opts };
  for (const p of c.paths) {
    const files: FileValue[] = [];
    for (const word of p.words) {
      const [f] = await io.find(word);
      if (!f) {
        await bad(word, t('такого файла нет'));
        throw new Stop();
      }
      const bytes = await io.read(f.path);
      const picture = tool.fields.some((x) => x.k === p.key && x.t === 'asset') && kindOf(f.name, bytes) !== 'pdf';
      files.push({ name: f.name, bytes: picture ? (await call('showable', [bytes])).bytes : bytes });
    }
    opts[p.key] = p.many ? files : files[0];
  }
  return { takes: tool.takes, together: tool.mode !== 'each', min: tool.mode === 'all' ? tool.min ?? 1 : 1, go: (files, ctx) => runTool(tool, files, opts, ctx) };
}

async function stepsOf(c: Command, io: Terminal): Promise<Step[]> {
  const name = c.name!;
  const all = [...await ownFlows(io), ...presets()];
  const same = (s: string) => s.trim().toLowerCase() === name.trim().toLowerCase();
  let flow = all.find((s) => same(s.name) || same(s.id));
  if (!flow && /\.json$/i.test(name)) {
    const [f] = await io.find(name);
    flow = (f && scenarioFromFile(await io.read(f.path))) ?? undefined;
    if (!flow) throw new Misuse(f ? t`В файле ${name} нет сценария Listo.` : colon(name, t('такого файла нет')));
  }
  if (!flow) {
    const like = near(name, all.map((s) => s.name));
    throw new Misuse([t`Сценария ${quoted(name)} нет.`, like && t`Возможно, вы имели в виду ${quoted(like)}.`, t('Список: listo workflows')].filter(Boolean).join(' '));
  }
  return flow.steps.map((s) => ({ ...s, opts: { ...s.opts, ...secretsOf(toolById(s.tool), c.secrets) } }));
}

/** Сценарии из окна программы. Пустые, где шагов ещё нет, не показываем */
export async function ownFlows(io: Terminal): Promise<Scenario[]> {
  const bytes = await io.workflows();
  if (!bytes) return [];
  const encode = new TextEncoder();
  const list = JSON.parse(new TextDecoder().decode(bytes)) as unknown[];
  return list.map((x) => scenarioFromFile(encode.encode(JSON.stringify(x)))).filter((s): s is Scenario => !!s?.steps.length);
}

/* ---------- Исходные файлы ---------- */

const INPUT: Source = { path: '-', name: 'stdin', chosen: true };

async function sourcesOf(c: Command, job: Job, io: Terminal, bad: (name: string, text: string) => Promise<void>): Promise<Source[]> {
  const list: Source[] = [];
  const seen = new Set<string>();
  for (const word of c.files) {
    const found = word === '-' ? [INPUT] : await io.find(word);
    const fit = found.filter((s) => s.chosen || job.takes.includes(kindOf(s.name)));
    if (!fit.length) await bad(word, found.length || /[*?]/.test(word) ? t`подходящих файлов нет, здесь годятся ${kindList(job.takes)}` : t('такого файла нет'));
    for (const s of fit) {
      // Обложку в начало и в конец человек поставил нарочно, а под маску она попала сама
      if (seen.has(s.path) && !(s.chosen && job.together)) continue;
      seen.add(s.path);
      list.push(s);
    }
  }
  return list;
}

async function fileOf(s: Source, c: Command, job: Job, io: Terminal): Promise<PdfFile> {
  let name = s.name;
  const bytes = s === INPUT ? await io.input() : await io.read(s.path);
  if (s === INPUT) name = `stdin.${kindOf('', bytes) === 'pdf' ? 'pdf' : sniffImage(bytes) ?? (job.takes.includes('text') ? 'txt' : 'pdf')}`;
  if (!job.takes.includes(kindOf(name, bytes))) throw new UserError(t`не подходит, здесь годятся ${kindList(job.takes)}`);
  return { name, bytes, password: c.password };
}

/* ---------- Куда положить ---------- */

/** Говорим до работы, а не после: распознавание большого скана идёт минутами */
async function checkPlace(c: Command, job: Job, count: number, io: Terminal): Promise<void> {
  if (c.out === undefined) return;
  const many = !job.together && count > 1;
  if (c.out === '-') {
    if (many) throw new Misuse(t('Следующей программе можно отдать только один файл.'));
    return;
  }
  const to = await io.target(c.out);
  if (to.folder) return;
  if (many) throw new Misuse(t`Файлов несколько, а ${c.out} один. Назовите папку: ${'-o'} ${t('Готово')}`);
  if (to.exists && !c.overwrite) throw new UserError(t`Файл ${c.out} уже есть. Чтобы заменить его, добавьте --overwrite`);
}

class Results {
  /** Файлы для следующей программы */
  private pipe: OutFile[] = [];

  constructor(private c: Command, private io: Terminal, private many: boolean) {}

  async put(r: RunResult, from: Source[] = []): Promise<void> {
    if (!r.files.length && !r.errors.length) await this.io.complain(colon(from.length === 1 ? from[0].name : t('Готово'), t('результата нет')));
    for (const [i, f] of r.files.entries()) {
      if (this.c.out !== '-') await this.save(f, i, r.files.length, from);
      else {
        if (f.warn) await this.io.complain(colon(f.name, f.warn));
        this.pipe.push(f);
      }
    }
  }

  private async save(f: OutFile, i: number, count: number, from: Source[]): Promise<void> {
    const { out, overwrite, quiet } = this.c;
    // Результат из нескольких файлов кладём рядом с первым
    const beside = from[0] && from[0] !== INPUT ? from[0].path : undefined;
    const shown = await this.io.save({ beside, out, name: await this.nameFor(f, i, count), overwrite }, f.bytes);
    if (f.warn) await this.io.complain(colon(shown, f.warn));
    if (!quiet) await this.io.print(f.note && this.io.screen.out ? `${shown}  (${f.note})` : shown);
  }

  /** Имя, которое велел человек, если велел. Несколько результатов получают номера: том-01.pdf */
  private async nameFor(f: OutFile, i: number, count: number): Promise<string> {
    const { out } = this.c;
    if (!out || this.many || (await this.io.target(out)).folder) return f.name;
    const own = out.split(/[\\/]/).pop()!;
    const [, stem, ext] = /^(.+)\.([^.]+)$/.exec(own) ?? ['', own, ''];
    const number = count > 1 ? `-${String(i + 1).padStart(String(count).length, '0')}` : '';
    const real = extOf(f.name);
    if (!ext || plainExt(ext) === plainExt(real)) return stem + number + (ext && `.${ext}`);
    const name = `${stem}${number}.${real}`;
    await this.io.complain(t`Получился файл ${real.toUpperCase()}, поэтому он называется ${name}`);
    return name;
  }

  async end(): Promise<void> {
    if (this.pipe.length > 1) throw new UserError(t`Файлов получилось ${this.pipe.length}, а следующей программе можно отдать один. Назовите папку: ${'-o'} ${t('Готово')}`);
    if (this.pipe[0]) await this.io.print(this.pipe[0].bytes);
  }
}
