import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { jpegInfo, pngDpi } from '@/core/picture';
// @ts-expect-error модуль главного процесса без типов
import { browse } from '../../desktop/mdns.mjs';
// @ts-expect-error модуль главного процесса без типов
import { abilities, look, order, scan } from '../../desktop/escl.mjs';
// @ts-expect-error модуль главного процесса без типов
import { devices, Sane, skills } from '../../desktop/sane.mjs';
// @ts-expect-error модуль главного процесса без типов
import { Scanners, withDpi } from '../../desktop/scan.mjs';
// @ts-expect-error модуль главного процесса без типов
import { Wia } from '../../desktop/wia.mjs';
// @ts-expect-error сборка помощника без типов
import { canCompile, compile } from '../../desktop/win/build.mjs';
// @ts-expect-error модуль главного процесса без типов
import { speak } from '../../desktop/words.mjs';
import { describe as caps, makeCrowd, makeScanner, profile, size, type FakeScanner, type Found, type Habits } from '../scanner';

type Service = { kind: string; name: string; address: string; port: number; txt: Record<string, string> };
interface Source { id: string; width: number; height: number; dpi: number[]; side: string; ext: boolean }
interface Device { name: string; base: string; sources: Source[] }
type Want = { source: string; color: string; dpi: number; width: number; height: number };

/** Не настоящий снимок, но с началом, концом и своим номером внутри */
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 0, n, ...new Array(200).fill(n), 0xff, 0xd9]);
const number = (b: Uint8Array) => b[7];

speak('ru');
const open: { close(): unknown }[] = [];
afterEach(async () => { for (const x of open.splice(0)) await x.close(); });
const scanner = async (h?: Habits): Promise<FakeScanner> => {
  const s = await makeScanner({ glass: jpeg(1), ...h });
  open.push(s);
  return s;
};

describe('поиск сканеров в сети', () => {
  const crowd = async (list: Found[], o?: Parameters<typeof makeCrowd>[1]) => {
    const c = await makeCrowd(list, o);
    open.push(c);
    return c;
  };
  const find = (c: { address: string; port: number }, on?: (s: Service) => void): Promise<Service[]> => browse(['_uscan._tcp', '_uscans._tcp'], { ms: 500, crowd: c, from: ['127.0.0.1'], on });
  const kitchen: Found = { label: 'HP LaserJet MFP M28w (3A2B.1C)', port: 8080, txt: { ty: 'HP LaserJet MFP M28w', rs: 'eSCL', uuid: 'abc', note: 'Кухня' } };

  it('узнаёт имя, адрес, порт и пометки', async () => {
    expect(await find(await crowd([kitchen]))).toEqual([{ kind: '_uscan._tcp', name: 'HP LaserJet MFP M28w (3A2B.1C)', address: '127.0.0.1', port: 8080, txt: { txtvers: '1', ty: 'HP LaserJet MFP M28w', rs: 'eSCL', uuid: 'abc', note: 'Кухня' } }]);
  });

  it('переспрашивает адрес и порт, если сканер назвал только имя', async () => {
    expect((await find(await crowd([kitchen], { brief: true }))).map((s) => s.port)).toEqual([8080]);
  });

  it('каждый сканер называет один раз и сразу, не дожидаясь конца поиска', async () => {
    const c = await crowd([kitchen, { label: 'Canon', port: 443, kind: '_uscans._tcp', host: 'canon' }]);
    const seen: string[] = [];
    let first = 0;
    const from = Date.now();
    await find(c, (s) => { first ||= Date.now() - from; seen.push(s.name); });
    expect(seen.sort()).toEqual(['Canon', 'HP LaserJet MFP M28w (3A2B.1C)']);
    expect(first).toBeLessThan(400);
    // Пакет по сети может потеряться, поэтому спрашиваем не один раз
    expect(c.heard).toBeGreaterThan(1);
  });

  it('чужой мусор в сети поиску не мешает', async () => {
    expect((await find(await crowd([kitchen], { junk: true }))).length).toBe(1);
  });

  it('в пустой сети просто никого не находит', async () => {
    expect(await find(await crowd([]))).toEqual([]);
  });
});

describe('что умеет сканер', () => {
  it('стекло, лоток и две стороны: размеры в миллиметрах, разрешения из списка', () => {
    const d: Device = abilities(caps({ glass: jpeg(1), tray: [], duplex: true }));
    expect(d.name).toBe('Проба & Ко MFP-7');
    expect(d.sources.map((s) => s.id)).toEqual(['glass', 'tray', 'both']);
    expect([d.sources[0].width, d.sources[0].height]).toEqual([215.9, 297]);
    expect([d.sources[1].width, d.sources[1].height]).toEqual([215.9, 355.6]);
    expect(d.sources[0].dpi).toEqual([200, 300, 600]);
    expect(d.sources[0].ext).toBe(true);
  });

  it('разрешения границами: предлагаем привычные, которые в них помещаются', () => {
    const range = '<scan:ResolutionRange><scan:XResolutionRange><scan:Min>100</scan:Min><scan:Max>400</scan:Max><scan:Normal>300</scan:Normal><scan:Step>1</scan:Step></scan:XResolutionRange></scan:ResolutionRange>';
    const d: Device = abilities(`<a:ScannerCapabilities><b:MakeAndModel>X</b:MakeAndModel><a:Platen><a:PlatenInputCaps>${profile(size(2550, 3508), range)}</a:PlatenInputCaps></a:Platen></a:ScannerCapabilities>`);
    expect(d.sources[0].dpi).toEqual([150, 200, 300]);
  });

  it('другие разрешения, чем обычно, тоже годятся', () => {
    const odd = '<scan:DiscreteResolutions><scan:DiscreteResolution><scan:XResolution>240</scan:XResolution><scan:YResolution>240</scan:YResolution></scan:DiscreteResolution></scan:DiscreteResolutions>';
    expect(abilities(`<ScannerCapabilities><Platen><PlatenInputCaps>${profile(size(2550, 3508), odd)}</PlatenInputCaps></Platen></ScannerCapabilities>`).sources[0].dpi).toEqual([240]);
  });

  it('сканер из одного лотка и лоток, который ставит лист посередине', () => {
    const d: Device = abilities(caps({ glass: null, tray: [], more: '<scan:Justification><pwg:XImagePosition>Center</pwg:XImagePosition><pwg:YImagePosition>Top</pwg:YImagePosition></scan:Justification>' }));
    expect(d.sources.map((s) => [s.id, s.side])).toEqual([['tray', 'Center']]);
  });

  it('страница роутера вместо сканера: сканера по этому адресу нет', () => {
    expect(() => abilities('<!doctype html><html><body>Вход</body></html>')).toThrow();
    expect(() => abilities('')).toThrow();
  });
});

describe('задание сканеру', () => {
  const at = (more: Partial<Source> = {}): Source => ({ id: 'glass', width: 215.9, height: 297, dpi: [300], side: 'Left', ext: false, ...more });
  const want: Want = { source: 'glass', color: 'color', dpi: 300, width: 210, height: 297 };
  const field = (xml: string, name: string) => new RegExp(`<\\w+:${name}>([^<]*)<`).exec(xml)?.[1];

  it('лист A4 со стекла в цвете', () => {
    const x = order(at(), want);
    expect(['InputSource', 'ColorMode', 'XResolution', 'YResolution', 'Width', 'Height', 'XOffset', 'YOffset', 'DocumentFormat', 'DocumentFormatExt', 'Duplex'].map((n) => field(x, n)))
      .toEqual(['Platen', 'RGB24', '300', '300', '2480', '3508', '0', '0', 'image/jpeg', undefined, undefined]);
  });

  it('из лотка с двух сторон в серых тонах; лист больше сканера обрезаем по нему', () => {
    const x = order(at({ id: 'both', ext: true }), { ...want, source: 'both', color: 'gray', dpi: 200, width: 297, height: 420 });
    expect(['InputSource', 'ColorMode', 'XResolution', 'Width', 'Height', 'DocumentFormatExt', 'Duplex'].map((n) => field(x, n))).toEqual(['Feeder', 'Grayscale8', '200', '2550', '3508', 'image/jpeg', 'true']);
    expect(field(order(at({ id: 'tray' }), want), 'Duplex')).toBe('false');
  });

  it('вся поверхность и лист посередине лотка', () => {
    expect(field(order(at(), { ...want, width: 0, height: 0 }), 'Width')).toBe('2550');
    expect(field(order(at({ id: 'tray', side: 'Center' }), want), 'XOffset')).toBe('35');
    expect(field(order(at({ id: 'tray', side: 'Right' }), want), 'XOffset')).toBe('70');
  });
});

describe('страницы со сканера', () => {
  const run = async (s: FakeScanner, o: Partial<Want> = {}, signal?: AbortSignal) => {
    const pages: Uint8Array[] = [];
    const device: Device = await look(`http://${s.at}/eSCL`);
    const work = scan(device, { source: 'glass', color: 'color', dpi: 300, width: 210, height: 297, ...o }, { page: (b: Uint8Array) => pages.push(b), pause: 5, signal });
    return { pages, work: work as Promise<void> };
  };

  it('со стекла приходит одна страница, и задание закрыто', async () => {
    const s = await scanner();
    const { pages, work } = await run(s);
    await work;
    expect(pages.map(number)).toEqual([1]);
    expect(Buffer.from(pages[0]).equals(Buffer.from(jpeg(1)))).toBe(true);
    expect(s.log.at(-1)).toBe('DELETE /eSCL/ScanJobs/job');
  });

  it('из лотка приходят все листы по порядку', async () => {
    const s = await scanner({ tray: [jpeg(1), jpeg(2), jpeg(3)] });
    const { pages, work } = await run(s, { source: 'tray' });
    await work;
    expect(pages.map(number)).toEqual([1, 2, 3]);
  });

  it('сканер прогревается, печатает чужое и не сразу отдаёт страницу: ждём', async () => {
    const s = await scanner({ busy: 2, slow: 4, end: 410, tray: [jpeg(5), jpeg(6)] });
    const { pages, work } = await run(s, { source: 'tray' });
    await work;
    expect(pages.map(number)).toEqual([5, 6]);
  });

  it('адрес задания с чужим именем: идём к тому же сканеру', async () => {
    const { pages, work } = await run(await scanner({ lost: true }));
    await work;
    expect(pages.length).toBe(1);
  });

  it('в лотке пусто: говорим об этом', async () => {
    const { work } = await run(await scanner({ tray: [] }), { source: 'tray' });
    await expect(work).rejects.toThrow('В лотке нет листов');
  });

  it('бумагу зажевало на третьем листе: два снятых остались', async () => {
    const { pages, work } = await run(await scanner({ tray: [jpeg(1), jpeg(2), jpeg(3)], jam: 2 }), { source: 'tray' });
    await expect(work).rejects.toThrow('Бумага застряла');
    expect(pages.map(number)).toEqual([1, 2]);
  });

  it('сканер так и не освободился', async () => {
    const { work } = await run(await scanner({ busy: 1000 }));
    await expect(work).rejects.toThrow('Сканер занят');
  });

  it('остановили на полпути: работа прервана, а задание снято', async () => {
    const s = await scanner({ mute: true });
    const stop = new AbortController();
    const { pages, work } = await run(s, {}, stop.signal);
    setTimeout(() => stop.abort(), 80);
    await expect(work).rejects.toThrow(expect.objectContaining({ name: 'AbortError' }));
    expect(pages).toEqual([]);
    await expect.poll(() => s.log.at(-1)).toBe('DELETE /eSCL/ScanJobs/job');
  });

  it('по адресу никого нет или там не сканер', async () => {
    const s = await scanner();
    await expect(look(`http://${s.at}/router`)).rejects.toThrow('сканера нет');
    await s.close();
    await expect(look(`http://${s.at}/eSCL`)).rejects.toThrow('Сканер не отвечает');
  });

  it('Epson ждёт в заголовке порт, а старые HP — имя localhost', async () => {
    const epson = await scanner({ name: 'EPSON ET-2850 Series' });
    await (await run(epson)).work;
    expect(new Set(epson.hosts)).toEqual(new Set([epson.at]));
    const hp = await scanner({ name: 'HP LaserJet MFP M630' });
    await (await run(hp)).work;
    expect(hp.hosts[hp.log.indexOf('POST /eSCL/ScanJobs')]).toBe('localhost');
  });
});

describe.runIf(canCompile)('сканер с драйвером Windows', () => {
  let dir = '';
  let exe = '';
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'сканер проверка '));
    exe = path.join(dir, 'ListoScan.exe');
    compile(exe, 'Проверка', ['desktop/win/Scan.cs', 'tests/setup/FakeDevices.cs'], ['Microsoft.CSharp', 'System.Core', 'System.Drawing']);
  }, 60_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const ID = '{6BDD1FC6}\\0001';
  let turn = 0;
  const run = async (nature: string, o: Partial<Want> = {}) => {
    const log = path.join(dir, `log${turn++}.txt`);
    const wia = new Wia(exe, { ...process.env, LISTO_FAKE: nature, LISTO_FAKE_LOG: log });
    const pages: Uint8Array[] = [];
    let error = '';
    await wia.scan(ID, { source: 'glass', color: 'color', dpi: 150, width: 210, height: 297, ...o }, { page: (b: Uint8Array) => pages.push(b) }).catch((e: Error) => { error = e.message; });
    return { pages, error, asked: (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').map((l) => l.split(' ').map(Number)) };
  };

  it('находит сканеры, а камеры пропускает', async () => {
    expect(await new Wia(exe, process.env).find()).toEqual([{ id: ID, name: 'Проба ScanJet 3000 USB' }]);
    expect(await new Wia(path.join(dir, 'нет такого.exe'), process.env).find()).toEqual([]);
  });

  it('узнаёт, откуда он берёт листы и с каким разрешением', async () => {
    const can = (nature: string) => new Wia(exe, { ...process.env, LISTO_FAKE: nature }).look(ID);
    expect(await can('')).toEqual({ sources: [{ id: 'glass', width: 215.9, height: 296.9, dpi: [150, 200, 300, 600] }] });
    expect((await can('tray=1 duplex list')).sources).toEqual([
      { id: 'glass', width: 215.9, height: 296.9, dpi: [300] }, { id: 'tray', width: 215.9, height: 355.6, dpi: [300] }, { id: 'both', width: 215.9, height: 355.6, dpi: [300] },
    ]);
    await expect(new Wia(exe, process.env).look('другой')).rejects.toThrow('Сканер не отвечает');
  });

  it('снимает лист A4 со стекла: размер и разрешение верные', async () => {
    const { pages, error, asked } = await run('');
    expect(error).toBe('');
    expect(asked).toEqual([[2, 1, 1, 150, 150, 0, 0, 1240, 1754]]);
    expect(pages.map((p) => jpegInfo(p))).toMatchObject([{ width: 1240, height: 1754, dpi: 150, torn: false }]);
  });

  it('из лотка снимает всё, что лежит, и ставит лист посередине', async () => {
    const { pages, error, asked } = await run('tray=3 center warm=2', { source: 'tray', color: 'gray' });
    expect(error).toBe('');
    expect(pages.length).toBe(3);
    expect(asked).toEqual(new Array(3).fill([1, 1, 2, 150, 150, 17, 0, 1240, 1754]));
  });

  it('с двух сторон: по одной странице или сразу парой, как привык драйвер', async () => {
    const one = await run('tray=2 duplex', { source: 'both' });
    expect([one.error, one.pages.length, one.asked[0].slice(0, 2)]).toEqual(['', 4, [5, 1]]);
    const two = await run('tray=2 duplex pairs', { source: 'both' });
    expect([two.error, two.pages.length, two.asked.length, two.asked[0].slice(0, 2)]).toEqual(['', 4, 2, [5, 2]]);
    // Порядок страниц не перепутан: полос на каждой столько, какая она по счёту
    expect(new Set(two.pages.map((p) => p.length)).size).toBe(4);
  });

  it('драйвер, который о конце листов только мычит', async () => {
    const { pages, error } = await run('tray=2 mumbles', { source: 'tray' });
    expect([error, pages.length]).toEqual(['', 2]);
  });

  it('пустой лоток и застрявшая бумага', async () => {
    expect((await run('tray=0', { source: 'tray' })).error).toContain('В лотке нет листов');
    const jam = await run('tray=5 jam=2', { source: 'tray' });
    expect([jam.pages.length, jam.error.slice(0, 15)]).toEqual([2, 'Бумага застряла']);
  });

  it('остановили: помощник закрыт, а страницы больше не приходят', async () => {
    const stop = new AbortController();
    const pages: Uint8Array[] = [];
    const work = new Wia(exe, { ...process.env, LISTO_FAKE: 'tray=500' }).scan(ID, { source: 'tray', color: 'color', dpi: 150, width: 210, height: 297 }, { page: (b: Uint8Array) => { pages.push(b); stop.abort(); }, signal: stop.signal });
    await expect(work).rejects.toThrow(expect.objectContaining({ name: 'AbortError' }));
    const had = pages.length;
    await new Promise((ok) => setTimeout(ok, 300));
    expect(pages.length).toBe(had);
  });
});

describe('сканеры в Linux', () => {
  // Так scanimage описывает устройства: у каждого свои слова для одного и того же
  const PLAIN = `
All options specific to device \`genesys:libusb:001:004':
  Scan Mode:
    --mode Color|Gray|Lineart [Gray]
        Selects the scan mode (e.g., lineart, monochrome, or color).
    --resolution 1200|600|300|150|75dpi [75]
        Sets the resolution of the scanned image.
  Geometry:
    -l 0..216.7mm [0]
        Top-left x position of scan area.
    -x 0..216.7mm [216.7]
        Width of scan-area.
    -y 0..297.18mm [297.18]
        Height of scan-area.
`;
  const OFFICE = `
All options specific to device \`brother4:net1;dev0':
  Mode:
    --mode Black & White|Gray[Error Diffusion]|True Gray|24bit Color|24bit Color[Fast] [24bit Color]
        Select the scan mode
    --resolution 100|150|200|300|400|600|1200dpi [200]
        Sets the resolution of the scanned image.
    --source FlatBed|Automatic Document Feeder(left aligned)|Automatic Document Feeder(left aligned,Duplex) [Automatic Document Feeder(left aligned)]
        Selects the scan source (such as a document-feeder).
    --brightness -50..50% (in steps of 1) [inactive]
  Geometry:
    -l 0..215.9mm (in steps of 0.0999908) [0]
    -t 0..355.6mm (in steps of 0.0999908) [0]
    -x 0..215.9mm (in steps of 0.0999908) [215.88]
    -y 0..355.6mm (in steps of 0.0999908) [355.567]
`;

  it('список устройств: без камер и без сетевых, которых мы и сами найдём', () => {
    expect(devices('genesys:libusb:001:004\tCanon LiDE 210\nv4l:/dev/video0\tNoname Webcam\nairscan:e0:HP LaserJet\teSCL HP LaserJet\nescl:http://192.168.1.5:80\tHP LaserJet\nairscan:w1:Kyocera\tWSD Kyocera\n\n'))
      .toEqual([{ id: 'genesys:libusb:001:004', name: 'Canon LiDE 210' }, { id: 'airscan:w1:Kyocera', name: 'WSD Kyocera' }]);
    expect(devices('')).toEqual([]);
  });

  it('понимает слова разных устройств', () => {
    expect(skills(PLAIN)).toEqual({ sources: [{ id: 'glass', as: '', width: 216.7, height: 297.18, dpi: [150, 300, 600] }], color: 'Color', gray: 'Gray' });
    const d = skills(OFFICE);
    expect(d.sources.map((s: { id: string; as: string }) => [s.id, s.as])).toEqual([['glass', 'FlatBed'], ['tray', 'Automatic Document Feeder(left aligned)'], ['both', 'Automatic Document Feeder(left aligned,Duplex)']]);
    expect([d.sources[0].dpi, d.color, d.gray]).toEqual([[150, 200, 300, 600], '24bit Color', 'True Gray']);
    expect(skills(PLAIN.replace('1200|600|300|150|75dpi', '50..400dpi (in steps of 1)')).sources[0].dpi).toEqual([150, 200, 300]);
  });

  // В репозитории GitHub есть настоящая scanimage и устройство для проверок, которое рисует страницы само
  const real = spawnSync('scanimage', ['--version'], { encoding: 'utf8' });
  it.runIf(real.status === 0)('настоящая scanimage: стекло и лоток', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sane '));
    try {
      await writeFile(path.join(dir, 'dll.conf'), 'test\n');
      const sane = new Sane({ env: { ...process.env, SANE_CONFIG_DIR: dir } });
      const list: { id: string; name: string }[] = await sane.find();
      expect(list.map((d) => d.id)).toContain('test:0');
      const d = await sane.look('test:0');
      expect(d.sources.map((s: { id: string }) => s.id)).toEqual(['glass', 'tray']);
      const shot = async (source: string) => {
        const pages: Uint8Array[] = [];
        await sane.scan('test:0', { source, color: 'gray', dpi: 150, width: 100, height: 60 }, { page: (b: Uint8Array) => pages.push(b) });
        return pages;
      };
      const [one, many] = [await shot('glass'), await shot('tray')];
      expect([one.length, many.length]).toEqual([1, 10]);
      expect([pngDpi(one[0]), Math.round(new DataView(one[0].buffer).getUint32(16) / 150 * 25.4)]).toEqual([150, 100]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('все сканеры вместе', () => {
  const PAGE = jpeg(1);

  it('размер листа записан в сам снимок, что бы ни написал сканер', () => {
    const bare = withDpi(PAGE, 300);
    expect(jpegInfo(bare).dpi).toBe(300);
    expect(Buffer.from(bare.subarray(20)).equals(Buffer.from(PAGE.subarray(2)))).toBe(true);
    const again = withDpi(withDpi(PAGE, 72), 600);
    expect([jpegInfo(again).dpi, again.length]).toEqual([600, bare.length]);
  });

  const station = async (own: object[] = [], habits: Habits = {}, more: Partial<Found> = {}) => {
    const s = await scanner({ name: 'HP LaserJet MFP M28w', ...habits });
    const crowd = await makeCrowd([
      { label: 'HP LaserJet MFP M28w (3A)', port: s.port, txt: { ty: 'HP LaserJet MFP M28w', rs: '/eSCL/', uuid: 'abc', note: 'Кухня' }, ...more },
      { label: 'HP LaserJet MFP M28w (3A)', kind: '_uscans._tcp', port: 1, txt: { ty: 'HP LaserJet MFP M28w', rs: 'eSCL', uuid: 'abc' } },
    ]);
    open.push(crowd);
    const local = { find: async () => own, look: async () => ({ sources: [{ id: 'glass', width: 210, height: 297, dpi: [300] }] }), scan: async (_id: string, _o: Want, { page }: { page(b: Uint8Array): void }) => page(jpeg(7)) };
    return { s, all: new Scanners({ net: { crowd, from: ['127.0.0.1'], ms: 400 }, local }) };
  };

  it('сеть и провод в одном списке, а один и тот же сканер назван один раз', async () => {
    const { all } = await station([{ id: 'usb1', name: 'Canon LiDE 210' }, { id: 'wsd', name: 'HP LaserJet MFP M28w (3A)' }]);
    const steps: number[] = [];
    const list = await all.find((l: unknown[]) => steps.push(l.length));
    expect(list).toEqual([{ id: 'own:usb1', name: 'Canon LiDE 210', place: 'own', note: '' }, { id: 'net:abc', name: 'HP LaserJet MFP M28w', place: 'net', note: 'Кухня' }]);
    expect(steps.length).toBeGreaterThan(0);
  });

  it('снимает и по сети, и через драйвер; у страниц верное разрешение', async () => {
    const { all } = await station([{ id: 'usb1', name: 'Canon LiDE 210' }]);
    await all.find();
    for (const [id, n] of [['net:abc', 1], ['own:usb1', 7]] as const) {
      const d = await all.look(id);
      expect(d.sources[0].id).toBe('glass');
      const pages: Uint8Array[] = [];
      await all.scan(id, { source: 'glass', color: 'color', dpi: 300, width: 210, height: 297 }, (b: Uint8Array) => pages.push(b));
      expect(pages.map((p) => [jpegInfo(p).dpi, p[7 + 18]])).toEqual([[300, n]]);
    }
  });

  it('по адресу: сам угадывает порт и путь, а повторный поиск такой сканер не теряет', async () => {
    const { s, all } = await station();
    const d = await all.at(s.at);
    expect(d).toEqual({ id: `net:${s.at}`, name: 'HP LaserJet MFP M28w', place: 'net', note: s.at });
    expect((await all.find()).map((x: { id: string }) => x.id)).toContain(d.id);
    await expect(all.at('http://127.0.0.1:1/')).rejects.toThrow('Сканер не отвечает');
    await expect(all.at('file:///etc/passwd')).rejects.toThrow();
    await expect(all.at('')).rejects.toThrow();
  });

  it('чужой номер и вторая работа сразу не проходят, остановка прерывает', async () => {
    const { all } = await station([], { mute: true });
    await expect(all.look('net:нет')).rejects.toThrow('Сканер не отвечает');
    await all.find();
    const want = { source: 'glass', color: 'color', dpi: 300, width: 210, height: 297 };
    const first = all.scan('net:abc', want, () => {});
    await expect(all.scan('net:abc', want, () => {})).rejects.toThrow('Сканер занят');
    setTimeout(() => all.stop(), 50);
    // Остановил сам человек: это не ошибка
    expect(await first).toBe(false);
  });
});
