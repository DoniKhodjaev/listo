/** Невидимая страница, на которой выполняется команда из терминала */
import { desktop } from '@/app/desktop';
import { useSettings } from '@/app/settings';
import { explain } from '@/app/toast';
import { setLang } from '@/i18n';
import { pool } from '@/worker/client';
import { about, flowList, manual, toolList } from './help';
import { Misuse, parse } from './options';
import { ownFlows, work } from './work';

const io = window.terminal;

async function go(): Promise<number> {
  if (!io || !desktop) return 1;
  await setLang(desktop.lang);
  const { workers, ocrLangs } = io.settings;
  if (ocrLangs) useSettings.setState({ ocrLangs });
  if (workers) useSettings.setState({ workers });
  pool.resize(useSettings.getState().workers);
  try {
    const c = parse(io.words, (name) => io.env[name]);
    const { width } = io.screen;
    if (c.what === 'help') await io.print(c.tool ? manual(c.tool, width) : about(desktop.version, width));
    else if (c.what === 'version') await io.print(`Listo ${desktop.version}`);
    else if (c.what === 'tools') await io.print(toolList(width));
    else if (c.what === 'workflows') await io.print(flowList(await ownFlows(io), width));
    else return await work(c, io);
    return 0;
  } catch (e) {
    await io.complain(explain(e));
    return e instanceof Misuse ? 2 : 1;
  }
}

void go().then((code) => io?.exit(code));
