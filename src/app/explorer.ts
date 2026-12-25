import { lang, t } from '@/i18n';
import { toolById } from '@/tools/registry';
import { addDisk, pickOnly, useDesk } from './desk';
import { desktop, type DiskFile, type ExplorerMenu } from './desktop';
import { go } from './router';
import { dropRun, useRuns } from './runs';

/** Действия из меню Проводника. Меню пишет программа (desktop/explorer.mjs), здесь его состав и то, что происходит после щелчка. */

const PDF = ['editor', 'merge', 'split', 'compress', 'to-word', 'ocr', 'protect'];

const items = (): ExplorerMenu => ({
  pdf: PDF.map((id) => ({ id, title: id === 'editor' ? t('Открыть в редакторе') : toolById(id)!.title })),
  image: [{ id: 'images-to-pdf', title: t('Сделать PDF в Listo') }],
  office: [{ id: 'office-to-pdf', title: t('Сделать PDF в Listo') }],
});

export const setMenu = (on: boolean) => desktop!.setExplorer(on ? items() : null);

/** Программу обновили, перенесли в другую папку или сменили язык: пункты меню надо записать заново */
let told = '';
export async function freshenMenu(): Promise<void> {
  if (!desktop || told === lang()) return;
  told = lang();
  const s = await desktop.explorer();
  if (s.on && s.stale) await setMenu(true);
}

let last = { act: '', at: 0 };

/** Файлы из Проводника. С действием сразу открываем нужный инструмент с этими файлами в работе. */
export function fromExplorer(files: DiskFile[], act = ''): void {
  const ids = addDisk(files).map((f) => f.id);
  if (!act || !ids.length) return;
  if (act === 'editor') return go(`/editor/${ids[0]}`);
  if (!toolById(act)) return;
  // На медленном компьютере выбранные файлы приходят в несколько приёмов
  const more = last.act === act && Date.now() - last.at < 5000;
  last = { act, at: Date.now() };
  pickOnly(more ? [...useDesk.getState().picked, ...ids] : ids);
  if (useRuns.getState().map[act]?.result) dropRun(act);
  go(`/t/${act}`);
}
