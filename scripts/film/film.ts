// Страница, которая показывает ролик в любую его секунду: /scripts/film/film.html?film=pc&lang=ru
// С film=stills она показывает картинки: обложки и записи для Instagram
import type { Film } from './kit';

const q = new URLSearchParams(location.search);
const lang = q.get('lang') === 'en' ? 'en' : 'ru';
document.documentElement.lang = lang;

const stage = document.querySelector<HTMLElement>('#film')!;
/** Картинка занимает весь лист и рисуется один раз */
if (q.get('film') === 'stills') {
  const all = await (await import('./stills')).stills(lang);
  const show = async (name: string) => {
    const { size: [w, h], draw } = all[name];
    Object.assign(stage.style, { width: `${w}px`, height: `${h}px` });
    stage.replaceChildren();
    const root = document.createElement('section');
    stage.append(root);
    // Буквы меряют, когда шрифт уже здесь
    await document.fonts.load('680 100px Inter', 'Пр Lo');
    await draw(root);
    await document.fonts.ready;
  };
  Object.assign(window, { stills: Object.entries(all).map(([name, s]) => ({ name, size: s.size })), show });
  await show(q.get('name') ?? 'avatar');
  document.documentElement.dataset.ready = '';
} else await movie();

async function movie(): Promise<void> {
  const name = q.get('film') ?? 'pc';
  const film: Film = await (name.startsWith('promo') ? (await import('./promo')).promo(lang, name.endsWith('phone')) : name.startsWith('story') ? (await import('./story')).story(lang, name.endsWith('phone')) : name === 'phone' ? (await import('./phone')).phone(lang) : (await import('./pc')).pc(lang));
  Object.assign(stage.style, { width: `${film.size[0]}px`, height: `${film.size[1]}px` });

  const scenes = await Promise.all(film.scenes.map(async (s) => {
    const root = document.createElement('section');
    stage.append(root);
    return { ...s, root, show: await s.make(root) };
  }));
  // Шрифт загружается, только пока надпись видна, поэтому прячем сцены после него
  await document.fonts.ready;
  await document.fonts.ready;

  async function seek(t: number): Promise<void> {
    for (const s of scenes) {
      const on = t >= s.from && t < s.to;
      s.root.hidden = !on;
      if (on) await s.show(t - s.from);
    }
  }
  await seek(0);

  /** Собранный звук ролика в WAV */
  const sound = async (spoken = false) => (await import('./sound')).render(film, spoken);
  Object.assign(window, { film: { size: film.size, long: film.long, cover: film.cover, cuts: film.scenes.map((x) => x.from), voiced: !!film.tracks, swift: film.swift ?? [], lines: film.lines ?? [] }, seek, sound });

  // Посмотреть глазами: пробел запускает и останавливает, стрелки листают по кадру
  let [at, run] = [Number(q.get('t') ?? 0), 0];
  const go = async (t: number) => { at = Math.min(film.long - 0.001, Math.max(0, t)); await seek(at); };
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') void go(at + 1 / 60);
    if (e.key === 'ArrowLeft') void go(at - 1 / 60);
    if (e.key !== ' ') return;
    if (run) return void cancelAnimationFrame(run), void (run = 0);
    const zero = performance.now() - at * 1000;
    const next = async () => { await go((performance.now() - zero) / 1000); run = requestAnimationFrame(next); };
    run = requestAnimationFrame(next);
  });
  if (at) await go(at);
  document.documentElement.dataset.ready = '';
}
