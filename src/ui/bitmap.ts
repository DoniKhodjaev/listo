/**
 * Адрес картинки для показа. Телефон под нагрузкой иногда отдаёт вместо неё пустоту: спрашиваем ещё раз,
 * а не вышло и тогда — отвечаем ошибкой, чтобы никто не показал битую картинку.
 */
export async function bitmapUrl(bmp: ImageBitmap, { size, type = 'image/webp' }: { size?: [width: number, height: number]; type?: string } = {}): Promise<string> {
  const c = document.createElement('canvas');
  [c.width, c.height] = size ?? [bmp.width, bmp.height];
  if (size) {
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
  } else c.getContext('bitmaprenderer')!.transferFromImageBitmap(bmp);
  for (let left = 2; ; left--) {
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, type, 0.86));
    if (blob?.size) return URL.createObjectURL(blob);
    if (!left) throw new Error('toBlob');
    await new Promise((ok) => setTimeout(ok, 250));
  }
}
