// Страница программы в Microsoft Store: node scripts/listing.mjs <таблица.csv>
// Partner Center отдаёт таблицу со всеми полями страницы (Export listings). Сюда она приходит пустой, а уходит с текстами
// из desktop/store/listing.json и путями к кадрам, которые снимает npm run shots -- store. Папку media/store загружают
// обратно целиком: Import listings, Import folder. Столбцы Field, ID и Type магазин менять запрещает.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Кадры в том порядке, в котором их увидят на странице */
export const PICTURES = ['1-editor', '2-viewer', '3-pages', '4-measure', '5-workflow', '6-tools'];
const LOCALE = { en: 'en-us', es: 'es-es', de: 'de-de', fr: 'fr-fr', pt: 'pt-br', ru: 'ru-ru' };
const FOLDER = 'media/store';

/** Ячейки таблицы: внутри кавычек могут быть и запятые, и переносы строк */
export function table(csv) {
  const rows = [[]];
  let cell = '', quoted = false;
  const s = csv.replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === '\n') {
      rows.at(-1).push(cell);
      cell = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') cell += c;
  }
  if (cell || rows.at(-1).length) rows.at(-1).push(cell);
  return rows.filter((r) => r.length);
}

/** Что стоит в поле на этом языке. undefined: поле не наше, в нём остаётся то, что было */
function valueOf(field, lang, page) {
  const [, name, n] = /^(.*?)(\d*)$/.exec(field);
  const nth = (list) => list[n - 1] ?? '';
  if (field === 'Description') return page.text.join('\r\n');
  if (field === 'ShortDescription') return page.short;
  if (field === 'CopyrightTrademarkInformation') return '© 2026 Doniyor Khodjaev';
  if (field === 'AdditionalLicenseTerms') return 'https://openlisto.com/terms.html';
  if (field === 'StoreLogo300x300') return 'store/icon.png';
  if (name === 'Feature') return nth(page.features);
  if (name === 'SearchTerm') return nth(page.terms);
  if (name === 'DesktopScreenshot') return n > PICTURES.length ? '' : `store/${lang}/${PICTURES[n - 1]}.png`;
  if (name === 'DesktopScreenshotCaption') return nth(page.captions);
}

/** Таблица с нашими текстами и поля, которых в ней не нашлось */
export function fill(csv, pages) {
  const rows = table(csv);
  const [head, ...fields] = rows;
  for (const [lang, page] of Object.entries(pages)) {
    let at = head.findIndex((x) => x.toLowerCase() === LOCALE[lang]);
    if (at < 0) at = head.push(LOCALE[lang]) - 1;
    for (const row of fields) {
      while (row.length < head.length) row.push('');
      row[at] = valueOf(row[0], lang, page) ?? row[at];
    }
  }
  const one = Object.values(pages)[0];
  const ours = ['Description', 'ShortDescription', 'StoreLogo300x300', ...one.features.map((_, i) => `Feature${i + 1}`), ...one.terms.map((_, i) => `SearchTerm${i + 1}`),
    ...PICTURES.flatMap((_, i) => [`DesktopScreenshot${i + 1}`, `DesktopScreenshotCaption${i + 1}`])];
  const there = new Set(fields.map(([x]) => x));
  const cell = (x) => (/[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
  return { csv: `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`, missing: ours.filter((x) => !there.has(x)) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const from = process.argv[2];
  if (!from) throw new Error('Нужна таблица из Partner Center: node scripts/listing.mjs <таблица.csv>');
  const pages = JSON.parse(readFileSync('desktop/store/listing.json', 'utf8'));
  const lost = Object.keys(pages).flatMap((l) => PICTURES.map((p) => `${FOLDER}/${l}/${p}.png`)).concat(`${FOLDER}/icon.png`).filter((f) => !existsSync(f));
  if (lost.length) throw new Error(`Нет кадров, снимите их: npm run shots -- store\n${lost.join('\n')}`);
  const { csv, missing } = fill(readFileSync(from, 'utf8'), pages);
  const to = path.join(FOLDER, 'listing.csv');
  writeFileSync(to, csv);
  console.log(`${to}: ${Object.keys(pages).length} языков`);
  if (missing.length) console.log(`В таблице нет полей, эти тексты вставьте вручную: ${missing.join(', ')}`);
}
