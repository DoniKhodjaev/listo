// Музыка длинного ролика. Тема — пять нот, по одной на букву имени: сначала тихо над бумагой, в конце во весь голос.
import { click } from '../noises';
import { FULL, GROOVE, kick, play, type Bar } from '../sound';
import { hiss, hz, swell, tone, type Desk } from '../synth';

/** Л-и-с-т-о */
export const MOTIF = [74, 76, 78, 81, 86];

/** Мягкое пианино: молоточек через войлок */
function felt(d: Desk, at: number, note: number, gain = 0.2, long = 2.8): void {
  const to = [d.music, d.room];
  tone(d, to, { at, long, freq: hz(note), gain, attack: 0.012 });
  tone(d, to, { at, long: long * 0.7, freq: hz(note), type: 'triangle', gain: gain * 0.4, attack: 0.01, cut: [1700, 300], detune: 4 });
  tone(d, to, { at, long: long * 0.4, freq: hz(note) * 2, gain: gain * 0.2, attack: 0.008 });
  hiss(d, to, { at, long: 0.03, freq: 700, q: 0.7, gain: gain * 0.25 });
}
const low = (d: Desk, start: number, list: [number, number][], gain = 0.2) => { for (const [at, n] of list) felt(d, start + at, n, gain, 3.2); };

const drone = (d: Desk, at: number, end: number, notes: number[], gain: number, cut: [number, number], up = 0) => notes.forEach((n, i) => swell(d, d.fx, { at, end, freq: hz(n), to: hz(n + up), gain, cut, pan: [0, -0.45, 0.45][i % 3] }));
const rise = (d: Desk, to: number, long: number, gain = 0.13) => hiss(d, [d.fx, d.room], { at: to - long, long, freq: 600, to: 7500, q: 0.8, gain, shape: [[0.96, 1], [1, 0]] });
const bells = (d: Desk, at: number, step: number, gain: number) => MOTIF.forEach((n, i) => {
  const to = [d.fx, d.room, d.echo];
  tone(d, to, { at: at + i * step, long: 1.5, freq: hz(n), gain: 0.12 * gain, attack: 0.002, pan: i * 0.2 - 0.4 });
  tone(d, to, { at: at + i * step, long: 0.6, freq: hz(n) * 2.01, gain: 0.045 * gain, attack: 0.001, pan: i * 0.2 - 0.4 });
});

export function tune(d: Desk): void {
  // Бумага: одно пианино и много воздуха
  low(d, 0, [[2, 38], [3, 45], [4, 35], [5, 42], [6, 31], [7, 43], [8, 33], [9, 45], [10, 38], [11, 45], [12, 35], [14, 31], [15, 33]], 0.075);
  low(d, 0, [[2, 78], [3, 76], [3.5, 74], [4, 81], [5, 78], [6, 76], [6.5, 78], [7, 74], [8, 76], [10, 78], [10.5, 81], [11, 86], [12, 83], [14, 81], [14.5, 78], [15, 76]], 0.07);

  // Файл: пианино молчит, тикают часы, гул растёт вместе с кучей табличек
  for (let t = 17.5; t < 22; t += 0.5) click(d, t, t % 1 ? 0.7 : 0.45, t % 1 ? 2000 : 1500);
  drone(d, 17, 27, [26, 38, 39, 45], 0.085, [110, 1500], 5);
  for (const t of [22, 23, 24, 24.5, 25, 25.5, 26, 26.25, 26.5, 26.75]) kick(d, t, 0.5 + (t - 22) * 0.1);
  rise(d, 27, 3, 0.2);
  // «Хватит»: тишина наступает сразу, без эха
  d.hall.gain.setValueAtTime(0.55, 26.98);
  d.hall.gain.linearRampToValueAtTime(0, 27);
  d.hall.gain.setValueAtTime(0.55, 28.97);

  play(d, 29, [[0, ['pad', 'high']]]);
  bells(d, 31, 0.125, 1);
  play(d, 31, [
    [0, GROOVE], [1, FULL],
    // Отметить
    [2, ['pluck', 'bass', 'kick', 'hat']], [3, ['pluck', 'bass', 'kick', 'hat', 'snap']], [0, FULL], [1, FULL], [2, ['pad', 'pluck', 'bass', 'hat']],
    // Подписать: просторно, удар печати приходится на сильную долю
    [0, ['pad', 'arp', 'sub']], [3, ['pad', 'arp', 'sub', 'hat', 'roll']], [2, ['pad', 'arp', 'sub', 'half', 'hat']], [1, ['pad', 'pluck', 'sub', 'half', 'hat']],
    [0, ['pad', 'arp', 'high', 'sub']], [3, ['pad', 'arp', 'sub', 'half', 'hat']],
    // Исправить: сухо и бойко
    [1, ['stab', 'bass', 'kick', 'hat']], [2, ['stab', 'bass', 'kick', 'hat', 'snap']], [0, [...GROOVE, 'stab']], [3, FULL], [2, ['pad', 'pluck', 'bass', 'hat', 'roll']],
    // Скан, стена языков, слово
    [0, ['pad', 'arp', 'sub']], [1, ['pad', 'arp', 'pulse', 'hat']], [2, ['pad', 'pluck', 'bass', 'kick', 'shaker']], [3, ['pad', 'pluck', 'bass', 'kick', 'shaker', 'snap', 'roll']],
    [0, [...FULL, 'stab']], [1, [...FULL, 'stab', 'roll']], [2, ['pad', 'arp', 'high', 'sub']], [3, ['pad', 'arp', 'sub', 'hat']],
  ]);
  // Стопка: вихрь длится полтора такта, и бит возвращается с её ударом о стол
  play(d, 83, [[1, ['sub', 'arp', 'shaker', 'roll']]], 6);
  play(d, 86, [[2, GROOVE]], 2);
  play(d, 87, [[0, FULL], [1, FULL]]);
  play(d, 91, [[2, GROOVE]], 1);
  play(d, 91.5, [[2, ['pad', 'arp', 'high', 'sub']]], 3);
  play(d, 93, [[3, ['pad', 'arp', 'sub', 'shaker', 'hat', 'roll']]]);
  // Плитки и число 95
  play(d, 95, [[0, ['pad', 'pluck', 'bass', 'kick', 'hat', 'shaker']]]);
  play(d, 97, [[1, ['pad', 'pluck', 'roll']]], 2);
  play(d, 98, [[2, FULL]], 2);
  play(d, 99, [[0, FULL], [1, FULL], [2, ['stab', 'bass', 'kick', 'hat', 'snap']], [3, ['stab', 'bass', 'kick', 'hat', 'snap', 'shaker', 'roll']]]);

  // Чужой сервер: минор, пульс и гул, который проглатывают вместе с листом
  low(d, 107, [[0.5, 35], [1.5, 74], [2, 73], [2.5, 66]], 0.08);
  drone(d, 107.5, 113.7, [23, 35, 42, 50], 0.07, [140, 1100]);
  for (let i = 0; i < 15; i++) kick(d, 110 + i * 0.25, 0.25 + i * 0.035);
  rise(d, 113.7, 2, 0.16);
  // Здесь файл дома: тепло возвращается, а с выключенным интернетом музыка только на миг уходит под воду
  low(d, 115.5, [[0, 81], [0.5, 78], [1, 74]], 0.1);
  play(d, 115.5, [[2, ['pad', 'arp', 'pulse']], [3, ['pad', 'pluck', 'bass', 'kick', 'hat']], [0, FULL]]);
  play(d, 121.5, [[1, [...FULL, 'roll']]], 3);
  const f = d.tone.frequency;
  f.setValueAtTime(19000, 118.5);
  f.exponentialRampToValueAtTime(250, 118.68);
  f.setValueAtTime(250, 119.7);
  f.exponentialRampToValueAtTime(1500, 120.55);
  f.exponentialRampToValueAtTime(19000, 120.8);
  // Вместе с музыкой глохнет и зал, иначе эхо остаётся звонким
  const h = d.hall.gain;
  h.setValueAtTime(0.55, 118.5);
  h.linearRampToValueAtTime(0.05, 118.62);
  h.setValueAtTime(0.05, 119.7);
  h.linearRampToValueAtTime(0.55, 120.8);

  // Сколько стоит: вопрос почти без музыки, потом четыре коротких такта, по одному на каждый ноль
  play(d, 123, [[2, ['pluck', 'hat']]], 3);
  play(d, 125.5, [[3, ['pad', 'high', 'arp']]]);
  play(d, 127.5, [[0, GROOVE], [1, GROOVE], [2, FULL], [3, [...FULL, 'roll']]], 3);
  // Лист снова на столе: та же мелодия, что в начале, но уже не одна
  low(d, 133.5, [[0, 78], [1, 76], [1.5, 74], [2, 81], [3, 78], [0, 38], [1, 45], [2, 35], [3, 42]], 0.1);
  play(d, 133.5, [[0, ['pad']], [1, ['pad', 'arp', 'high']]]);
  low(d, 137.5, [[0, 76], [0, 33], [0.5, 81]], 0.1);
  play(d, 137.5, [[3, ['pad', 'roll']]], 3);
  rise(d, 139, 1.2);
  bells(d, 139, 0.125, 1.1);
  play(d, 139, [[0, FULL]]);
  play(d, 141, [[2, ['pad', 'pluck', 'bass', 'kick', 'snap', 'roll']]], 2);
  bells(d, 142, 0.045, 1.2);
  const last: Bar[] = [[0, ['pad', 'high', 'pluck', 'sub']], [0, ['pad', 'high', 'sub']], [0, ['pad']]];
  play(d, 142, last);
}
