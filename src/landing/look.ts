// Язык и тема страницы. Они общие с программой, поэтому лежат под тем же именем, что и её настройки.
import type { Lang } from '@/i18n/list';
import { watchTaps } from '@/ui/taps';

export const lang = document.documentElement.lang as Lang;
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const all = <T extends HTMLElement>(q: string, from: ParentNode = document) => [...from.querySelectorAll<T>(q)];
export const calm = matchMedia('(prefers-reduced-motion: reduce)');
watchTaps();

const KEY = 'listo.settings';
const read = (): { theme?: string; lang?: string } => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };
const keep = (patch: object) => { try { localStorage.setItem(KEY, JSON.stringify({ ...read(), ...patch })); } catch { /* личный режим: выбор проживёт до перезагрузки */ } };
const night = matchMedia('(prefers-color-scheme: dark)');
const button = $<HTMLButtonElement>('theme');
const radios = all<HTMLInputElement>('#themes input');
let theme = read().theme ?? 'system';

const paint = () => {
  const dark = theme === 'system' ? night.matches : theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  button.setAttribute('aria-pressed', String(dark));
  for (const r of radios) r.checked = r.value === theme;
  all<HTMLMetaElement>('meta[name=theme-color]').forEach((m) => { m.content = dark ? '#000000' : '#f5f5f7'; });
};
const wear = (next: string) => {
  theme = next;
  keep({ theme });
  // Плавная смена там, где браузер умеет
  if (calm.matches || !document.startViewTransition) paint();
  else document.startViewTransition(paint);
};
button.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  wear(next === (night.matches ? 'dark' : 'light') ? 'system' : next);
});
$('themes').addEventListener('change', (e) => wear((e.target as HTMLInputElement).value));
night.addEventListener('change', paint);
window.addEventListener('storage', (e) => { if (e.key === KEY) { theme = read().theme ?? 'system'; paint(); } });
paint();

document.addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest('a');
  if (!a) return;
  if (a.dataset.lang) {
    keep({ lang: a.dataset.lang });
    // Раздел, который человек читал, остаётся на месте и на другом языке
    if (location.hash) a.href = a.href.split('#')[0] + location.hash;
  } else if (a.href.includes('app.html') && !read().lang) keep({ lang });
});

/* Список языков закрывается сам: щелчком мимо, клавишей Esc и когда с него ушли клавишей Tab */
{
  const box = $<HTMLDetailsElement>('tongue');
  const away = (e: Event) => { if (!box.contains((e as FocusEvent).relatedTarget as Node ?? e.target as Node)) box.open = false; };
  document.addEventListener('pointerdown', away);
  box.addEventListener('focusout', (e) => { if (e.relatedTarget) away(e); });
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !box.open) return;
    box.open = false;
    box.querySelector('summary')!.focus();
  });
}
