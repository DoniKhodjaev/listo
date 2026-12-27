// План квартиры для кадра с измерениями: лист A4 в масштабе 1:50. Квартира вымышлена.
const WORDS = {
  en: ['Apartment plan', 'Scale 1:50', 'Living room', 'Kitchen', 'Bedroom', 'Study', 'Hall', 'Bathroom'],
  es: ['Plano del piso', 'Escala 1:50', 'Salón', 'Cocina', 'Dormitorio', 'Estudio', 'Entrada', 'Baño'],
  de: ['Wohnungsgrundriss', 'Maßstab 1:50', 'Wohnzimmer', 'Küche', 'Schlafzimmer', 'Arbeitszimmer', 'Flur', 'Bad'],
  fr: ['Plan de l’appartement', 'Échelle 1:50', 'Salon', 'Cuisine', 'Chambre', 'Bureau', 'Entrée', 'Salle de bains'],
  pt: ['Planta do apartamento', 'Escala 1:50', 'Sala de estar', 'Cozinha', 'Quarto', 'Escritório', 'Hall', 'Banheiro'],
  ru: ['План квартиры', 'Масштаб 1:50', 'Гостиная', 'Кухня', 'Спальня', 'Кабинет', 'Прихожая', 'Ванная'],
};
/** Метр на листе в миллиметрах и угол первой комнаты */
export const METRE = 20, LEFT = 38, TOP = 34;
const X = (m) => +(LEFT + m * METRE).toFixed(2), Y = (m) => +(TOP + m * METRE).toFixed(2), L = (m) => +(m * METRE).toFixed(2);

const room = (x, y, w, h) => `<rect x="${X(x)}" y="${Y(y)}" width="${L(w)}" height="${L(h)}" fill="#fff"/>`;
/** Вещь в комнате: контур тоньше стен */
const thing = (x, y, w, h, r = 0.06) => `<rect x="${X(x)}" y="${Y(y)}" width="${L(w)}" height="${L(h)}" rx="${L(r)}"/>`;
const round = (x, y, r, r2 = r) => `<ellipse cx="${X(x)}" cy="${Y(y)}" rx="${L(r)}" ry="${L(r2)}"/>`;
const line = (x1, y1, x2, y2) => `<path d="M${X(x1)} ${Y(y1)}L${X(x2)} ${Y(y2)}"/>`;
/** Окно в наружной стене толщиной 0,3 м */
const pane = (x, y, w, h) => `<rect x="${X(x)}" y="${Y(y)}" width="${L(w)}" height="${L(h)}" fill="#fff" stroke-width=".25"/>${w > h ? line(x, y + h / 2, x + w, y + h / 2) : line(x + w / 2, y, x + w / 2, y + h)}`;
/** Дверь: проём в стене, полотно и след, который оно оставляет. Петли в точке x, y, полотно смотрит на (dx, dy), проём идёт в сторону (gx, gy) */
const door = (x, y, dx, dy, gx, gy, w = 0.8, wall = 0.1) => {
  const hole = gx ? [Math.min(x, x + gx * w), dy > 0 ? y - wall : y, w, wall] : [dx > 0 ? x - wall : x, Math.min(y, y + gy * w), wall, w];
  const turn = dx * gy - dy * gx > 0 ? 1 : 0;
  return `<rect x="${X(hole[0])}" y="${Y(hole[1])}" width="${L(hole[2])}" height="${L(hole[3])}" fill="#fff" stroke="none"/>
<path d="M${X(x)} ${Y(y)}L${X(x + dx * w)} ${Y(y + dy * w)}A${L(w)} ${L(w)} 0 0 ${turn} ${X(x + gx * w)} ${Y(y + gy * w)}"/>`;
};
/** Размерная линия с засечками */
const size = (a, b, at, flat) => {
  const tick = (m) => (flat ? `M${X(m) - 1} ${at + 1}l2 -2M${X(m)} ${at + 2.5}V${TOP - 8}` : `M${at - 1} ${Y(m) + 1}l2 -2M${at + 2.5} ${Y(m)}H${LEFT - 8}`);
  const text = ((b - a) * 1000).toFixed(0);
  const mid = flat ? [X((a + b) / 2), at - 1.6] : [at - 1.6, Y((a + b) / 2)];
  return `<path d="${flat ? `M${X(a)} ${at}H${X(b)}` : `M${at} ${Y(a)}V${Y(b)}`}${tick(a)}${tick(b)}"/><text class="n" x="${mid[0]}" y="${mid[1]}"${flat ? '' : ` transform="rotate(-90 ${mid.join(' ')})"`}>${text}</text>`;
};

export const planName = (lang) => `${WORDS[lang][0]}.pdf`;

export function plan(lang) {
  const [title, scale, living, kitchen, bedroom, study, hall, bath] = WORDS[lang];
  const name = (x, y, text) => `<text x="${X(x)}" y="${Y(y)}">${text}</text>`;
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><style>@page { size: 297mm 210mm; margin: 0 } body { margin: 0 } svg { display: block; width: 297mm; height: 209.5mm }
text { font: 3.7px Arial, 'Liberation Sans', sans-serif; fill: #1d1d1f; stroke: none; text-anchor: middle } .n { font-size: 2.9px; fill: #4a4a4f }</style>
<svg viewBox="0 0 297 209.5" fill="none" stroke="#4a4a4f" stroke-width=".25" stroke-linejoin="round">
<rect x="${X(-0.3)}" y="${Y(-0.3)}" width="${L(11.8)}" height="${L(8.2)}" fill="#3a3a3c" stroke="none"/>
<g stroke="none">${room(0, 0, 5, 4.2)}${room(5.1, 0, 3, 4.2)}${room(8.2, 0, 3, 4.2)}${room(0, 4.3, 3.6, 3.3)}${room(3.7, 4.3, 4.4, 3.3)}${room(8, 4.3, 3.2, 1.1)}${room(8.2, 5.5, 3, 2.1)}</g>
${pane(1, -0.3, 2.6, 0.3)}${pane(5.8, -0.3, 1.6, 0.3)}${pane(8.9, -0.3, 1.6, 0.3)}${pane(-0.3, 5.2, 0.3, 1.5)}${pane(-0.3, 1.2, 0.3, 1.8)}
${door(4.8, 4.3, 0, 1, -1, 0)}${door(5.4, 4.3, 0, 1, 1, 0)}${door(3.6, 4.6, -1, 0, 0, 1)}${door(8.5, 5.5, 0, 1, 1, 0, 0.7)}${door(8.4, 4.2, 0, -1, 1, 0)}
<rect x="${X(5.4)}" y="${Y(7.6)}" width="${L(1)}" height="${L(0.3)}" fill="#fff" stroke="none"/><path d="M${X(5.4)} ${Y(7.6)}V${Y(6.6)}A${L(1)} ${L(1)} 0 0 1 ${X(6.4)} ${Y(7.6)}"/>
<g>${thing(0.25, 0.7, 0.95, 2.4, 0.12)}${thing(0.25, 0.95, 0.3, 1.9, 0.08)}${line(0.55, 1.9, 1.2, 1.9)}${thing(1.3, 1.4, 0.55, 1.1, 0.05)}${thing(4.55, 0.9, 0.4, 2, 0.03)}${thing(4.72, 1.25, 0.06, 1.3, 0.02)}${round(4.4, 3.7, 0.24)}</g>
<g>${thing(5.1, 0, 0.6, 3.1, 0)}${thing(5.7, 0, 2.4, 0.6, 0)}${thing(6.1, 0.1, 0.75, 0.4, 0.08)}${round(5.27, 1.45, 0.1)}${round(5.53, 1.45, 0.1)}${round(5.27, 1.8, 0.1)}${round(5.53, 1.8, 0.1)}${thing(6.55, 1.75, 0.8, 1.3, 0.05)}${thing(6.2, 1.9, 0.3, 0.4)}${thing(6.2, 2.5, 0.3, 0.4)}${thing(7.4, 1.9, 0.3, 0.4)}${thing(7.4, 2.5, 0.3, 0.4)}</g>
<g>${thing(9.15, 0.25, 1.9, 2.05, 0.08)}${thing(9.3, 0.35, 0.72, 0.42, 0.08)}${thing(10.18, 0.35, 0.72, 0.42, 0.08)}${line(9.15, 0.98, 11.05, 0.98)}${thing(8.6, 0.25, 0.45, 0.45)}${thing(9.4, 3.6, 1.8, 0.6, 0)}${line(10.3, 3.6, 10.3, 4.2)}</g>
<g>${thing(0.15, 5.2, 0.7, 1.5, 0.03)}${round(1.2, 5.95, 0.26)}${thing(0.25, 5.7, 0.3, 0.5, 0.02)}${thing(0.9, 7.2, 2.4, 0.4, 0)}${line(1.7, 7.2, 1.7, 7.6)}${line(2.5, 7.2, 2.5, 7.6)}</g>
<g>${thing(7.5, 5.7, 0.6, 1.9, 0)}${line(7.5, 6.65, 8.1, 6.65)}${round(4.4, 7.1, 0.26)}${thing(10.75, 4.3, 0.45, 1.1, 0)}</g>
<g>${thing(9.5, 6.85, 1.7, 0.75, 0.04)}${thing(9.6, 6.93, 1.5, 0.59, 0.25)}${thing(9.55, 5.5, 0.6, 0.48, 0.03)}${round(9.85, 5.75, 0.2, 0.14)}${thing(10.85, 5.75, 0.35, 0.4, 0.04)}${round(10.57, 5.95, 0.25, 0.19)}${thing(8.2, 6.95, 0.65, 0.65, 0.03)}${round(8.52, 7.28, 0.22)}</g>
${size(0, 5, 19, true)}${size(5, 8.1, 19, true)}${size(8.1, 11.2, 19, true)}${size(0, 4.2, 23, false)}${size(4.2, 7.6, 23, false)}
${name(2.9, 2.75, living)}${name(6.9, 3.65, kitchen)}${name(9.95, 3, bedroom)}${name(2.35, 6.35, study)}${name(4.7, 6.2, hall)}${name(9.75, 6.55, bath)}
<text x="${X(11.5)}" y="207.5" style="text-anchor:end;font-size:4.2px;font-weight:700">${title}</text><text x="${X(-0.3)}" y="207.5" style="text-anchor:start">${scale}</text>
</svg>`;
}
