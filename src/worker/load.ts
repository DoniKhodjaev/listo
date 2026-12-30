/** Сколько ждать перед следующей попыткой, мс. Связь в телефоне моргает, а Safari изредка роняет запрос и при хорошей. */
const PAUSES = [300, 1500];

/** Тот же ответ, но по дороге слышно, сколько байт уже пришло */
function counted(r: Response, tell: (got: number) => void): Response {
  let got = 0;
  return new Response(r.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, c) {
      tell(got += chunk.length);
      c.enqueue(chunk);
    },
  })));
}

/** Файл самой программы: движок или шрифт. Ошибка здесь всегда означает одно: см. saysNotLoaded */
export async function load(url: string, tell?: (got: number) => void): Promise<ArrayBuffer> {
  for (let n = 0; ; n++) {
    let why: unknown;
    let gone = false;
    try {
      const r = await fetch(url);
      if (r.ok) return await (tell ? counted(r, tell) : r).arrayBuffer();
      why = r.status;
      // На сайте такого файла нет: сколько ни проси, не появится
      gone = r.status < 500;
    } catch (e) {
      why = e;
    }
    if (gone || n === PAUSES.length) throw new Error(`Failed to fetch ${url}: ${why}`);
    await new Promise((ok) => setTimeout(ok, PAUSES[n]));
  }
}
