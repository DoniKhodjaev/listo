import { create } from 'zustand';
import { t } from '@/i18n';
import { quietly, stay, uid, type Asset } from './db';
import { hear, tell } from './tabs';

/** Библиотека: подписи, печати, вырезки, свои шрифты и сертификаты. Живёт только на этом компьютере. */
export const useLibrary = create<{ list: Asset[]; ready: boolean }>()(() => ({ list: [], ready: false }));

export async function restoreLibrary(): Promise<void> {
  const list = (await quietly((d) => d.getAll('assets'))) ?? [];
  useLibrary.setState({ list: list.sort((a, b) => b.added - a.added), ready: true });
}

export function saveAsset(a: Omit<Asset, 'id' | 'added'> & { id?: string }): Asset {
  const full: Asset = { ...a, id: a.id ?? uid(), added: Date.now() };
  useLibrary.setState((s) => ({ list: [full, ...s.list.filter((x) => x.id !== full.id)] }));
  void quietly((d) => d.put('assets', full)).then(() => tell('assets'));
  stay();
  urls.delete(full.id);
  return full;
}

export function renameAsset(id: string, name: string): void {
  useLibrary.setState((s) => ({ list: s.list.map((x) => (x.id === id ? { ...x, name } : x)) }));
  const a = useLibrary.getState().list.find((x) => x.id === id);
  if (a) void quietly((d) => d.put('assets', a)).then(() => tell('assets'));
}

export function removeAsset(id: string): Asset | undefined {
  const a = useLibrary.getState().list.find((x) => x.id === id);
  useLibrary.setState((s) => ({ list: s.list.filter((x) => x.id !== id) }));
  void quietly((d) => d.delete('assets', id)).then(() => tell('assets'));
  return a;
}

hear('assets', () => { urls.clear(); return restoreLibrary(); });

/* ---------- Как вырезка выглядит на экране ---------- */

const urls = new Map<string, Promise<string>>();

/** Адрес картинки для показа. PDF-вырезки рисуем движком с запасом по чёткости. */
export function assetUrl(a: { id: string; bytes: Uint8Array; mime: string }): Promise<string> {
  let u = urls.get(a.id);
  if (!u) {
    u = draw(a);
    urls.set(a.id, u);
    u.catch(() => urls.delete(a.id));
  }
  return u;
}

async function draw(a: { bytes: Uint8Array; mime: string }): Promise<string> {
  if (a.mime !== 'application/pdf') return URL.createObjectURL(new Blob([a.bytes as BlobPart], { type: a.mime }));
  const { View } = await import('@/worker/views');
  const v = await View.open({ name: t('вырезка.pdf'), bytes: a.bytes });
  try {
    const p = v.pages[0];
    const bmp = await v.render(0, Math.min(6, 1400 / Math.max(p.width, p.height)), { transparent: true }, 4);
    const c = document.createElement('canvas');
    [c.width, c.height] = [bmp.width, bmp.height];
    c.getContext('bitmaprenderer')!.transferFromImageBitmap(bmp);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    return URL.createObjectURL(blob ?? new Blob());
  } finally {
    v.close();
  }
}
