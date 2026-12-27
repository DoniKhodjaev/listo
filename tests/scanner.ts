import { createSocket, type Socket } from 'node:dgram';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Сетевой сканер, которого нет: отвечает по eSCL так, как это делают настоящие, вместе с их странностями. */
export interface Habits {
  name?: string;
  /** Что лежит на стекле. null: стекла у сканера нет */
  glass?: Uint8Array | null;
  /** Листы в лотке. Без этого поля лотка у сканера нет */
  tray?: Uint8Array[];
  /** Снимает лист сразу с двух сторон */
  duplex?: boolean;
  /** Сколько раз подряд ответить «занят», прежде чем взяться за работу */
  busy?: number;
  /** Сколько раз ответить «страница ещё не готова» перед каждой */
  slow?: number;
  /** Чем заканчиваются страницы */
  end?: 404 | 410 | 500;
  /** После какого листа бумагу зажуёт */
  jam?: number;
  /** Адрес задания с чужим именем: так отвечают некоторые HP */
  lost?: boolean;
  /** Дополнительно к описанию сканера */
  more?: string;
  /** Замолчать посреди страницы */
  mute?: boolean;
}

export interface FakeScanner {
  /** Адрес с портом */
  at: string;
  port: number;
  /** Тела заданий */
  asked: string[];
  /** Метод и путь каждого запроса */
  log: string[];
  hosts: string[];
  habits: Habits;
  close(): Promise<void>;
}

const NS = 'xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm"';
const discrete = (list: number[]) => `<scan:DiscreteResolutions>${list.map((n) => `<scan:DiscreteResolution><scan:XResolution>${n}</scan:XResolution><scan:YResolution>${n}</scan:YResolution></scan:DiscreteResolution>`).join('')}</scan:DiscreteResolutions>`;
export const profile = (sizes: string, dpi = discrete([75, 200, 300, 600])) => `${sizes}<scan:MaxScanRegions>1</scan:MaxScanRegions>
  <scan:SettingProfiles><scan:SettingProfile>
    <scan:ColorModes><scan:ColorMode>BlackAndWhite1</scan:ColorMode><scan:ColorMode>Grayscale8</scan:ColorMode><scan:ColorMode>RGB24</scan:ColorMode></scan:ColorModes>
    <scan:DocumentFormats><pwg:DocumentFormat>image/jpeg</pwg:DocumentFormat><pwg:DocumentFormat>application/pdf</pwg:DocumentFormat><scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt></scan:DocumentFormats>
    <scan:SupportedResolutions>${dpi}</scan:SupportedResolutions>
  </scan:SettingProfile></scan:SettingProfiles>`;
export const size = (w: number, h: number) => `<scan:MinWidth>16</scan:MinWidth><scan:MaxWidth>${w}</scan:MaxWidth><scan:MinHeight>16</scan:MinHeight><scan:MaxHeight>${h}</scan:MaxHeight>`;

export function describe(h: Habits): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Сканер для проверок -->
<scan:ScannerCapabilities ${NS}>
  <pwg:Version>2.63</pwg:Version>
  <pwg:MakeAndModel>${h.name ?? 'Проба &amp; Ко MFP-7'}</pwg:MakeAndModel>
  ${h.glass === null ? '' : `<scan:Platen><scan:PlatenInputCaps>${profile(size(2550, 3508))}</scan:PlatenInputCaps></scan:Platen>`}
  ${h.tray ? `<scan:Adf><scan:AdfSimplexInputCaps>${profile(size(2550, 4200))}</scan:AdfSimplexInputCaps>
    ${h.duplex ? `<scan:AdfDuplexInputCaps>${profile(size(2550, 3508))}</scan:AdfDuplexInputCaps>` : ''}
    <scan:FeederCapacity>50</scan:FeederCapacity>${h.more ?? ''}</scan:Adf>` : ''}
</scan:ScannerCapabilities>`;
}

export async function makeScanner(habits: Habits = {}): Promise<FakeScanner> {
  const jobs = new Map<string, { pages: Uint8Array[]; given: number; wait: number; tray: boolean }>();
  let busy = habits.busy ?? 0;
  let stuck = false;
  const me: FakeScanner = { at: '', port: 0, asked: [], log: [], hosts: [], habits, close: async () => {} };
  const server = createServer(async (req, res) => {
    const url = req.url!;
    me.log.push(`${req.method} ${url.replace(/\/job-\d+/, '/job')}`);
    me.hosts.push(req.headers.host!);
    const say = (code: number, body: string | Uint8Array = '', headers: Record<string, string> = {}) => {
      res.writeHead(code, { 'Content-Length': String(typeof body === 'string' ? Buffer.byteLength(body) : body.length), ...headers });
      res.end(body);
    };
    if (url === '/eSCL/ScannerCapabilities') return say(200, describe(habits), { 'Content-Type': 'text/xml' });
    if (url === '/eSCL/ScannerStatus') {
      const adf = stuck ? 'ScannerAdfJam' : habits.tray?.length ? 'ScannerAdfLoaded' : 'ScannerAdfEmpty';
      return say(200, `<scan:ScannerStatus ${NS}><pwg:Version>2.63</pwg:Version><pwg:State>${busy > 0 ? 'Processing' : 'Idle'}</pwg:State>${habits.tray ? `<scan:AdfState>${adf}</scan:AdfState>` : ''}</scan:ScannerStatus>`, { 'Content-Type': 'text/xml' });
    }
    if (url === '/eSCL/ScanJobs' && req.method === 'POST') {
      const parts: Buffer[] = [];
      for await (const p of req) parts.push(p as Buffer);
      const body = Buffer.concat(parts).toString();
      if (busy > 0) {
        busy--;
        return say(503);
      }
      const tray = body.includes('>Feeder<');
      if (tray && !habits.tray?.length) return say(409);
      me.asked.push(body);
      const id = `job-${me.asked.length}`;
      jobs.set(id, { pages: tray ? habits.tray!.splice(0) : [habits.glass!], given: 0, wait: habits.slow ?? 0, tray });
      return say(201, '', { Location: habits.lost ? `http://localhost/eSCL/ScanJobs/${id}` : `http://${me.at}/eSCL/ScanJobs/${id}` });
    }
    const [, id, next] = /^\/eSCL\/ScanJobs\/(job-\d+)(\/NextDocument)?$/.exec(url) ?? [];
    const job = jobs.get(id);
    if (!job) return say(404);
    if (req.method === 'DELETE' && !next) {
      jobs.delete(id);
      return say(200);
    }
    if (!next) return say(405);
    if (habits.jam === job.given && job.tray) {
      stuck = true;
      return say(500);
    }
    if (job.wait > 0) {
      job.wait--;
      return say(503);
    }
    const page = job.pages[job.given];
    if (!page) return say(habits.end ?? 404);
    job.given++;
    job.wait = habits.slow ?? 0;
    if (habits.mute) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': String(page.length) });
      return void res.write(page.subarray(0, 40));
    }
    say(200, page, { 'Content-Type': 'image/jpeg' });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  me.port = (server.address() as AddressInfo).port;
  me.at = `127.0.0.1:${me.port}`;
  me.close = () => new Promise((ok) => {
    server.closeAllConnections();
    server.close(() => ok());
  });
  return me;
}

/* ---------- Кто есть в сети ---------- */

export interface Found {
  /** Имя, под которым сканер виден в сети */
  label: string;
  kind?: '_uscan._tcp' | '_uscans._tcp';
  port: number;
  txt?: Record<string, string>;
  host?: string;
}

const PTR = 12;
const TXT = 16;
const SRV = 33;
const name = (labels: string[]) => Buffer.concat([...labels.map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);
const num = (n: number) => Buffer.from([n >> 8, n & 255]);
export const record = (owner: Buffer, type: number, data: Buffer) => Buffer.concat([owner, num(type), num(0x8001), Buffer.from([0, 0, 0, 120]), num(data.length), data]);
export const reply = (records: Buffer[], id = 0) => Buffer.concat([num(id), num(0x8400), num(0), num(records.length), num(0), num(0), ...records]);
const records = (d: Found) => {
  const kind = [...(d.kind ?? '_uscan._tcp').split('.'), 'local'];
  const full = name([d.label, ...kind]);
  const host = name([d.host ?? 'scanner', 'local']);
  return {
    ptr: record(name(kind), PTR, full),
    srv: record(full, SRV, Buffer.concat([num(0), num(0), num(d.port), host])),
    txt: record(full, TXT, Buffer.concat(Object.entries({ txtvers: '1', rs: 'eSCL', ...d.txt }).map(([k, v]) => Buffer.concat([Buffer.from([Buffer.byteLength(`${k}=${v}`)]), Buffer.from(`${k}=${v}`)])))),
    a: record(host, 1, Buffer.from([127, 0, 0, 1])),
  };
};

/** Сеть, в которой живут эти устройства. brief: про адрес и порт нужно спрашивать отдельно. junk: рядом кто-то шлёт мусор */
export async function makeCrowd(list: Found[], o: { brief?: boolean; junk?: boolean } = {}): Promise<{ address: string; port: number; heard: number; close(): void }> {
  const socket: Socket = createSocket('udp4');
  const me = { address: '127.0.0.1', port: 0, heard: 0, close: () => void socket.close() };
  socket.on('message', (m, from) => {
    me.heard++;
    const send = (b: Buffer) => socket.send(b, from.port, from.address);
    if (o.junk) for (const b of [Buffer.from('привет'), Buffer.concat([reply([]).subarray(0, 6), num(9), num(0), num(0)]), Buffer.concat([num(0), num(0x8400), num(0), num(1), num(0), num(0), Buffer.from([0xc0, 12])])]) send(b);
    // Первый вопрос пакета: тип стоит сразу за именем
    for (const d of list) {
      const r = records(d);
      if (!o.brief) send(reply([r.ptr, r.srv, r.txt, r.a]));
      else if (m.includes(num(SRV)) || m.includes(num(TXT))) send(reply([r.srv, r.txt, r.a]));
      else send(reply([r.ptr]));
    }
  });
  await new Promise<void>((ok) => socket.bind(0, '127.0.0.1', ok));
  me.port = socket.address().port;
  return me;
}
