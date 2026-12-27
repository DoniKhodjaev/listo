import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error модуль главного процесса без типов
import { Update } from '../../desktop/update.mjs';

const BODY = randomBytes(3_000_000);
const sum = createHash('sha256').update(BODY).digest('hex');
const size = BODY.length;

let folder: string;
let server: Server | undefined;
beforeEach(async () => { folder = await mkdtemp(path.join(os.tmpdir(), 'listo-обновление-')); });
afterEach(async () => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** Сервер отдаёт файл с любого места. cut: после скольких байт оборвать связь в первый, второй… раз, hold: замолчать и не отвечать дальше */
async function host({ cut = [], hold = 0, ranges = true, status }: { cut?: number[]; hold?: number; ranges?: boolean; status?: number } = {}) {
  const asked: number[] = [];
  server = createServer((q, a) => {
    const from = ranges ? Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0) : 0;
    asked.push(from);
    if (status) return void a.writeHead(status).end();
    a.writeHead(from ? 206 : 200, { 'content-length': size - from });
    const short = cut.shift() ?? hold;
    if (!short) return void a.end(BODY.subarray(from));
    a.write(BODY.subarray(from, from + short), () => { if (!hold) a.destroy(); });
  });
  await new Promise<void>((ok) => { server!.listen(0, '127.0.0.1', ok); });
  return { asked, release: { version: '1.5.0', file: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1.5.0/Listo-Setup.exe`, size, sum } };
}
const make = (more = {}) => new Update({ get: fetch, folder, pause: 5, ...more });
const file = () => path.join(folder, '1.5.0-Listo-Setup.exe');

describe('обновление из самой программы', () => {
  it('скачивает файл целиком и рассказывает, сколько уже есть', async () => {
    const { release, asked } = await host();
    const seen: number[] = [];
    await make().load(release, (share: number) => seen.push(share));
    expect((await readFile(file())).equals(BODY)).toBe(true);
    expect(await readdir(folder)).toEqual(['1.5.0-Listo-Setup.exe']);
    expect(asked).toEqual([0]);
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it('связь оборвалась дважды: продолжает с того же места, а не сначала', async () => {
    const { release, asked } = await host({ cut: [1_000_000, 500_000] });
    await make().load(release, () => {});
    expect((await readFile(file())).equals(BODY)).toBe(true);
    expect(asked).toHaveLength(3);
    expect(asked[1]).toBeGreaterThan(0);
    expect(asked[2]).toBeGreaterThan(asked[1]);
  });

  it('сервер не умеет продолжать: начинает файл заново, а не дописывает к половине', async () => {
    const { release } = await host({ cut: [1_000_000], ranges: false });
    await make().load(release, () => {});
    expect((await readFile(file())).equals(BODY)).toBe(true);
  });

  it('сервер замолчал: спрашивает снова, а не ждёт вечно', async () => {
    const { release, asked } = await host({ hold: 1_300_000 });
    // Меньше полусекунды нельзя: медленный компьютер GitHub не успевает ответить и на обычный запрос
    await make({ silence: 500 }).load(release, () => {});
    expect(asked).toHaveLength(3);
    expect((await readFile(file())).equals(BODY)).toBe(true);
  });

  it('не тот файл не ставит и не хранит', async () => {
    const { release } = await host();
    const update = make();
    await expect(update.load({ ...release, sum: '0'.repeat(64) }, () => {})).rejects.toThrow(/поврежд|damaged/i);
    expect(await readdir(folder)).toEqual([]);
    await expect(update.check()).rejects.toThrow();
  });

  it('файла на сервере нет: говорит сразу, без повторов', async () => {
    const { release, asked } = await host({ status: 404 });
    await expect(make().load(release, () => {})).rejects.toThrow(/404/);
    expect(asked).toHaveLength(1);
  });

  it('интернета нет: после нескольких попыток говорит об этом', async () => {
    const get = vi.fn(async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); });
    await expect(make({ get, pause: 1 }).load({ version: '1.5.0', file: 'https://example.com/Listo-Setup.exe', size, sum }, () => {})).rejects.toThrow(/интернет|internet/i);
    expect(get).toHaveBeenCalledTimes(5);
  });

  it('скачанное раньше не качает второй раз', async () => {
    const { release, asked } = await host();
    await make().load(release, () => {});
    await make().load(release, () => {});
    expect(asked).toHaveLength(1);
  });

  it('отмена останавливает загрузку, а следующая попытка продолжает её', async () => {
    const first = await host({ hold: 1_000_000 });
    const update = make();
    const work = update.load(first.release, () => update.stop());
    await expect(work).rejects.toThrow('stopped');
    server!.closeAllConnections();
    server!.close();
    const { release, asked } = await host();
    await make().load(release, () => {});
    expect(asked[0]).toBeGreaterThan(0);
    expect((await readFile(file())).equals(BODY)).toBe(true);
  });

  it('начали заново, не дождавшись прежней загрузки: в файл пишет только одна', async () => {
    const { release } = await host({ hold: 400_000 });
    const update = make({ silence: 60 });
    let again: Promise<void> | undefined;
    const first = update.load(release, () => { again ??= update.load(release, () => {}); });
    await expect(first).rejects.toThrow('stopped');
    await again;
    expect((await readFile(file())).equals(BODY)).toBe(true);
  });

  it('в Windows запускает установщик с ключом --update, если файл за это время не подменили', async () => {
    const { release } = await host();
    const start = vi.fn();
    const update = make({ start });
    await update.load(release, () => {});
    await update.check();
    await update.run();
    expect(start.mock.calls).toEqual([[file(), ['--update']]]);
    await writeFile(file(), 'другое');
    await expect(update.check()).rejects.toThrow(/поврежд|damaged/i);
  });

  it('AppImage ставит на место прежнего и открывает его, когда прежний закроется', async () => {
    const { release } = await host();
    const own = path.join(folder, 'Listo Linux.AppImage');
    await writeFile(own, 'прежняя версия');
    const start = vi.fn();
    const update = make({ start, appImage: own });
    await update.load(release, () => {});
    await update.run();
    expect((await readFile(own)).equals(BODY)).toBe(true);
    expect(await readdir(folder)).toEqual(['Listo Linux.AppImage']);
    const [[shell, args]] = start.mock.calls;
    expect(shell).toBe('/bin/sh');
    expect(args.slice(-2)).toEqual([own, String(process.pid)]);
  });

  it('убирает то, что уже поставлено, и оставляет ещё не поставленное', async () => {
    for (const name of ['1.4.0-Listo-Setup.exe', '1.4.1-Listo-Setup.exe', '.1.3.0-Listo-Linux.AppImage.part', '1.5.0-Listo-Setup.exe.part', 'чужое.txt']) await writeFile(path.join(folder, name), 'x');
    await make().clean('1.4.1');
    expect((await readdir(folder)).sort()).toEqual(['1.5.0-Listo-Setup.exe.part', 'чужое.txt']);
    // Папки может и не быть
    await new Update({ get: fetch, folder: path.join(folder, 'нет') }).clean('1.4.1');
  });
});
