import { UserError } from '@/core/env';
import { t } from '@/i18n';
import { desktop } from './desktop';

/** Шрифты, которые уже стоят на компьютере. Программа читает их папки, а Chrome и Edge дают список с разрешения человека. */

export interface SystemFont {
  family: string;
  read(): Promise<Uint8Array>;
}

interface Face { family: string; style: string; blob(): Promise<Blob> }
type Wide = { queryLocalFonts?(): Promise<Face[]> };

export const hasSystemFonts = () => !!desktop || !!(window as Wide).queryLocalFonts;

export async function systemFonts(): Promise<SystemFont[]> {
  if (desktop) return (await desktop.fonts()).map(({ family, file }) => ({ family, read: () => desktop!.readFile(file) }));
  const faces = await (window as Wide).queryLocalFonts!();
  // Отказ браузер отдаёт пустым списком
  if (!faces.length) throw new UserError(t('Браузер не показал шрифты. Разрешите сайту доступ к ним в настройках адреса и повторите.'));
  const plain = (f: Face) => /^(regular|normal|book|roman|обычный)$/i.test(f.style);
  const best = new Map<string, Face>();
  for (const f of faces) if (!best.has(f.family) || (plain(f) && !plain(best.get(f.family)!))) best.set(f.family, f);
  return [...best.values()].sort((a, b) => a.family.localeCompare(b.family)).map((f) => ({ family: f.family, read: async () => new Uint8Array(await (await f.blob()).arrayBuffer()) }));
}
