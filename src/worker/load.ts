/** Сколько ждать перед следующей попыткой, мс. Связь в телефоне моргает, а Safari изредка роняет запрос и при хорошей. */
const PAUSES = [300, 1500];

/** Файл самой программы: движок или шрифт. Ошибка здесь всегда означает одно: см. saysNotLoaded */
export async function load(url: string): Promise<ArrayBuffer> {
  for (let n = 0; ; n++) {
    let why: unknown;
    let gone = false;
    try {
      const r = await fetch(url);
      if (r.ok) return await r.arrayBuffer();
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
