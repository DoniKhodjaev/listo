import { lang, t } from '@/i18n';
import { toolById } from '@/tools/registry';
import { addDisk, openDisk, pickOnly, useDesk, type DeskFile } from './desk';
import { desktop, type DiskFile, type ExplorerMenu } from './desktop';
import { go } from './router';
import { dropRun, useRuns } from './runs';

/** Действия из меню Проводника. Меню пишет программа (desktop/explorer.mjs), здесь его состав и то, что происходит после щелчка. */

const PDF = ['view', 'editor', 'merge', 'split', 'compress', 'to-word', 'ocr', 'protect'];

const items = (): ExplorerMenu => ({
  pdf: PDF.map((id) => ({ id, title: id === 'view' ? t('Открыть') : id === 'editor' ? t('Открыть в редакторе') : toolById(id)!.title })),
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

/** Больше стольких вкладок разом не открываем: такую пачку принесли не читать, а обработать */
const TABS = 15;
let opened = 0;

/** Документ открыли в Listo двойным щелчком, через «Открыть с помощью» или «Поделиться»: сразу показываем его, а не стол */
export async function look(list: DeskFile[]): Promise<void> {
  if (!list.length || list.length > TABS || list.some((f) => f.kind !== 'pdf') || document.querySelector('dialog[open]')) return;
  // Файлы одной пачки могут прийти в несколько приёмов: каждый получает вкладку, а перед глазами остаётся первый
  const more = Date.now() - opened < 5000 && /^#\/view/.test(location.hash);
  opened = Date.now();
  if (list.length > 1 || more) {
    const { useEditor } = await import('@/editor/state');
    useEditor.setState((s) => ({ tabs: [...new Set([...s.tabs, ...list.map((f) => f.id)])] }));
  }
  if (!more) go(`/view/${list[0].id}`);
}

let last = { act: '', at: 0 };

/** Файлы из Проводника. С действием сразу открываем нужный инструмент с этими файлами в работе. */
export async function fromExplorer(files: DiskFile[], act = ''): Promise<void> {
  const added = !act || act === 'view' || act === 'editor' ? await openDisk(files) : addDisk(files);
  const ids = added.map((f) => f.id);
  if (!ids.length) return;
  if (!act || act === 'view') return look(added);
  if (act === 'editor') return go(`/editor/${ids[0]}`);
  if (!toolById(act)) return;
  // На медленном компьютере выбранные файлы приходят в несколько приёмов
  const more = last.act === act && Date.now() - last.at < 5000;
  last = { act, at: Date.now() };
  pickOnly(more ? [...useDesk.getState().picked, ...ids] : ids);
  if (useRuns.getState().map[act]?.result) dropRun(act);
  go(`/t/${act}`);
}
