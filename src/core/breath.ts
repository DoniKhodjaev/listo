/**
 * Долгая работа на главном потоке: между её кусками зовут ответ этой функции, и раз в ms она пропускает вперёд нажатия и отрисовку.
 * Таймер здесь не годится: в спрятанной вкладке браузер исполняет их раз в секунду, а потом и раз в минуту.
 */
export function breather(ms = 20): () => Promise<void> {
  let from = performance.now();
  return async () => {
    if (performance.now() - from < ms) return;
    await new Promise<void>((ok) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        ok();
      };
      port2.postMessage(0);
    });
    from = performance.now();
  };
}
