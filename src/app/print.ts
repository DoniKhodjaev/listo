import type { PdfFile } from '@/core/env';
import { t } from '@/i18n';
import { View } from '@/worker/views';
import { apple, touch } from '@/ui/system';
import { desktop } from './desktop';
import { runJob } from './jobs';
import { canShare, shareFiles } from './save';

/**
 * Печать. В приложении документ уходит на принтер как есть. Браузер не даёт показать PDF
 * внутри страницы, поэтому там печатаем снимки листов в хорошем качестве.
 * На iPhone и iPad «Напечатать» есть в меню «Поделиться»: на принтер уходит сам документ.
 */
export async function printPdf(file: PdfFile): Promise<void> {
  if (desktop) return desktop.print(file.name, file.bytes);
  const out = { name: file.name, bytes: file.bytes, mime: 'application/pdf' };
  if (apple && touch && canShare([out])) return shareFiles([out]);
  await runJob(t`Печать: ${file.name}`, '', async (c) => {
    const view = await View.open(file);
    const frame = document.createElement('iframe');
    const urls: string[] = [];
    const clean = () => {
      frame.remove();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
    try {
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
      document.body.append(frame);
      const d = frame.contentDocument!;
      d.title = file.name;
      const sizes = [...new Set(view.pages.map((p) => `${Math.round(p.width)}pt ${Math.round(p.height)}pt`))];
      const css = d.createElement('style');
      // Листы разного формата печатаются каждый на своей бумаге
      css.textContent = `html,body{margin:0}img{display:block;width:100%;height:100%;break-inside:avoid;break-after:page}img:last-child{break-after:auto}${sizes.map((s, i) => `@page s${i}{size:${s};margin:0}.s${i}{page:s${i};width:${s.split(' ')[0]};height:${s.split(' ')[1]}}`).join('')}`;
      d.head.append(css);
      const dpi = view.pages.length > 40 ? 150 : 220;
      for (const [i, p] of view.pages.entries()) {
        c.signal.throwIfAborted();
        c.progress(i / view.pages.length, t`Лист ${i + 1} из ${view.pages.length}`);
        const bmp = await view.render(i, Math.min(dpi / 72, 5000 / Math.max(p.width, p.height)), {}, 1, c.signal);
        const canvas = new OffscreenCanvas(bmp.width, bmp.height);
        canvas.getContext('bitmaprenderer')!.transferFromImageBitmap(bmp);
        const url = URL.createObjectURL(await canvas.convertToBlob({ type: 'image/png' }));
        urls.push(url);
        const img = d.createElement('img');
        img.className = `s${sizes.indexOf(`${Math.round(p.width)}pt ${Math.round(p.height)}pt`)}`;
        img.src = url;
        d.body.append(img);
        await img.decode();
      }
      frame.contentWindow!.addEventListener('afterprint', () => setTimeout(clean, 1000));
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
    } catch (e) {
      clean();
      throw e;
    } finally {
      view.close();
    }
  });
}
