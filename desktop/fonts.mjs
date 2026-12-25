import { open, readdir } from 'node:fs/promises';
import path from 'node:path';

/** Имя шрифта из таблицы name: сначала полное («Arial Bold»), русское в приоритете */
async function nameOf(file) {
  const f = await open(file, 'r');
  try {
    const read = async (at, size) => {
      const b = Buffer.alloc(size);
      const { bytesRead } = await f.read(b, 0, size, at);
      return b.subarray(0, bytesRead);
    };
    const head = await read(0, 12);
    if (![0x00010000, 0x4f54544f, 0x74727565].includes(head.readUInt32BE(0))) return null;
    const count = head.readUInt16BE(4);
    const dir = await read(12, count * 16);
    for (let i = 0; i < count; i++) {
      if (dir.toString('latin1', i * 16, i * 16 + 4) !== 'name') continue;
      const t = await read(dir.readUInt32BE(i * 16 + 8), dir.readUInt32BE(i * 16 + 12));
      const strings = t.readUInt16BE(4);
      let best = null;
      for (let k = 0; k < t.readUInt16BE(2); k++) {
        const o = 6 + k * 12;
        const [platform, , lang, id, size, at] = [0, 2, 4, 6, 8, 10].map((d) => t.readUInt16BE(o + d));
        if (platform !== 3 || (id !== 4 && id !== 1)) continue;
        const score = (id === 4 ? 4 : 0) + (lang === 0x419 ? 2 : lang === 0x409 ? 1 : 0);
        if (best && best.score >= score) continue;
        best = { score, text: Buffer.from(t.subarray(strings + at, strings + at + size)).swap16().toString('utf16le') };
      }
      return best?.text.trim() || null;
    }
    return null;
  } finally {
    await f.close();
  }
}

export async function systemFonts() {
  const folders = [path.join(process.env.WINDIR ?? 'C:/Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft/Windows/Fonts')];
  const files = (await Promise.all(folders.map((d) => readdir(d).then((l) => l.map((n) => path.join(d, n)), () => [])))).flat().filter((f) => /\.(ttf|otf)$/i.test(f));
  const out = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < files.length) {
      const file = files[next++];
      const family = await nameOf(file).catch(() => null);
      if (family && !out.has(family)) out.set(family, { family, file });
    }
  }));
  return [...out.values()].sort((a, b) => a.family.localeCompare(b.family));
}
