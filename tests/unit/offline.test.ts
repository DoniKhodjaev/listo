import fs from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

type File = [path: string, rev: string, size: number, group: string];
type Said = { offline: boolean; busy: boolean; full: boolean; done: number; total: number; rest: { office: number; nets: number }; office: boolean };

const SITE = 'https://example.com/listo/';
const kept = (list: File[]) => list.map(([path, rev]) => `${SITE}${path}?rev=${rev}`);
const main: File[] = Array.from({ length: 40 }, (_, i) => [`assets/${i}.js`, `r${i}`, 100 + i, '']);
const office: File[] = [['vendor/libreoffice/soffice.wasm.gz', 'w', 5000, 'office'], ['vendor/libreoffice/soffice.data.gz', 'd', 3000, 'office']];
const nets: File[] = [['vendor/ort/ort.wasm', 'o', 700, 'nets'], ['vendor/ocr/lines.onnx', 'l', 200, 'nets']];
const all = [...main, ...office, ...nets];
const weight = (list: File[]) => list.reduce((n, f) => n + f[2], 0);

/** sw.js без браузера: хранилище в памяти на room файлов, вместо сети список сломанных адресов */
function worker(list: File[], have: string[] = [], room = Infinity) {
  const box = new Set(have);
  const said: Said[] = [];
  const asked: string[] = [];
  const broken = new Set<string>();
  const count = { lists: 0 };
  const on: Record<string, (e: object) => void> = {};
  const source = fs.readFileSync('src/offline/sw.js', 'utf8').replace('/*FILES*/ []', JSON.stringify(list));
  vm.runInNewContext(source, {
    URL, Headers, Response, WebAssembly, Uint8Array, setTimeout,
    self: {
      location: new URL(`${SITE}sw.js`),
      addEventListener: (name: string, run: (e: object) => void) => { on[name] = run; },
      clients: { matchAll: async () => [{ postMessage: (s: Said) => said.push(s) }] },
    },
    caches: {
      open: async () => ({
        keys: async () => { count.lists++; return [...box].map((url) => ({ url })); },
        match: async (url: string) => (box.has(url) ? {} : undefined),
        put: async (url: string) => {
          if (box.size >= room) throw new DOMException('Quota exceeded.', 'QuotaExceededError');
          box.add(url);
        },
      }),
    },
    fetch: async (url: string) => { asked.push(url); return { status: broken.has(url) ? 500 : 200 }; },
  });
  const fill = async (what: 'main' | 'all' | 'office') => {
    let work: unknown;
    on.message({ data: { fill: what }, waitUntil: (p: unknown) => { work = p; } });
    await work;
    return said.at(-1)!;
  };
  return { fill, box, said, asked, broken, count };
}

describe('копия для работы без интернета', () => {
  it('докачивается целиком и по дороге говорит, сколько уже есть', async () => {
    const w = worker(all);
    expect(await w.fill('main')).toEqual({ offline: true, busy: false, full: false, done: weight(main), total: weight(main), rest: { office: 8000, nets: 900 }, office: false });
    expect([...w.box].sort()).toEqual(kept(main).sort());
    expect(w.said.map((s) => s.done)).toEqual(w.said.map((s) => s.done).sort((a, b) => a - b));
    // В начале, после каждого файла и в конце
    expect(w.said).toHaveLength(main.length + 2);
  });

  // Ради списка имён Safari читает с диска всё сохранённое целиком. Если просить его после каждого файла, выходят гигабайты
  it('список сохранённого спрашивает у браузера один раз', async () => {
    const w = worker(main);
    await w.fill('main');
    expect(w.count.lists).toBe(1);
  });

  it('когда всё уже лежит, ничего не качает и не перечитывает', async () => {
    const w = worker(all, kept(main));
    expect(await w.fill('main')).toMatchObject({ busy: false, done: weight(main), total: weight(main) });
    expect(w.asked).toEqual([]);
    expect(w.count.lists).toBe(1);
  });

  it('файл, который не скачался, не считает готовым и берёт в следующий раз', async () => {
    const w = worker(main);
    w.broken.add(`${SITE}assets/7.js`);
    expect(await w.fill('main')).toMatchObject({ busy: false, done: weight(main) - 107, total: weight(main) });
    w.broken.clear();
    w.asked.length = 0;
    expect(await w.fill('main')).toMatchObject({ done: weight(main) });
    expect(w.asked).toEqual([`${SITE}assets/7.js`]);
  });

  it('место кончилось: остальное не качает зря и говорит об этом, а когда место есть, докачивает', async () => {
    const w = worker(main, [], 10);
    expect(await w.fill('main')).toMatchObject({ busy: false, full: true });
    expect(w.box.size).toBe(10);
    // Десять легли, и ещё три просили одновременно
    expect(w.asked.length).toBeLessThanOrEqual(13);
    const again = worker(main, [...w.box]);
    expect(await again.fill('main')).toMatchObject({ full: false, done: weight(main) });
  });

  it('одну и ту же просьбу нескольких вкладок выполняет один раз', async () => {
    const w = worker(all);
    await Promise.all([w.fill('main'), w.fill('main'), w.fill('all'), w.fill('main'), w.fill('all')]);
    expect(w.asked).toHaveLength(all.length);
    // Две просьбы, main и all, и у каждой свой список сохранённого
    expect(w.count.lists).toBe(2);
    await w.fill('main');
    expect(w.count.lists).toBe(3);
  });

  it('LibreOffice и модели распознавания качает только по просьбе', async () => {
    const w = worker(all);
    await w.fill('main');
    expect([...w.box].sort()).toEqual(kept(main).sort());
    expect(await w.fill('all')).toMatchObject({ busy: false, rest: { office: 0, nets: 0 }, done: weight(main), total: weight(main) });
    expect([...w.box].sort()).toEqual(kept(all).sort());
  });

  it('говорит отдельно, чего ещё нет: модели могли прийти раньше, при первом распознавании', async () => {
    const w = worker(all, kept([...main, ...nets]));
    expect(await w.fill('main')).toMatchObject({ rest: { office: 8000, nets: 0 } });
  });

  it('модель для иероглифов по просьбе не качает и недостающей не считает: она придёт, если понадобится', async () => {
    const w = worker([...all, ['vendor/ocr/han.onnx', 'h', 9000, 'han']]);
    expect(await w.fill('all')).toMatchObject({ rest: { office: 0, nets: 0 }, done: weight(main), total: weight(main) });
    expect([...w.box].sort()).toEqual(kept(all).sort());
  });

  it('страницу прежней версии понимает: она просит office и ждёт ответа да или нет', async () => {
    const w = worker(all, kept(main));
    expect(await w.fill('main')).toMatchObject({ office: false });
    expect(await w.fill('office')).toMatchObject({ office: true });
  });
});

describe('просьба докачать файлы', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  /** Открытая страница, у которой работник уже есть. asked — кого она просила. */
  const open = async (connection = {}) => {
    vi.useFakeTimers();
    vi.stubEnv('PROD', true);
    const asked: string[] = [];
    const worker = (name: string) => ({ postMessage: () => { asked.push(name); } });
    const site = Object.assign(new EventTarget(), { controller: worker('прежний'), register: async () => ({ active: worker('прежний') }) });
    vi.stubGlobal('navigator', { serviceWorker: site, connection });
    vi.stubGlobal('addEventListener', () => {});
    vi.stubGlobal('crossOriginIsolated', true);
    const { startOffline } = await import('@/app/offline');
    await startOffline(Promise.resolve());
    const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const change = () => {
      site.controller = worker('новый');
      site.dispatchEvent(new Event('controllerchange'));
    };
    return { asked, wait, change };
  };

  it('доходит и до новой версии работника, которая сменила прежнюю позже', async () => {
    const { asked, wait, change } = await open();
    await wait(3000);
    expect(asked).toEqual(['прежний']);
    await wait(20_000);
    change();
    await wait(3000);
    expect(asked).toEqual(['прежний', 'новый']);
  });

  it('если работник сменился сразу, просит один раз', async () => {
    const { asked, wait, change } = await open();
    await wait(1000);
    change();
    await wait(10_000);
    expect(asked).toEqual(['новый']);
  });

  it('когда человек бережёт трафик, сама ничего не качает', async () => {
    const { asked, wait, change } = await open({ saveData: true });
    await wait(5000);
    change();
    await wait(5000);
    expect(asked).toEqual([]);
  });
});
