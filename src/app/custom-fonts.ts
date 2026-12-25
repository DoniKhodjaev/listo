import { useEffect, useState } from 'react';
import { ASCENT, DESCENT } from '@/core/fonts';
import type { Asset } from './db';
import { useLibrary } from './library';

/** Свои шрифты из библиотеки: на экране и в файле рисует один и тот же файл */
export const customCss = (id: string) => `ottisk-${id}`;

const loaded = new Map<string, Promise<unknown>>();

export function loadFont(a: Asset): Promise<unknown> {
  let p = loaded.get(a.id);
  if (!p) {
    const face = new FontFace(customCss(a.id), a.bytes as BufferSource, { ascentOverride: `${ASCENT * 100}%`, descentOverride: `${DESCENT * 100}%`, lineGapOverride: '0%' });
    p = face.load().then((f) => document.fonts.add(f));
    loaded.set(a.id, p);
    p.catch(() => loaded.delete(a.id));
  }
  return p;
}

/** Шрифты библиотеки, готовые к показу */
export function useCustomFonts(): Asset[] {
  const list = useLibrary((s) => s.list);
  const [ready, set] = useState<Asset[]>([]);
  useEffect(() => {
    let live = true;
    const fonts = list.filter((a) => a.type === 'font');
    void Promise.allSettled(fonts.map(loadFont)).then((r) => live && set(fonts.filter((_, i) => r[i].status === 'fulfilled')));
    return () => { live = false; };
  }, [list]);
  return ready;
}

/** Имя шрифта из самого файла: по нему человек его и узнаёт */
export function fontName(b: Uint8Array): string | null {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  try {
    if (!/^(\0\x01\0\0|OTTO|true)$/.test(tag(0))) return null;
    for (let i = 0; i < d.getUint16(4); i++) {
      const rec = 12 + i * 16;
      if (tag(rec) !== 'name') continue;
      const base = d.getUint32(rec + 8);
      const strings = base + d.getUint16(base + 4);
      let best = '';
      for (let k = 0; k < d.getUint16(base + 2); k++) {
        const r = base + 6 + k * 12;
        if (d.getUint16(r + 6) !== 4 || d.getUint16(r) !== 3) continue;
        const from = strings + d.getUint16(r + 10);
        const text = new TextDecoder('utf-16be').decode(b.subarray(from, from + d.getUint16(r + 8)));
        if (!best || d.getUint16(r + 4) === 0x419) best = text;
      }
      return best || null;
    }
  } catch {
    /* файл обрезан */
  }
  return null;
}
