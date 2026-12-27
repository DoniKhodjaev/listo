// Шумы роликов: что звучит, когда на экране что-то происходит
import { dice, type Cue } from './kit';
import { hiss, hz, swell, tone, type Desk } from './synth';

type Noise = (d: Desk, c: Required<Cue>) => void;
export const click = (d: Desk, at: number, gain = 1, freq = 2600, pan = 0) => {
  hiss(d, [d.fx], { at, long: 0.012, freq, q: 2.4, gain: 0.5 * gain, pan, skip: at * 7 });
  tone(d, [d.fx], { at, long: 0.03, freq: freq * 0.45, to: freq * 0.3, type: 'triangle', gain: 0.07 * gain, attack: 0.001, pan });
};
export const SOUNDS: Record<string, Noise> = {
  // Чужое окно: короткий назойливый сигнал, каждый раз чуть другой
  nag(d, { at, gain, pan, pitch }) {
    const root = [76, 73, 78, 72, 79, 75, 71, 77][pitch % 8];
    for (const [i, n] of [root, root - 6].entries()) tone(d, [d.fx, d.room], { at: at + i * 0.075, long: 0.16, freq: hz(n), type: 'triangle', gain: 0.085 * gain, pan });
    hiss(d, [d.fx], { at, long: 0.05, freq: 900, q: 0.8, gain: 0.16 * gain, pan, skip: pitch });
  },
  suck(d, { at, long, gain }) {
    hiss(d, [d.fx, d.room], { at, long, freq: 300, to: 6500, q: 0.9, gain: 0.42 * gain, shape: [[0.2, 0.12], [0.92, 1], [1, 0]] });
    tone(d, [d.fx], { at, long, freq: 90, to: 700, gain: 0.09 * gain, attack: long * 0.85 });
  },
  whoosh(d, { at, long, gain, pan }) { hiss(d, [d.fx, d.room], { at, long, freq: 500, to: 3600, q: 0.8, gain: 0.26 * gain, pan, shape: [[0.65, 1], [1, 0]], skip: at }); },
  slide(d, { at, gain }) { hiss(d, [d.fx, d.room], { at, long: 0.32, freq: 2600, to: 900, q: 0.7, gain: 0.12 * gain, shape: [[0.25, 1], [1, 0]] }); },
  drop(d, { at, gain }) {
    tone(d, [d.fx], { at, long: 1.1, freq: 96, to: 38, bend: 0.35, gain: 0.62 * gain, attack: 0.003 });
    hiss(d, [d.fx, d.room], { at, long: 0.35, freq: 1400, to: 300, q: 0.5, gain: 0.24 * gain, shape: [[0.01, 1], [0.3, 0.25], [1, 0]] });
    for (const [i, n] of [86, 90, 93, 97].entries()) tone(d, [d.fx, d.room, d.echo], { at: at + 0.02 + i * 0.045, long: 1.4, freq: hz(n), gain: 0.05 * gain, pan: i * 0.3 - 0.45 });
  },
  hit(d, { at, gain }) {
    tone(d, [d.fx], { at, long: 0.5, freq: 110, to: 48, bend: 0.2, gain: 0.42 * gain, attack: 0.002 });
    hiss(d, [d.fx, d.room], { at, long: 0.16, freq: 1900, q: 0.6, gain: 0.2 * gain, shape: [[0.02, 1], [1, 0]] });
  },
  // Фломастер скользит по бумаге: шорох дрожит, как и рука
  marker(d, { at, long, gain }) {
    const roll = dice(at * 100);
    const shape: [number, number][] = Array.from({ length: 14 }, (_, i) => [(i + 1) / 15, 0.55 + roll() * 0.45]);
    hiss(d, [d.fx], { at, long, freq: 1900, to: 2700, q: 1.1, gain: 0.26 * gain, shape: [[0.02, 1], ...shape, [1, 0]], pan: -0.1 });
    hiss(d, [d.fx, d.room], { at, long, freq: 5200, to: 6400, q: 2, gain: 0.07 * gain, shape: [[0.05, 1], [0.9, 0.8], [1, 0]] });
  },
  pen(d, { at, long, gain }) {
    const roll = dice(9);
    const shape: [number, number][] = Array.from({ length: 26 }, (_, i) => [(i + 1) / 27, i % 3 === 2 ? 0.12 : 0.4 + roll() * 0.6]);
    hiss(d, [d.fx], { at, long, freq: 3300, to: 4300, q: 1.6, gain: 0.24 * gain, shape: [[0.01, 0.8], ...shape, [1, 0]], pan: 0.1 });
  },
  stamp(d, { at, gain }) {
    tone(d, [d.fx], { at, long: 0.26, freq: 170, to: 52, bend: 0.09, gain: 0.75 * gain, attack: 0.001 });
    hiss(d, [d.fx, d.room], { at, long: 0.07, freq: 700, q: 0.7, gain: 0.7 * gain, shape: [[0.02, 1], [1, 0]] });
    hiss(d, [d.fx], { at: at + 0.11, long: 0.12, freq: 3800, q: 0.8, gain: 0.05 * gain, shape: [[0.3, 1], [1, 0]] });
  },
  click(d, { at, gain, pan }) { click(d, at, gain, 2600, pan); click(d, at + 0.075, gain * 0.55, 3300, pan); },
  tap(d, { at, gain }) { tone(d, [d.fx, d.room], { at, long: 0.07, freq: 520, to: 240, bend: 0.04, gain: 0.2 * gain, attack: 0.001 }); hiss(d, [d.fx], { at, long: 0.015, freq: 1500, gain: 0.16 * gain }); },
  key(d, { at, gain, pitch }) { click(d, at, gain * 0.9, 1700 + ((pitch * 370) % 900)); tone(d, [d.fx], { at, long: 0.05, freq: 210, to: 120, gain: 0.14 * gain, attack: 0.001 }); },
  type(d, { at, long, gain }) { const roll = dice(at * 10); for (let t = 0; t < long; t += 0.045 + roll() * 0.05) SOUNDS.key(d, { at: at + t, gain: gain * (0.35 + roll() * 0.25), pitch: Math.floor(roll() * 9) } as Required<Cue>); },
  // Лампа сканера едет вдоль листа
  scan(d, { at, long, gain }) {
    const shape: [number, number][] = [[0.12, 1], [0.85, 1], [1, 0]];
    hiss(d, [d.fx, d.room], { at, long, freq: 700, to: 2100, q: 3, gain: 0.2 * gain, shape });
    for (const n of [57, 64]) tone(d, [d.fx, d.room], { at, long: long * 1.25, freq: hz(n), to: hz(n + 7), type: 'triangle', gain: 0.05 * gain, attack: long * 0.3 });
  },
  paper(d, { at, long, gain, pan }) { hiss(d, [d.fx, d.room], { at, long: Math.max(0.16, long), freq: 2300, to: 4200, q: 0.7, gain: 0.17 * gain, pan, shape: [[0.12, 1], [0.35, 0.35], [0.55, 0.7], [1, 0]], skip: at * 3 }); },
  // Счётчик: цифры сначала мелькают, потом замедляются
  count(d, { at, long, gain }) { for (let i = 0; i < 26; i++) click(d, at + long * (1 - (1 - i / 26) ** 0.4), gain * (0.3 + i * 0.012), 1900 + i * 45); },
  switch(d, { at, gain }) {
    click(d, at, 1.3 * gain, 1300);
    tone(d, [d.fx], { at, long: 0.14, freq: 150, to: 70, gain: 0.4 * gain, attack: 0.001 });
    tone(d, [d.fx, d.room], { at: at + 0.02, long: 0.75, freq: 420, to: 42, type: 'triangle', gain: 0.15 * gain });
  },
  message(d, { at, gain, pitch }) { for (const [i, n] of [81 + pitch, 88 + pitch].entries()) tone(d, [d.fx, d.room], { at: at + i * 0.09, long: 0.3, freq: hz(n), gain: 0.13 * gain }); },
  send(d, { at, gain }) { hiss(d, [d.fx, d.room], { at, long: 0.3, freq: 900, to: 5200, q: 1.2, gain: 0.18 * gain, shape: [[0.4, 1], [1, 0]] }); tone(d, [d.fx, d.room], { at: at + 0.06, long: 0.25, freq: 500, to: 1100, gain: 0.08 * gain }); },

  /* Для длинного ролика */

  // Старая лампа: мигнула, загорелась и тихо гудит
  lamp(d, { at, gain }) {
    for (const [t, long, k] of [[0, 0.07, 0.8], [0.14, 2.2, 1]] as const) {
      click(d, at + t, gain * k, 1500);
      for (const [i, f] of [100, 200, 300].entries()) tone(d, [d.fx, d.room], { at: at + t, long, freq: f, type: 'triangle', gain: (0.05 * gain * k) / (i + 1), attack: 0.01 });
    }
  },
  /** Лист планирует: воздух то с одной стороны, то с другой */
  flutter(d, { at, long, gain, pan }) { hiss(d, [d.fx, d.room], { at, long, freq: 480, to: 1500, q: 0.6, gain: 0.13 * gain, pan, shape: [[0.45, 1], [1, 0]], skip: at * 2 }); },
  pat(d, { at, gain, pan }) {
    hiss(d, [d.fx, d.room], { at, long: 0.09, freq: 1100, q: 0.6, gain: 0.2 * gain, pan, shape: [[0.04, 1], [1, 0]], skip: at });
    tone(d, [d.fx], { at, long: 0.12, freq: 150, to: 70, gain: 0.16 * gain, attack: 0.002, pan });
  },
  /** Строки проступают: частый тихий шелест */
  print(d, { at, long, gain }) { const roll = dice(at * 9 + 1); for (let t = 0; t < long; t += 0.018 + roll() * 0.03) hiss(d, [d.fx, d.room], { at: at + t, long: 0.012 + roll() * 0.012, freq: 3800 + roll() * 3600, q: 3, gain: (0.03 + roll() * 0.05) * gain, pan: roll() * 1.2 - 0.6, skip: roll() * 3 }); },
  // Стекло ложится на стол всем весом
  slam(d, { at, gain }) {
    SOUNDS.boom(d, { at, gain: gain * 0.9 } as Required<Cue>);
    hiss(d, [d.fx, d.room], { at, long: 0.05, freq: 1500, q: 0.5, gain: 0.7 * gain, shape: [[0.02, 1], [1, 0]] });
    for (const [i, f] of [912, 1487, 2231, 3420, 4875].entries()) tone(d, [d.fx, d.room], { at, long: 1.3 - i * 0.2, freq: f, gain: (0.075 - i * 0.011) * gain, attack: 0.001, pan: i % 2 ? 0.3 : -0.3 });
  },
  skid(d, { at, long, gain }) {
    hiss(d, [d.fx, d.room], { at, long, freq: 2900, to: 4300, q: 7, gain: 0.4 * gain, shape: [[0.08, 1], [0.8, 0.8], [1, 0]] });
    tone(d, [d.fx, d.room], { at, long, freq: 1750, to: 2300, type: 'triangle', gain: 0.03 * gain, attack: long * 0.3 });
  },
  /** Вещь стукнулась о стекло: чем больше pitch, тем она легче */
  clack(d, { at, gain, pan, pitch }) {
    const f = 380 * 2 ** (pitch / 3);
    click(d, at, gain * 0.9, 1500 + pitch * 260, pan);
    tone(d, [d.fx, d.room], { at, long: 0.09, freq: f, to: f * 0.7, type: 'triangle', gain: 0.24 * gain, attack: 0.001, pan });
    tone(d, [d.room], { at, long: 0.6, freq: 1487, gain: 0.05 * gain, attack: 0.001, pan });
  },
  boom(d, { at, gain }) {
    tone(d, [d.fx], { at, long: 1.7, freq: 82, to: 31, bend: 0.5, gain: 0.72 * gain, attack: 0.004 });
    tone(d, [d.fx], { at, long: 0.25, freq: 190, to: 60, bend: 0.1, gain: 0.3 * gain, attack: 0.001 });
    hiss(d, [d.fx, d.room], { at, long: 0.8, freq: 420, to: 120, q: 0.5, gain: 0.3 * gain, shape: [[0.01, 1], [0.2, 0.35], [1, 0]] });
  },
  // Осколки: сначала разом, потом звенят поодиночке
  glass(d, { at, gain }) {
    const roll = dice(23);
    hiss(d, [d.fx, d.room], { at, long: 0.42, freq: 5200, to: 3000, q: 0.5, gain: 0.5 * gain, shape: [[0.01, 1], [0.2, 0.4], [1, 0]] });
    for (let i = 0; i < 70; i++) { const t = roll() ** 2.2 * 1.7; tone(d, [d.fx, d.room], { at: at + t, long: 0.08 + roll() * 0.35, freq: 1900 + roll() * 5200, gain: 0.05 * gain * (1 - t / 2.2), attack: 0.001, pan: roll() * 1.8 - 0.9 }); }
  },
  /** Колокольчик на заданной ноте */
  bell(d, { at, long, gain, pan, pitch }) {
    const l = Math.max(long, 0.9);
    tone(d, [d.fx, d.room, d.echo], { at, long: l, freq: hz(pitch), gain: 0.13 * gain, attack: 0.002, pan });
    tone(d, [d.fx, d.room], { at, long: l * 0.5, freq: hz(pitch) * 2.01, gain: 0.05 * gain, attack: 0.001, pan });
    tone(d, [d.fx], { at, long: 0.07, freq: hz(pitch) * 4.1, gain: 0.03 * gain, attack: 0.001, pan });
  },
  /** Плитка или буква перевернулась */
  flap(d, { at, gain, pan, pitch }) {
    hiss(d, [d.fx, d.room], { at, long: 0.03, freq: 1500 + (pitch % 9) * 130, q: 1, gain: 0.32 * gain, pan, shape: [[0.05, 1], [1, 0]], skip: at * 5 });
    tone(d, [d.fx], { at, long: 0.045, freq: 420 + (pitch % 9) * 45, to: 260, type: 'triangle', gain: 0.1 * gain, attack: 0.001, pan });
  },
  /** Много переворотов подряд: pitch — сколько их */
  flaps(d, { at, long, gain, pan, pitch }) { const roll = dice(at * 7 + 2); for (let i = 0; i < pitch; i++) SOUNDS.flap(d, { at: at + long * ((i + roll() * 0.6) / pitch), gain: gain * (0.6 + roll() * 0.5), pan: pan || roll() * 1.4 - 0.7, pitch: Math.floor(roll() * 9) } as Required<Cue>); },
  // Ворох листов кружит: ветер и хлопки бумаги
  swarm(d, { at, long, gain }) {
    const roll = dice(31);
    hiss(d, [d.fx, d.room], { at, long, freq: 260, to: 900, q: 0.5, gain: 0.36 * gain, shape: [[0.25, 0.8], [0.6, 1], [1, 0]] });
    for (let i = 0; i < 60; i++) hiss(d, [d.fx, d.room], { at: at + long * roll() ** 0.8, long: 0.05 + roll() * 0.09, freq: 1300 + roll() * 2600, q: 0.8, gain: (0.05 + roll() * 0.09) * gain, pan: roll() * 1.8 - 0.9, skip: roll() * 3, shape: [[0.2, 1], [1, 0]] });
  },
  thump(d, { at, gain }) {
    tone(d, [d.fx], { at, long: 0.45, freq: 130, to: 42, bend: 0.14, gain: 0.8 * gain, attack: 0.001 });
    hiss(d, [d.fx, d.room], { at, long: 0.12, freq: 850, q: 0.5, gain: 0.7 * gain, shape: [[0.03, 1], [0.3, 0.3], [1, 0]] });
  },
  /** Карты сдают: чем дальше, тем чаще */
  deal(d, { at, long, gain }) { const roll = dice(17); for (let i = 0; i < 44; i++) hiss(d, [d.fx, d.room], { at: at + long * (i / 44) ** 0.8, long: 0.045, freq: 2100 + roll() * 1500, q: 0.9, gain: (0.12 + roll() * 0.08) * gain, pan: roll() * 1.6 - 0.8, skip: roll() * 3, shape: [[0.15, 1], [1, 0]] }); },
  /** Большое проносится мимо: at — миг, когда оно рядом */
  pass(d, { at, gain }) {
    hiss(d, [d.fx, d.room], { at: at - 0.55, long: 0.95, freq: 240, to: 1500, q: 0.6, gain: 0.5 * gain, shape: [[0.3, 0.12], [0.58, 1], [1, 0]] });
    SOUNDS.boom(d, { at, gain: gain * 0.6 } as Required<Cue>);
  },
  // Серверная: вентиляторы и сеть под напряжением
  hum(d, { at, long, gain }) {
    hiss(d, [d.fx, d.room], { at, long, freq: 330, to: 620, q: 0.5, gain: 0.3 * gain, shape: [[0.3, 0.7], [0.97, 1], [1, 0]] });
    for (const [i, f] of [50, 100, 150, 201].entries()) swell(d, d.fx, { at, end: at + long, freq: f, type: 'triangle', gain: (0.12 * gain) / (i + 1), attack: long * 0.4 });
  },
  /** Лампочки перемигиваются */
  data(d, { at, long, gain }) { const roll = dice(67); for (let t = 0; t < long; t += 0.03 + roll() * 0.09) tone(d, [d.fx, d.room], { at: at + t, long: 0.03, freq: [1175, 1480, 1760, 2350, 2960][Math.floor(roll() * 5)], gain: (0.012 + 0.022 * (t / long)) * gain, attack: 0.001, pan: roll() * 1.8 - 0.9 }); },
  swallow(d, { at, gain }) {
    hiss(d, [d.fx], { at: at - 0.3, long: 0.36, freq: 500, to: 5200, q: 0.8, gain: 0.5 * gain, shape: [[0.8, 1], [1, 0]] });
    SOUNDS.boom(d, { at: at + 0.05, gain: gain * 0.7 } as Required<Cue>);
    click(d, at + 0.22, 1.5 * gain, 900);
    tone(d, [d.fx, d.room], { at: at + 0.22, long: 0.3, freq: 330, to: 190, type: 'square', gain: 0.05 * gain, attack: 0.001 });
  },
  // Плёнку отматывают назад
  rewind(d, { at, long, gain }) {
    for (let t = 0, i = 0; t < long; i++, t += 0.085 - 0.05 * (t / long)) tone(d, [d.fx, d.room], { at: at + t, long: 0.07, freq: 320 + 900 * (t / long), to: 1300 + 2300 * (t / long), bend: 0.06, type: 'triangle', gain: 0.075 * gain, attack: 0.01, pan: i % 2 ? 0.4 : -0.4 });
    hiss(d, [d.fx, d.room], { at, long, freq: 700, to: 4800, q: 1.4, gain: 0.24 * gain, shape: [[0.1, 0.6], [0.9, 1], [1, 0]] });
  },
  // Раскручивается: щелчки чаще и чаще
  whirl(d, { at, long, gain }) {
    for (let i = 0; i < 18; i++) SOUNDS.flap(d, { at: at + long * (i / 18) ** 0.55, gain: gain * (0.4 + i * 0.035), pan: i % 2 ? 0.4 : -0.4, pitch: i % 9 } as Required<Cue>);
    hiss(d, [d.fx, d.room], { at, long, freq: 280, to: 2600, q: 0.9, gain: 0.3 * gain, shape: [[0.9, 1], [1, 0]] });
  },
  // Тяжёлый знак рубля или доллара встал на стол
  coin(d, { at, gain }) {
    SOUNDS.thump(d, { at, gain: gain * 0.7 } as Required<Cue>);
    for (const [i, f] of [1244, 1865, 2489, 3322].entries()) tone(d, [d.fx, d.room], { at, long: 1.1 - i * 0.2, freq: f, gain: (0.06 - i * 0.01) * gain, attack: 0.001, pan: 0.3 });
  },
  pop(d, { at, gain, pan, pitch }) { const f = 300 * 2 ** (pitch / 12); tone(d, [d.fx, d.room], { at, long: 0.08, freq: f, to: f * 2.4, bend: 0.05, gain: 0.2 * gain, attack: 0.002, pan }); },
  bounce(d, { at, gain, pan }) { tone(d, [d.fx, d.room], { at, long: 0.14, freq: 260, to: 110, bend: 0.06, gain: 0.34 * gain, attack: 0.001, pan }); click(d, at, gain * 0.5, 1800, pan); },
};
