import type { CSSProperties } from 'react';
import { family, layLines, startsPara, stretchGap } from '@/core/fonts';
import type { TextObj } from '@/core/ops/bake';
import { customCss, loadFont } from '@/app/custom-fonts';
import { useLibrary } from '@/app/library';
import { t } from '@/i18n';
import { usePdfFonts } from '@/ui/pdf-fonts';
import { sizeFrom } from './geometry';

type Look = Pick<TextObj, 'font' | 'bold' | 'italic'>;

export const cssFamily = (font: string) => (font.startsWith('custom:') ? customCss(font.slice(7)) : family(font).css);

/** Кернинг и лигатуры выключены: в PDF буквы встают по своей ширине, и на экране должно быть так же */
export const fontStyle = (o: Look): CSSProperties => ({
  fontFamily: `'${cssFamily(o.font)}', 'PDF Sans', sans-serif`, fontWeight: o.bold ? 700 : 400, fontStyle: o.italic ? 'italic' : 'normal',
  fontKerning: 'none', fontVariantLigatures: 'none', textRendering: 'geometricPrecision',
});

const BASE = 200;
const cssFont = (o: Look) => `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${BASE}px '${cssFamily(o.font)}', 'PDF Sans', sans-serif`;

/** Пока шрифт не загружен, браузер меряет чужим: строки разбились бы не там */
export async function readyFont(o: Look): Promise<void> {
  usePdfFonts();
  if (o.font.startsWith('custom:')) {
    const a = useLibrary.getState().list.find((x) => `custom:${x.id}` === o.font);
    if (a) await loadFont(a).catch(() => {});
  } else await document.fonts.load(cssFont(o), t('Аа')).catch(() => {});
}

let ctx: CanvasRenderingContext2D | null = null;

export function measurer(o: Look & { size: number }): (s: string) => number {
  ctx ??= document.createElement('canvas').getContext('2d')!;
  const c = ctx;
  const font = cssFont(o);
  return (s) => {
    if (c.font !== font) c.font = font;
    c.fontKerning = 'none';
    c.textRendering = 'geometricPrecision';
    return (c.measureText(s).width * o.size) / BASE;
  };
}

/** Разложить текст по строкам и подогнать высоту рамки (а пока её не тянули — и ширину) */
export function fit(o: TextObj, room = Infinity): TextObj {
  const measure = measurer(o);
  const pad = (o.pad ?? 0) * 2;
  const lines = layLines(o.text, o.auto ? Math.max(o.size * 2, room - pad) : o.w - pad, measure, o.indent);
  const w = o.auto ? Math.max(o.size * 0.5, ...lines.map((l) => measure(l.trimEnd()))) + pad : o.w;
  const h = lines.length * o.size * o.leading + pad;
  return { ...o, lines, ...sizeFrom(o, w, h, o.align === 'center' ? 0.5 : o.align === 'right' ? 1 : 0, 0) };
}

/** Прибавка к пробелам в каждой строке при выравнивании по ширине */
export function gaps(o: TextObj): number[] {
  if (o.align !== 'justify' || !o.lines) return [];
  const measure = measurer(o);
  const inner = o.w - (o.pad ?? 0) * 2;
  const { lines } = o;
  return lines.map((l, i) => stretchGap(l, inner - (startsPara(lines, i) ? o.indent ?? 0 : 0), measure(l.replace(/\n$/, ''))));
}
