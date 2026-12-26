// Картинки для README: полоса с числами и окна установщика. Рисует их make.mjs, а числа берёт из самой программы.

const RING = 'M16 5.8h4.3l5.9 5.9V16A10.2 10.2 0 1 1 16 5.8zm0 5.5a4.7 4.7 0 1 0 0 9.4 4.7 4.7 0 0 0 0-9.4z';
const FOLD = 'M20.3 5.8l5.9 5.9h-4.1a1.8 1.8 0 0 1-1.8-1.8z';
/** Ноль здесь — последняя буква названия, та же, что на значке */
const zero = `<svg viewBox="5.8 5.8 20.4 20.4"><path fill="var(--accent)" fill-rule="evenodd" d="${RING}"/><path fill="#9cc9ff" d="${FOLD}"/></svg>`;

const WORDS = {
  en: (n) => [
    [n.tools, 'tools', `${n.pdf} for&nbsp;PDF and&nbsp;${n.tools - n.pdf}&nbsp;for&nbsp;images`],
    [n.ocr, 'languages for scans', 'English and&nbsp;Russian are&nbsp;built&nbsp;in'],
    [n.mt, 'translation languages', 'download once, then&nbsp;work&nbsp;offline'],
    [n.blends, 'blend modes', 'for stamps, signatures and&nbsp;images'],
    [zero, 'files sent to a server', 'your&nbsp;computer does&nbsp;the&nbsp;work'],
  ],
  ru: (n) => [
    [n.tools, 'инструментов', `${n.pdf} для&nbsp;PDF и&nbsp;${n.tools - n.pdf}&nbsp;для&nbsp;картинок`],
    [n.ocr, 'языков для сканов', 'русский и&nbsp;английский уже&nbsp;внутри'],
    [n.mt, 'языков перевода', 'скачайте словарь, дальше&nbsp;без&nbsp;интернета'],
    [n.blends, 'видов наложения', 'для печатей, подписей и&nbsp;картинок'],
    [zero, 'файлов на сервере', 'всё считает ваш&nbsp;компьютер'],
  ],
};

const page = (lang, theme, css, body) => `<!doctype html><html lang="${lang}" data-theme="${theme}"><head><meta charset="utf-8"><link rel="stylesheet" href="/src/ui/tokens.css"><style>
  html, body { background: none; }
  ${css}</style></head><body><main>${body}</main></body></html>`;

/** Фон полупрозрачный, поэтому полоса подходит к любой теме GitHub */
export const highlights = (lang, theme, phone, n) => page(lang, theme, `
  main { display: grid; grid-template-columns: repeat(${phone ? 2 : 5}, minmax(0, 1fr)); gap: 28px ${phone ? 8 : 2}px; width: ${phone ? 360 : 860}px; padding: ${phone ? '32px 14px' : '40px 14px 36px'}; border-radius: 26px; background: ${theme === 'dark' ? 'rgb(255 255 255 / 0.065)' : 'rgb(0 0 30 / 0.04)'}; text-align: center; }
  ${phone ? 'div:last-child { grid-column: 1 / -1; }' : ''}
  b { display: block; font-size: 56px; line-height: 44px; font-weight: 700; letter-spacing: -0.045em; color: var(--ink); }
  b svg { display: inline-block; height: 0.75em; vertical-align: -0.011em; }
  h2 { margin-top: 16px; font-size: 15px; line-height: 20px; font-weight: 600; letter-spacing: -0.012em; white-space: nowrap; }
  p { margin-top: 5px; font-size: ${phone ? 14 : 13}px; line-height: 1.38; letter-spacing: -0.003em; color: var(--ink-2); text-wrap: balance; }`,
  WORDS[lang](n).map(([big, what, more]) => `<div><b>${big}</b><h2>${what}</h2><p>${more}</p></div>`).join(''));

/** Окна рисует сам установщик: ListoSetup.exe shots. Здесь они только встают в ряд, на телефоне хватит первого */
export const setup = (lang, theme, phone, dir) => page(lang, theme, `
  main { display: flex; width: ${phone ? 400 : 1000}px; }
  img { flex: 1; min-width: 0; }`,
  (phone ? ['ask'] : ['ask', 'work-43', 'done']).map((x) => `<img src="/@fs/${dir}/${lang}-${theme}-${x}.png">`).join(''));
