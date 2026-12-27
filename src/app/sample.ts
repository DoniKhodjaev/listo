import { lang } from '@/i18n';
import { addBytes, useDesk } from './desk';
import { toastError } from './toast';

async function make(after?: Promise<unknown>): Promise<void> {
  useDesk.setState((s) => ({ loading: s.loading + 1 }));
  try {
    await after;
    const { SAMPLES } = await import('./samples');
    const { title, html } = SAMPLES[lang()];
    const name = `${title}.pdf`;
    if (useDesk.getState().files.some((f) => f.name === name)) return;
    const { htmlToPdf } = await import('@/services/dom2pdf');
    const bytes = await htmlToPdf(html, { paper: 'A4', landscape: false, margin: 20, font: 'times', size: 12, numbers: true, title }, { progress() {} });
    addBytes([{ name, bytes }]);
  } catch (e) {
    toastError(e);
  } finally {
    useDesk.setState((s) => ({ loading: s.loading - 1 }));
  }
}

let making: Promise<void> | undefined;
/** Положить образец на стол, если нужно, после чего-то ещё. Нажали дважды — он всё равно один. */
export const addSample = (after?: Promise<unknown>): Promise<void> => (making ??= make(after).finally(() => { making = undefined; }));
