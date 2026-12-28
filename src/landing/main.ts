import { brought, type Brought } from '@/app/drop';
import { rank } from '@/app/find';
import { LANGS } from '@/i18n/list';
import { system } from '@/ui/system';
import { $, all, calm, lang } from './look';
import type { Said } from './said';

/** Фразы на языке страницы лежат в ней самой, см. said.ts. По-английски говорит сам ключ. */
const words = JSON.parse($('said').textContent!) as Partial<Record<Said, string>>;
const say = (key: Said, about: string | number = '') => (words[key] ?? key).replace('{0}', () => String(about));
const root = lang === 'en' ? './' : '../';
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/* ---------- Файл для своей системы ---------- */

{
  const row = document.querySelector(`.files [data-system="${system}"]`);
  const mark = (mine: number) => row && all('a', row).forEach((a, i) => { a.className = i === mine ? 'go' : 'ghost'; });
  mark(0);
  // Mac с процессором Intel узнают только Chrome и Edge
  const about = (navigator as { userAgentData?: { getHighEntropyValues(x: string[]): Promise<{ architecture?: string }> } }).userAgentData;
  if (system === 'mac') about?.getHighEntropyValues(['architecture']).then((x) => { if (x.architecture === 'x86') mark(1); }, () => {});
}

/* ---------- Печать на первом экране ---------- */

/** Картинка оттиска, которой печатаем сейчас: меняется вместе с названием в конструкторе */
let ink = all<HTMLImageElement>('.imprint.first')[0].src;

{
  const sheet = $('contract');
  const stamper = $<HTMLButtonElement>('stamper');
  const wipe = $('wipe');
  const tip = document.querySelector<HTMLElement>('[data-hint]')!;
  const first = sheet.querySelector<HTMLImageElement>('.imprint.first')!;
  const aim = document.createElement('span');
  aim.className = 'aim';
  sheet.append(aim);

  type Spot = { x: number; y: number; turn: number; done(): void };
  const queue: Spot[] = [];
  let at = 'translate(0px, 0px)';
  let busy = false;

  const fly = async (to: string, ms: number) => {
    if (!calm.matches) await stamper.animate([{ transform: at }, { transform: to }], { duration: ms, easing: 'cubic-bezier(0.35, 0, 0.15, 1)', fill: 'forwards' }).finished;
    at = to;
  };
  const work = async () => {
    if (busy) return;
    busy = true;
    for (let s = queue.shift(); s; s = queue.shift()) {
      // Место считаем каждый раз: окно могли растянуть
      const [a, b] = [sheet.getBoundingClientRect(), stamper.parentElement!.getBoundingClientRect()];
      const x = a.left + s.x * a.width - b.left - stamper.offsetLeft - stamper.offsetWidth / 2;
      const y = a.top + s.y * a.height - b.top - stamper.offsetTop - stamper.offsetHeight / 2;
      stamper.classList.add('up');
      await fly(`translate(${x}px, ${y}px) rotate(${s.turn}deg)`, 420);
      if (!calm.matches) {
        stamper.classList.replace('up', 'down');
        await wait(130);
        s.done();
        await wait(90);
        stamper.classList.replace('down', 'up');
        await wait(170);
      } else s.done();
    }
    await fly('translate(0px, 0px)', 520);
    stamper.classList.remove('up');
    busy = false;
    if (queue.length) void work();
  };

  const press = (x: number, y: number) => {
    const turn = Math.random() * 22 - 11;
    queue.push({
      x, y, turn,
      done() {
        const img = new Image();
        img.src = ink;
        img.alt = '';
        img.className = 'imprint extra';
        img.style.cssText = `left:${x * 100}%;top:${y * 100}%;--turn:${turn}deg`;
        sheet.append(img);
        // Много полупрозрачных слоёв тяжелы для телефона
        const extra = all('.extra', sheet);
        if (extra.length > 24) extra[0].remove();
        wipe.hidden = false;
        tip.hidden = true;
      },
    });
    void work();
  };

  sheet.addEventListener('pointermove', (e) => {
    const r = sheet.getBoundingClientRect();
    aim.style.left = `${e.clientX - r.left}px`;
    aim.style.top = `${e.clientY - r.top}px`;
    aim.classList.toggle('on', e.pointerType === 'mouse');
  });
  sheet.addEventListener('click', (e) => {
    const r = sheet.getBoundingClientRect();
    press((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  });
  // С клавиатуры или нажатием на саму печать: место покупателя, потом рядом
  stamper.addEventListener('click', () => {
    const r = sheet.getBoundingClientRect();
    const t = (all('.mp', sheet).at(-1) ?? sheet).getBoundingClientRect();
    const n = all('.extra', sheet).length + queue.length;
    press((t.left - r.left + r.width * (0.07 + ((n * 0.087) % 0.16))) / r.width, (t.top - r.top + r.width * (0.02 - ((n * 0.031) % 0.07))) / r.height);
  });
  wipe.addEventListener('click', () => {
    all('.extra', sheet).forEach((x) => x.remove());
    wipe.hidden = true;
    tip.hidden = false;
    stamper.focus({ preventScroll: true });
  });

  // Один раз при открытии: печать опускается на своё место рядом с подписью
  const open = async () => {
    await Promise.race([Promise.all([document.fonts.ready, first.decode().catch(() => {})]), wait(1500)]);
    if (calm.matches || document.hidden) return first.classList.add('on');
    await wait(450);
    const [r, m] = [sheet.getBoundingClientRect(), first.parentElement!.getBoundingClientRect()];
    const cm = r.width / 21;
    queue.push({ x: (m.left - r.left + cm * 1.75) / r.width, y: (m.top - r.top + cm * 0.4) / r.height, turn: -7, done: () => first.classList.add('on') });
    void work();
  };
  void open();
}

/* ---------- Ролик ---------- */

{
  const reel = $('reel');
  const link = reel.querySelector('a')!;
  const note = $('reel-note');
  const cover = (on: boolean) => { for (const p of reel.querySelectorAll('picture')) p.hidden = !on; };
  // Вертикальный ролик играет там, где и обложка вертикальная
  const upright = matchMedia(reel.querySelector('source')!.media);
  // Ролик чуть больше рамки. Показывая кнопку плеера у самого края, браузер прокрутил бы её и сдвинул ролик
  reel.addEventListener('scroll', () => reel.scrollTo(0, 0));
  link.addEventListener('click', (e) => {
    // С этими клавишами просят новую вкладку или сам файл, их откроет браузер
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    note.textContent = '';
    const film = document.createElement('video');
    film.controls = film.playsInline = true;
    film.setAttribute('aria-labelledby', 'film-title');
    // В ролике и так написано то, что говорят, поэтому английские субтитры человек включает сам
    film.append(...LANGS.map(([code, title]) => Object.assign(document.createElement('track'), {
      kind: code === 'en' ? 'captions' : 'subtitles', srclang: code, label: title, src: `${root}film/${code}.vtt`, default: code === lang && lang !== 'en',
    })));
    // Safari решает по настройкам телефона или компьютера: может не включить субтитры или взять другой язык, и решает ещё раз, узнав язык звука.
    // Когда ролик пошёл, он уже решил, поэтому включаем свои. Один раз: дальше выбирает человек
    if (lang !== 'en') film.addEventListener('playing', () => { for (const t of film.textTracks) t.mode = t.language === lang ? 'showing' : 'disabled'; }, { once: true });
    // Обложка видна под плеером, пока не придёт первый кадр. Потом она мешает: просвечивает на углах и по бокам
    film.addEventListener('loadeddata', () => cover(false));
    film.addEventListener('error', () => {
      const here = document.activeElement === film;
      film.remove();
      cover(true);
      link.hidden = false;
      if (here) link.focus({ preventScroll: true });
      note.textContent = say('The film did not open. Check the connection and try again.');
    });
    film.src = upright.matches ? link.dataset.upright! : link.href;
    reel.append(film);
    link.hidden = true;
    film.focus({ preventScroll: true });
    reel.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
    void film.play().catch(() => { /* Об ошибке скажет событие error, а остановленный ролик запустят кнопкой плеера */ });
  });
}

/* ---------- Снимки программы ---------- */

$('screens').addEventListener('change', (e) => {
  const id = (e.target as HTMLInputElement).value;
  const swap = () => all('.show figure').forEach((f) => { f.hidden = f.dataset.for !== id; });
  // Новый снимок сначала загружаем, чтобы на его месте не мелькала пустота
  const next = document.querySelector<HTMLImageElement>(`.show figure[data-for='${id}'] .on-${document.documentElement.dataset.theme} img`)!;
  next.loading = 'eager';
  void Promise.race([next.decode().catch(() => {}), wait(1200)]).then(() => {
    if (all<HTMLInputElement>('#screens input').find((x) => x.checked)?.value !== id) return;
    if (calm.matches || !document.startViewTransition) swap();
    else document.startViewTransition(swap);
  });
});

/* ---------- Маркер ---------- */

{
  const sheet = $('read-sheet');
  const kit = $<HTMLFormElement>('read-kit');
  const talk = $('talk');
  const undo = $('read-undo');
  const tip = $('read-tip');
  const cells = all('i', sheet);
  const lines = all('[role=option]', sheet);
  const word = (i: number) => cells[i].textContent !== ' ';

  type Line = 'underline' | 'strike';
  type Look = { mark: string } & Record<Line, boolean>;
  const clean: Look = { mark: '', underline: false, strike: false };
  let looks = cells.map((c): Look => ({ mark: c.style.getPropertyValue('--mark'), underline: c.classList.contains('underline'), strike: c.classList.contains('strike') }));
  const [first, said] = [looks, talk.innerHTML];

  const chosen = () => {
    const data = new FormData(kit);
    return { tool: data.get('tool') as 'highlight' | Line | 'erase', color: String(data.get('color')) };
  };
  /** Слова по одному, как их проходит маркер: от первого до последнего */
  const show = (next: Look[], drawn?: number[]) => {
    looks = next;
    cells.forEach((c, i) => {
      const x = next[i];
      if (x.mark) c.style.setProperty('--mark', x.mark);
      else c.style.removeProperty('--mark');
      const turn = drawn ? drawn.indexOf(i) : -1;
      c.className = [x.underline && 'underline', x.strike && 'strike', turn >= 0 && 'drawn'].filter(Boolean).join(' ');
      if (turn >= 0) c.style.setProperty('--turn', String(turn));
    });
    for (const line of lines) line.ariaSelected = String(all('i', line).every((c) => { const i = cells.indexOf(c); return !word(i) || !!next[i].mark || next[i].underline || next[i].strike; }));
    const same = next === first && talk.innerHTML === said;
    undo.hidden = same;
    tip.hidden = !same;
  };
  const paint = (base: Look[], from: number, to: number, off = false) => {
    const { tool, color } = chosen();
    return base.map((x, i) => (i < from || i > to ? x : tool === 'erase' ? clean : tool === 'highlight' ? { ...x, mark: off ? '' : color } : { ...x, [tool]: !off }));
  };
  /** Щелчок отмечает предложение целиком, второй такой же снимает пометку */
  const whole = (line: Element) => {
    const own = all('i', line).map((c) => cells.indexOf(c));
    const { tool, color } = chosen();
    const off = tool !== 'erase' && own.every((i) => (tool === 'highlight' ? looks[i].mark === color : looks[i][tool]));
    show(paint(looks, own[0], own.at(-1)!, off), off || tool === 'erase' ? undefined : own);
  };
  /** Ближайшее слово: между строк и на полях маркер не теряет текст */
  const near = (x: number, y: number) => {
    let [best, least] = [0, Infinity];
    cells.forEach((c, i) => {
      const r = c.getBoundingClientRect();
      const far = Math.max(r.top - y, y - r.bottom, 0) * 1000 + Math.max(r.left - x, x - r.right, 0);
      if (far < least) [best, least] = [i, far];
    });
    return best;
  };

  sheet.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary) return;
    const [base, start] = [looks, near(e.clientX, e.clientY)];
    const line = (e.target as Element).closest('[role=option]');
    let moved = false;
    const till = new AbortController();
    const on = (type: string, run: (e: PointerEvent) => void) => sheet.addEventListener(type, run as EventListener, { signal: till.signal });
    sheet.setPointerCapture(e.pointerId);
    on('pointermove', (ev) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
      moved = true;
      const end = near(ev.clientX, ev.clientY);
      let [a, b] = [Math.min(start, end), Math.max(start, end)];
      while (a < b && !word(a)) a++;
      while (b > a && !word(b)) b--;
      show(paint(base, a, b));
    });
    on('pointerup', () => {
      till.abort();
      if (!moved && line) whole(line);
    });
    // Палец повёл страницу, а не маркер
    on('pointercancel', () => {
      till.abort();
      show(base);
    });
  });

  // С клавиатуры: стрелками по предложениям, пробелом или Enter отметить
  let at = 0;
  lines[0].tabIndex = 0;
  const go = (to: number) => {
    lines[at].tabIndex = -1;
    at = Math.max(0, Math.min(lines.length - 1, to));
    lines[at].tabIndex = 0;
    lines[at].focus();
  };
  sheet.addEventListener('keydown', (e) => {
    const to = ({ ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: lines.length } as Record<string, number>)[e.key];
    if (to === undefined && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (to === undefined) whole(lines[at]);
    else go(to);
  });

  // Цвет есть только у маркера: выбрали цвет, значит, взяли маркер
  kit.addEventListener('change', (e) => {
    if ((e.target as HTMLInputElement).name === 'color') kit.querySelector<HTMLInputElement>('[value=highlight]')!.checked = true;
  });

  $<HTMLFormElement>('answer').addEventListener('submit', (e) => {
    e.preventDefault();
    const field = (e.target as HTMLFormElement).querySelector('input')!;
    const text = field.value.trim();
    if (!text) return;
    const [item, who, what] = ['li', 'b', 'p'].map((x) => document.createElement(x));
    who.textContent = say('You');
    what.textContent = text;
    item.append(who, what);
    talk.append(item);
    // Карточке не нужно расти без конца
    if (talk.children.length > 4) talk.children[2].remove();
    field.value = '';
    show(looks);
  });
  undo.addEventListener('click', () => {
    talk.innerHTML = said;
    show(first);
    sheet.querySelector<HTMLElement>('[tabindex="0"]')!.focus({ preventScroll: true });
  });
}

/* ---------- Конструктор ---------- */

{
  const form = $<HTMLFormElement>('stamp-form');
  const modes = $('modes');
  const stuck = $('stuck');
  const bill = $('bill');
  let turn = 0;
  let old: string[] = [];

  const draw = async (px: number) => {
    const my = ++turn;
    const { imprint } = await import('./stamp');
    const f = new FormData(form);
    const url = await imprint({ ring: String(f.get('ring')), ring2: say('paper and board * Bristol'), center: String(f.get('center')), color: String(f.get('ink')) }, px);
    if (my !== turn) return URL.revokeObjectURL(url);
    await Promise.all(all<HTMLImageElement>('[data-imprint]').map((i) => { i.src = url; return i.decode().catch(() => {}); }));
    ink = url;
    // Оттиски на договоре ещё держат прежние картинки
    old.push(url);
    const used = new Set(all<HTMLImageElement>('.imprint').map((i) => i.src));
    old = old.filter((u) => u === url || used.has(u) || (URL.revokeObjectURL(u), false));
  };
  let later = 0;
  form.addEventListener('input', (e) => {
    if ((e.target as HTMLInputElement).name === 'mode') return;
    void draw(420);
    clearTimeout(later);
    later = window.setTimeout(() => void draw(840), 350);
  });
  modes.addEventListener('change', (e) => stuck.style.setProperty('--mode', (e.target as HTMLInputElement).value));

  const place = (x: number, y: number) => {
    stuck.style.left = `${Math.min(98, Math.max(2, x))}%`;
    stuck.style.top = `${Math.min(98, Math.max(2, y))}%`;
  };
  const now = () => {
    const [r, s] = [bill.getBoundingClientRect(), stuck.getBoundingClientRect()];
    return [((s.left + s.width / 2 - r.left) / r.width) * 100, ((s.top + s.height / 2 - r.top) / r.height) * 100] as const;
  };
  stuck.addEventListener('pointerdown', (e) => {
    const [x, y] = now();
    const r = bill.getBoundingClientRect();
    const [sx, sy] = [e.clientX, e.clientY];
    stuck.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => place(x + ((m.clientX - sx) / r.width) * 100, y + ((m.clientY - sy) / r.height) * 100);
    stuck.addEventListener('pointermove', move);
    const stop = () => stuck.removeEventListener('pointermove', move);
    stuck.addEventListener('pointerup', stop, { once: true });
    stuck.addEventListener('pointercancel', stop, { once: true });
  });
  stuck.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2.5], ArrowDown: [0, 2.5] }[e.key];
    if (!d) return;
    e.preventDefault();
    const [x, y] = now();
    place(x + d[0], y + d[1]);
  });
}

/* ---------- Подписи от других ---------- */

{
  const spots = all<HTMLButtonElement>('.spot', $('note'));
  const rows = all('#signers li span');
  spots.forEach((s, i) => s.addEventListener('click', () => {
    const on = s.getAttribute('aria-pressed') !== 'true';
    s.setAttribute('aria-pressed', String(on));
    rows[i].textContent = on ? say('signed') : say('waiting');
  }));
}

/* ---------- Поиск по скану ---------- */

/** Слово и его место на листе в процентах: x, y, ширина, высота */
interface Scan { width: number; height: number; words: [string, number, number, number, number][] }
{
  const layer = $('scan-words');
  const form = $<HTMLFormElement>('scan-form');
  const input = form.querySelector('input')!;
  const count = $('scan-count');
  const scan = await import.meta.glob<Scan>('./scan.*.json', { import: 'default' })[`./scan.${lang}.json`]!();
  const words = scan.words;
  const ratio = scan.height / scan.width;

  // Настоящий текстовый слой: слова лежат там, где их нашло распознавание
  let filled = false;
  const lay = () => {
    if (filled) return;
    filled = true;
    const spans = words.map(([t, x, y, , h]) => {
      const s = document.createElement('span');
      s.textContent = t + ' ';
      s.style.cssText = `left:${x}%;top:${y}%;font-size:${h * ratio}cqw`;
      return s;
    });
    layer.append(...spans);
    const box = layer.getBoundingClientRect().width;
    const wide = spans.map((s) => s.getBoundingClientRect().width);
    spans.forEach((s, i) => { s.style.transform = `scaleX(${(((words[i][3] / 100) * box) / Math.max(1, wide[i])) * 1.02})`; });
  };

  // Точки над «ё» и чёрточки над чужими буквами искать не мешают. Число букв от этого не меняется
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  let line = '';
  const starts = words.map(([t]) => { const at = line.length; line += norm(t) + ' '; return at; });
  const find = () => {
    const q = norm(input.value).trim().replace(/\s+/g, ' ');
    all('i', layer).forEach((i) => i.remove());
    if (!q) { count.textContent = ''; return; }
    let n = 0;
    for (let at = line.indexOf(q); at >= 0; at = line.indexOf(q, at + q.length)) {
      n++;
      words.forEach(([t, x, y, w, h], i) => {
        const [a, b] = [Math.max(0, at - starts[i]), Math.min(t.length, at + q.length - starts[i])];
        if (a >= b) return;
        const mark = document.createElement('i');
        mark.style.cssText = `left:${x + (w * a) / t.length - 0.2}%;top:${y - h * 0.12}%;width:${(w * (b - a)) / t.length + 0.4}%;height:${h * 1.24}%`;
        layer.append(mark);
      });
    }
    count.textContent = n ? say('Matches: {0}', n) : say('Not on this scan. Try a part of the word.');
  };
  input.addEventListener('input', find);
  form.querySelector('.tries')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    input.value = b.textContent!;
    find();
    // На телефоне вместе с курсором открылась бы клавиатура и закрыла найденное
    if (matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true });
  });
  find();
  new IntersectionObserver((list, me) => { if (list.some((x) => x.isIntersecting)) { me.disconnect(); lay(); } }, { rootMargin: '400px' }).observe(layer);
}

/* ---------- Меню и поиск инструмента ---------- */

{
  const nav = $('menu');
  const link = (e: Event) => (e.target as HTMLElement).closest('a');
  if ('popover' in HTMLElement.prototype) {
    nav.addEventListener('click', (e) => { if (link(e) && nav.matches(':popover-open')) nav.hidePopover(); });
  } else {
    // Браузер старше поповера. Меню и здесь закрывают ссылка, касание мимо и клавиша Esc
    const button = document.querySelector<HTMLElement>('.menu')!;
    const show = (on: boolean) => { nav.classList.toggle('open', on); button.setAttribute('aria-expanded', `${on}`); };
    show(false);
    button.addEventListener('click', () => show(!nav.classList.contains('open')));
    nav.addEventListener('click', (e) => { if (link(e)) show(false); });
    document.addEventListener('pointerdown', (e) => { if (![nav, button].some((x) => x.contains(e.target as Node))) show(false); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !nav.classList.contains('open')) return;
      show(false);
      button.focus();
    });
  }
}

{
  const phone = matchMedia('(max-width: 620px)');
  const fold = () => all<HTMLDetailsElement>('details', $('tools-all')).forEach((d) => {
    d.open = !phone.matches;
    d.querySelector('summary')!.tabIndex = phone.matches ? 0 : -1;
  });
  fold();
  phone.addEventListener('change', fold);

  const input = $('tools-form').querySelector('input')!;
  const groups = $('tools-all');
  const found = $('tools-found');
  const none = $('tools-none');
  const list = all<HTMLAnchorElement>('a', groups).map((a) => ({ a, title: a.textContent!.trim(), words: a.dataset.words ?? '', lead: a.dataset.lead ?? '', tile: a.closest('details')!.style.getPropertyValue('--tile') }));
  input.addEventListener('input', () => {
    const q = input.value.trim();
    const hits = q ? rank(list, q) : [];
    groups.hidden = !!q;
    found.hidden = !hits.length;
    none.hidden = !q || !!hits.length;
    found.replaceChildren(...hits.map((h) => {
      const li = document.createElement('li');
      li.style.setProperty('--tile', h.tile);
      const a = h.a.cloneNode(true) as HTMLAnchorElement;
      const p = document.createElement('p');
      p.textContent = h.lead;
      const text = document.createElement('div');
      text.append(a.querySelector('a > span:last-child')!, p);
      a.append(text);
      li.append(a);
      return li;
    }));
  });
  $<HTMLFormElement>('tools-form').addEventListener('submit', (e) => {
    e.preventDefault();
    found.querySelector('a')?.click();
  });
}

// С ним программа откроется сразу готовой к работе без интернета
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register(`${root}sw.js`).catch(() => {});

/* ---------- Файл уходит в программу ---------- */

{
  const state = $('drop-state');
  const open = async (files: Brought[]) => {
    if (!files.length) return;
    state.textContent = files.length === 1 ? say('Opening “{0}”', files[0].file.name) : say('Opening {0} files', files.length);
    const list = await Promise.all(files.map(async ({ file, handle }) => ({ name: file.name, handle, bytes: await file.arrayBuffer().then((b) => new Uint8Array(b), () => null) })));
    const bad = list.find((x) => !x.bytes?.length);
    if (bad) {
      state.textContent = bad.bytes
        ? say('“{0}” is empty, there is nothing to open.', bad.name)
        : say('Could not read “{0}”. Check that the file is still there, downloaded from the cloud and not in use by another program.', bad.name);
      return;
    }
    const taken = await import('@/app/incoming').then(({ leave }) => leave(list.flatMap(({ bytes, ...x }) => (bytes ? [{ ...x, bytes }] : [])))).catch(() => false);
    if (taken) location.href = `${root}app.html`;
    else state.textContent = say('The browser did not let this page hand the file over. That happens in private windows. Open Listo and drop the file there.');
  };
  $('pick').addEventListener('click', () => {
    const i = document.createElement('input');
    i.type = 'file';
    i.multiple = true;
    i.hidden = true;
    i.addEventListener('change', () => { i.remove(); void open([...(i.files ?? [])].map((file) => ({ file }))); });
    i.addEventListener('cancel', () => i.remove());
    // Поле, которого нет на странице, браузер может убрать из памяти, пока человек выбирает, и выбор пропадёт
    document.body.append(i);
    i.click();
  });
  let depth = 0;
  const has = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  const show = (on: boolean) => document.body.classList.toggle('dropping', on);
  document.addEventListener('dragenter', (e) => { if (has(e)) { depth++; show(true); } });
  document.addEventListener('dragleave', (e) => { if (has(e) && --depth <= 0) { depth = 0; show(false); } });
  document.addEventListener('dragover', (e) => { if (has(e)) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!has(e)) return;
    e.preventDefault();
    depth = 0;
    show(false);
    // Папки раскрываем так же, как на столе
    void brought(e.dataTransfer!).then(({ list, folders }) => {
      if (folders && !list.length) state.textContent = say('There are no files in this folder that Listo can open.');
      return open(list);
    }, () => { state.textContent = say('This folder could not be read.'); });
  });
}
