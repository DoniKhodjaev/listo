/** Мелочи без тяжёлых библиотек: их берёт и движок, и экран */

export function sniffImage(b: Uint8Array): 'png' | 'jpg' | 'webp' | 'gif' | 'bmp' | 'tiff' | 'heic' | 'avif' | 'svg' | null {
  const a = String.fromCharCode(...b.subarray(0, 16));
  if (b[0] === 0x89 && a.startsWith('PNG', 1)) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (a.startsWith('RIFF') && a.slice(8, 12) === 'WEBP') return 'webp';
  if (a.startsWith('GIF8')) return 'gif';
  if (a.startsWith('BM')) return 'bmp';
  if (a.startsWith('II*\0') || a.startsWith('MM\0*')) return 'tiff';
  if (a.slice(4, 8) === 'ftyp') return /avif|avis/.test(a.slice(8, 12)) ? 'avif' : 'heic';
  const head = new TextDecoder().decode(b.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
  return null;
}

/** Режимы наложения из стандарта PDF. Те же 16 есть в CSS, поэтому превью совпадает с файлом. */
export const BLEND_MODES = {
  normal: 'Normal',
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  darken: 'Darken',
  lighten: 'Lighten',
  'color-dodge': 'ColorDodge',
  'color-burn': 'ColorBurn',
  'hard-light': 'HardLight',
  'soft-light': 'SoftLight',
  difference: 'Difference',
  exclusion: 'Exclusion',
  hue: 'Hue',
  saturation: 'Saturation',
  color: 'Color',
  luminosity: 'Luminosity',
} as const;

export type Blend = keyof typeof BLEND_MODES;
