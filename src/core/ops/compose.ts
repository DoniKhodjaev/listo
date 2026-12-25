import { degrees } from '@cantoo/pdf-lib';
import { t } from '@/i18n';
import { UserError, type OutFile, type PdfFile } from '../env';
import { flawed, geometry, loadPdf, savePdf } from '../doc';
import { dropFiles, settle } from '../carry';
import { mapOutline, readOutline, writeOutline, type OutlineNode } from '../outline';
import { baseName } from '../pages';
import { gather, pageCount, pdfOut, plain, type Part } from './organize';

export interface PlanPage {
  /** Номер файла в списке; нет — пустой лист */
  file?: number;
  page?: number;
  /** Довернуть по часовой стрелке */
  turn?: number;
  /** Размер пустого листа, пункты */
  size?: [number, number];
}

/**
 * Собрать документ из страниц разных файлов в любом порядке: этим пользуется доска «Страницы».
 * fresh — это новый документ, а не прежний с переставленными листами: вложения исходников ему не нужны.
 */
export async function compose(files: PdfFile[], o: { name: string; pages: PlanPage[]; fresh?: boolean }): Promise<OutFile[]> {
  if (!o.pages.length) throw new UserError(t`В «${o.name}» не осталось ни одной страницы`);
  const real = o.pages.filter((p) => p.file !== undefined);
  if (!real.length) throw new UserError(t`В «${o.name}» только пустые листы. Добавьте хотя бы одну страницу из файла.`);
  const used = [...new Set(real.map((p) => p.file!))];
  const bytes = new Map<number, Uint8Array>();
  const outline: OutlineNode[] = [];
  for (const i of used) {
    const src = await plain(files[i]);
    const doc = await loadPdf({ name: files[i].name, bytes: src });
    // Закладки каждого файла переезжают вслед за своими страницами
    const where = new Map<number, number>();
    o.pages.forEach((p, at) => {
      if (p.file === i && !where.has(p.page!)) where.set(p.page!, at);
    });
    outline.push(...prune(mapOutline(readOutline(doc), (p) => where.get(p) ?? -1)));
    bytes.set(i, used.length > 1 || flawed(doc) ? await settle(doc, src, i === used[0] ? null : real.find((p) => p.file === i)!.page!) : src);
  }

  const parts: Part[] = [];
  for (const p of real) {
    const b = bytes.get(p.file!)!;
    const last = parts.at(-1);
    if (last?.bytes === b) last.pages.push(p.page!);
    else parts.push({ bytes: b, pages: [p.page!] });
  }
  const { doc } = await gather(parts, used.length);
  if (o.fresh) dropFiles(doc);
  real.forEach((p, i) => {
    if (!p.turn) return;
    const page = doc.getPage(i);
    page.setRotation(degrees((((page.getRotation().angle + p.turn) % 360) + 360) % 360));
  });
  o.pages.forEach((p, i) => {
    if (p.file !== undefined) return;
    // Размер берём у листа перед пустым
    const near = geometry(doc.getPage(Math.max(0, i - 1)));
    doc.insertPage(i, p.size ?? [near.vw, near.vh]);
  });
  writeOutline(doc, outline.sort((a, b) => a.page - b.page));
  return [pdfOut(o.name, await savePdf(doc))];
}

/** Закладка на пропавшую страницу исчезает, а её вложенные поднимаются на уровень выше */
function prune(nodes: OutlineNode[]): OutlineNode[] {
  return nodes.flatMap((n) => {
    const children = prune(n.children);
    return n.page < 0 ? children : [{ ...n, children }];
  });
}

/** Двусторонний скан: лицевые страницы из одного файла, оборотные из другого */
export async function interleave(files: PdfFile[], o: { reverseSecond: boolean; name?: string }): Promise<OutFile[]> {
  if (files.length < 2) throw new UserError(t('Нужно два файла: например, лицевые и оборотные стороны'));
  const counts = await Promise.all(files.map(pageCount));
  const pages: PlanPage[] = [];
  for (let k = 0; k < Math.max(...counts); k++) {
    counts.forEach((n, file) => {
      if (k < n) pages.push({ file, page: file > 0 && o.reverseSecond ? n - 1 - k : k });
    });
  }
  return compose(files, { name: o.name || t`${baseName(files[0].name)} (по очереди).pdf`, pages });
}
