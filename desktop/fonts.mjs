import { open, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Где каждая система держит шрифты: общие и свои у человека */
const FOLDERS = {
  win32: () => [path.join(process.env.WINDIR ?? 'C:/Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft/Windows/Fonts')],
  darwin: () => ['/System/Library/Fonts', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts')],
  linux: () => ['/usr/share/fonts', '/usr/local/share/fonts', path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'fonts'), path.join(os.homedir(), '.fonts')],
};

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
        // У старых шрифтов macOS имя бывает только в её собственной кодировке
        const mac = platform === 1 && lang === 0;
        if ((platform !== 3 && !mac) || (id !== 4 && id !== 1)) continue;
        const score = mac ? (id === 4 ? -1 : -2) : (id === 4 ? 4 : 0) + (lang === 0x419 ? 2 : lang === 0x409 ? 1 : 0);
        if (best && best.score >= score) continue;
        const raw = Buffer.from(t.subarray(strings + at, strings + at + size));
        best = { score, text: mac ? raw.toString('latin1') : raw.swap16().toString('utf16le') };
      }
      return best?.text.trim() || null;
    }
    return null;
  } finally {
    await f.close();
  }
}

export async function systemFonts(folders = FOLDERS[process.platform]?.() ?? []) {
  const files = (await Promise.all(folders.map((d) => readdir(d, { recursive: true }).then((l) => l.map((n) => path.join(d, n)), () => [])))).flat().filter((f) => /\.(ttf|otf)$/i.test(f));
  const out = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < files.length) {
      const file = files[next++];
      const family = await nameOf(file).catch(() => null);
      // С точки начинаются служебные шрифты macOS
      if (family && !family.startsWith('.') && !out.has(family)) out.set(family, { family, file });
    }
  }));
  return [...out.values()].sort((a, b) => a.family.localeCompare(b.family));
}
