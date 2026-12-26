import { desktop } from './desktop';

/**
 * Сайт открывают в нескольких вкладках, а стол, библиотека и сценарии у них одни. Записав что-то, вкладка сообщает об этом остальным,
 * и они перечитывают записанное. Спрятанная вкладка ждёт, пока на неё посмотрят: работать впустую ей незачем.
 */
type Topic = 'files' | 'assets' | 'scenarios' | 'wiped';

const line = desktop || typeof document === 'undefined' || typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('listo');
const ears = new Map<Topic, (ids: string[]) => unknown>();
const heard = new Map<Topic, Set<string>>();

function flush(): void {
  // Стёртое исчезает отовсюду сразу, даже из спрятанных вкладок
  if (heard.delete('wiped')) return void ears.get('wiped')?.([]);
  if (document.hidden) return;
  for (const [topic, ids] of heard) {
    heard.delete(topic);
    void ears.get(topic)?.([...ids]);
  }
}

if (line) {
  line.onmessage = ({ data }: MessageEvent<{ topic: Topic; ids: string[] }>) => {
    heard.set(data.topic, new Set([...(heard.get(data.topic) ?? []), ...data.ids]));
    flush();
  };
  document.addEventListener('visibilitychange', flush);
}

/** Сказать другим вкладкам, что это записано заново */
export const tell = (topic: Topic, ...ids: string[]): void => line?.postMessage({ topic, ids });
export const hear = (topic: Topic, fn: (ids: string[]) => unknown): void => void ears.set(topic, fn);
