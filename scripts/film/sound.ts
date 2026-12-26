// Звук ролика: музыка и шумы собраны здесь же, из синусоид и шума. Чужих записей нет, поэтому и прав ни у кого спрашивать не надо.
import { clamp, dice, type Cue, type Film } from './kit';

const RATE = 48000;
/** 120 ударов в минуту: удар — полсекунды, такт — две */
const BEAT = 0.5;
const BAR = 4 * BEAT;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

type Ctx = OfflineAudioContext;
interface Desk { ctx: Ctx; music: GainNode; drums: GainNode; fx: GainNode; room: GainNode; echo: GainNode; tone: BiquadFilterNode; duck: GainNode; noise: AudioBuffer }

function desk(ctx: Ctx, long: number): Desk {
  const roll = dice(41);
  const noise = ctx.createBuffer(1, RATE * 4, RATE);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = roll() * 2 - 1;

  const gain = (v: number, to: AudioNode) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
  // Телефон не играет низы: лишний гул убираем, а голоса и щелчки приподнимаем
  const eq = (type: BiquadFilterType, freq: number, db: number, to: AudioNode) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.gain.value = db; f.Q.value = 0.7; f.connect(to); return f; };
  const press = ctx.createDynamicsCompressor();
  Object.entries({ threshold: -16, knee: 14, ratio: 3, attack: 0.004, release: 0.16 }).forEach(([k, v]) => { (press[k as 'ratio']).value = v; });
  const last = gain(1, ctx.destination);
  // Конец ролика затихает сам
  last.gain.setValueAtTime(1, long - 1.6);
  last.gain.linearRampToValueAtTime(0, long - 0.05);
  press.connect(eq('highpass', 34, 0, eq('lowshelf', 75, -4, eq('peaking', 1500, 2.5, eq('highshelf', 3200, 4, last)))));

  // Комната: затухающий шум вместо записи настоящего зала
  const hall = ctx.createBuffer(2, RATE * 2.4, RATE);
  for (const c of [0, 1]) { const d = hall.getChannelData(c); let low = 0; for (let i = 0; i < d.length; i++) { const t = i / d.length; low += ((roll() * 2 - 1) - low) * (0.55 - 0.4 * t); d[i] = low * (1 - t) ** 3.2; } }
  const verb = ctx.createConvolver();
  verb.buffer = hall;
  verb.connect(gain(0.55, press));
  const room = gain(1, verb);

  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 19000;
  tone.Q.value = 0.4;
  tone.connect(press);
  const music = gain(1, tone);
  const drums = gain(1, tone);
  const duck = gain(1, music);

  // Эхо на три шестнадцатых: слева направо и обратно
  const echo = gain(1, ctx.createGain());
  const [l, r] = [-0.7, 0.7].map((pan) => { const d = ctx.createDelay(1); d.delayTime.value = BEAT * 0.75; const p = ctx.createStereoPanner(); p.pan.value = pan; d.connect(p); p.connect(gain(0.5, music)); return d; });
  echo.connect(l);
  const soft = ctx.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 2600;
  l.connect(gain(0.42, r));
  r.connect(soft);
  soft.connect(gain(0.42, l));
  return { ctx, music, drums, fx: gain(1, press), room, echo, tone, duck, noise };
}

interface Tone { at: number; long: number; freq: number; to?: number; type?: OscillatorType; gain?: number; attack?: number; pan?: number; detune?: number; cut?: [number, number]; bend?: number }
/** Одна нота: громкость быстро растёт и плавно спадает */
function tone(d: Desk, into: AudioNode[], { at, long, freq, to = freq, type = 'sine', gain = 0.2, attack = 0.004, pan = 0, detune = 0, cut, bend = long }: Tone): void {
  const { ctx } = d;
  const o = ctx.createOscillator();
  o.type = type;
  o.detune.value = detune;
  o.frequency.setValueAtTime(freq, at);
  if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, at + bend);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + attack);
  g.gain.setTargetAtTime(0, at + attack, Math.max(0.005, (long - attack) / 4.5));
  const p = ctx.createStereoPanner();
  p.pan.value = clamp(pan, -1, 1);
  if (cut) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(cut[0], at);
    f.frequency.exponentialRampToValueAtTime(cut[1], at + long);
    o.connect(f).connect(g);
  } else o.connect(g);
  g.connect(p);
  for (const n of into) p.connect(n);
  o.start(at);
  o.stop(at + long + 0.3);
}

interface Hiss { at: number; long: number; freq: number; to?: number; q?: number; kind?: BiquadFilterType; gain?: number; shape?: [number, number][]; pan?: number; skip?: number }
/** Шум через фильтр. shape — громкость по долям длительности */
function hiss(d: Desk, into: AudioNode[], { at, long, freq, to = freq, q = 1, kind = 'bandpass', gain = 0.2, shape = [[0, 1], [1, 0]], pan = 0, skip = 0 }: Hiss): void {
  const { ctx } = d;
  const s = ctx.createBufferSource();
  s.buffer = d.noise;
  s.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = kind;
  f.Q.value = q;
  f.frequency.setValueAtTime(freq, at);
  if (to !== freq) f.frequency.exponentialRampToValueAtTime(to, at + long);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  for (const [k, v] of shape) g.gain.linearRampToValueAtTime(v * gain, at + Math.max(0.0015, k * long));
  g.gain.linearRampToValueAtTime(0, at + long + 0.004);
  const p = ctx.createStereoPanner();
  p.pan.value = clamp(pan, -1, 1);
  s.connect(f).connect(g).connect(p);
  for (const n of into) p.connect(n);
  s.start(at, skip % 3.5);
  s.stop(at + long + 0.02);
}

/* ---------- Шумы ---------- */

const click = (d: Desk, at: number, gain = 1, freq = 2600, pan = 0) => {
  hiss(d, [d.fx], { at, long: 0.012, freq, q: 2.4, gain: 0.5 * gain, pan, skip: at * 7 });
  tone(d, [d.fx], { at, long: 0.03, freq: freq * 0.45, to: freq * 0.3, type: 'triangle', gain: 0.07 * gain, attack: 0.001, pan });
};
const SOUNDS: Record<string, (d: Desk, c: Required<Cue>) => void> = {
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
};

/* ---------- Музыка ---------- */

/** Четыре аккорда: бас и голоса над ним. Соседние голоса ходят на шаг, поэтому смена звучит мягко */
const CHORDS = [
  { bass: 38, notes: [54, 57, 61, 64] },
  { bass: 35, notes: [54, 57, 62, 66] },
  { bass: 31, notes: [55, 59, 62, 66] },
  { bass: 33, notes: [57, 59, 64, 66] },
];
const PLUCK = [0, -1, 2, -1, 1, -1, 3, 0, -1, 2, -1, 1, 3, -1, 2, -1];
const BASS = [1, 0, 0, 0.7, 0, 0, 0.8, 0, 0, 0, 1, 0, 0, 0.7, 0, 0];

type Part = 'pad' | 'pluck' | 'bass' | 'kick' | 'snap' | 'hat' | 'shaker' | 'high' | 'pulse';
/** Такты по порядку: какой аккорд и кто играет */
type Bar = [chord: number, parts: Part[]];

const kick = (d: Desk, at: number, gain = 1) => {
  tone(d, [d.drums], { at, long: 0.3, freq: 135, to: 44, bend: 0.08, gain: 0.62 * gain, attack: 0.001 });
  hiss(d, [d.drums], { at, long: 0.012, freq: 2200, q: 0.7, gain: 0.12 * gain });
  // Остальные на миг уступают бочке место
  d.duck.gain.setValueAtTime(0.42, at);
  d.duck.gain.linearRampToValueAtTime(1, at + 0.26);
};

function play(d: Desk, start: number, bars: Bar[]): void {
  bars.forEach(([c, parts], b) => {
    const at = start + b * BAR;
    const on = new Set(parts);
    const { bass, notes } = CHORDS[c];
    const step = BEAT / 4;
    if (on.has('pad')) for (const [i, n] of notes.entries()) for (const [k, det] of [-7, 6].entries()) {
      const g = d.ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.03, at + 0.18);
      g.gain.setValueAtTime(0.03, at + BAR - 0.12);
      g.gain.linearRampToValueAtTime(0, at + BAR + 0.35);
      const f = d.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(700, at);
      f.frequency.linearRampToValueAtTime(1500, at + BAR);
      const p = d.ctx.createStereoPanner();
      p.pan.value = (k ? 0.5 : -0.5) * (i % 2 ? 1 : 0.6);
      const o = d.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz(n);
      o.detune.value = det;
      o.connect(f).connect(g).connect(p);
      p.connect(d.duck);
      p.connect(d.room);
      o.start(at);
      o.stop(at + BAR + 0.4);
    }
    for (let s = 0; s < 16; s++) {
      const t = at + s * step;
      const p = PLUCK[(s + (b % 2) * 3) % 16];
      if (on.has('pluck') && p >= 0) tone(d, [d.duck, d.echo], { at: t, long: 0.34, freq: hz(notes[p] + 12), type: 'triangle', gain: 0.1 + 0.03 * Number(s % 4 === 0), cut: [5200, 700], pan: ((s * 5) % 7) / 10 - 0.3 });
      if (on.has('high') && s % 4 === 2) tone(d, [d.duck, d.echo, d.room], { at: t, long: 0.5, freq: hz(notes[(s / 2 + b) % 4 | 0] + 24), gain: 0.045, pan: s % 8 === 2 ? -0.5 : 0.5 });
      if (on.has('bass') && BASS[s]) {
        tone(d, [d.duck], { at: t, long: 0.36, freq: hz(bass), gain: 0.34 * BASS[s], attack: 0.006 });
        tone(d, [d.duck], { at: t, long: 0.26, freq: hz(bass + 12), type: 'sawtooth', gain: 0.07 * BASS[s], cut: [900, 200] });
      }
      if (on.has('pulse') && s % 8 === 0) tone(d, [d.music], { at: t, long: 0.5, freq: hz(bass), gain: 0.3, attack: 0.01 });
      if (on.has('kick') && s % 4 === 0) kick(d, t);
      if (on.has('snap') && s % 8 === 4) {
        hiss(d, [d.drums, d.room], { at: t, long: 0.11, freq: 1700, q: 1.1, gain: 0.3, shape: [[0.03, 1], [0.12, 0.35], [0.18, 0.8], [1, 0]], skip: b + s });
      }
      if (on.has('hat') && s % 4 === 2) hiss(d, [d.drums], { at: t, long: 0.05, freq: 8500, kind: 'highpass', q: 0.7, gain: 0.09, pan: 0.25, skip: s + b });
      if (on.has('shaker')) hiss(d, [d.drums], { at: t, long: 0.035, freq: 6800, q: 1.4, gain: s % 2 ? 0.035 : 0.06, pan: -0.3, shape: [[0.35, 1], [1, 0]], skip: s * 0.3 });
    }
  });
}

const GROOVE: Part[] = ['pad', 'pluck', 'bass', 'kick', 'snap', 'hat'];
const FULL: Part[] = [...GROOVE, 'shaker', 'high'];

function pc(d: Desk): void {
  // Пока окна множатся, музыки нет: тикают часы и нарастает гул
  for (let b = 0; b < 7; b++) click(d, b * BEAT, b % 2 ? 0.5 : 0.8, b % 2 ? 1500 : 2000);
  for (const [n, pan] of [[38, 0], [39, -0.4], [45, 0.4]]) tone(d, [d.fx], { at: 0.9, long: 4.5, freq: hz(n), to: hz(n + 5), bend: 2.6, type: 'sawtooth', gain: 0.055, attack: 2.4, cut: [160, 900], pan });
  play(d, 4, [
    [0, ['pad', 'high']],
    [0, GROOVE], [1, GROOVE], [2, FULL],
    [0, FULL], [1, FULL], [3, FULL],
    [2, ['pad', 'pluck', 'bass', 'snap']], [3, GROOVE],
    [1, ['pad', 'high', 'pulse']], [2, ['pad', 'pluck', 'pulse', 'hat']], [3, ['pad', 'pluck', 'bass', 'hat', 'shaker', 'kick']],
    [0, FULL], [1, FULL], [2, FULL],
    [3, ['pluck', 'bass', 'kick', 'hat']], [1, ['pad', 'pulse', 'high']],
    [2, FULL], [0, ['pad', 'high', 'pluck']], [0, ['pad']],
  ]);
  // Интернет выключили: музыка уходит под воду и возвращается к финалу
  const f = d.tone.frequency;
  f.setValueAtTime(19000, 35);
  f.exponentialRampToValueAtTime(260, 35.18);
  f.setValueAtTime(260, 35.4);
  f.exponentialRampToValueAtTime(1900, 37.4);
  f.exponentialRampToValueAtTime(19000, 38);
  for (const at of [27, 37.2]) hiss(d, [d.fx, d.room], { at, long: at === 27 ? 1 : 0.8, freq: 700, to: 7000, q: 0.8, gain: 0.12, shape: [[0.95, 1], [1, 0]] });
}

function phone(d: Desk): void {
  play(d, 2, [
    [1, ['pad', 'pulse']],
    [2, ['pad', 'pluck', 'bass', 'hat']], [0, GROOVE], [3, GROOVE],
    [1, FULL], [2, FULL], [0, FULL], [3, FULL],
    [2, ['pad', 'high', 'pluck']], [0, FULL], [2, GROOVE], [0, ['pad', 'high']],
  ]);
}

function wav(buf: AudioBuffer): string {
  const [l, r] = [0, 1].map((c) => buf.getChannelData(c));
  const v = new DataView(new ArrayBuffer(44 + l.length * 4));
  const say = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  say(0, 'RIFF'); v.setUint32(4, 36 + l.length * 4, true); say(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  say(36, 'data'); v.setUint32(40, l.length * 4, true);
  for (let i = 0; i < l.length; i++) { v.setInt16(44 + i * 4, clamp(l[i], -1, 1) * 32767, true); v.setInt16(46 + i * 4, clamp(r[i], -1, 1) * 32767, true); }
  const bytes = new Uint8Array(v.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

/** Весь звук ролика в WAV, в base64 */
export async function render(film: Film): Promise<string> {
  const ctx = new OfflineAudioContext(2, Math.ceil(film.long * RATE), RATE);
  const d = desk(ctx, film.long);
  ({ pc, phone })[film.music](d);
  for (const c of film.cues) SOUNDS[c.what](d, { gain: 1, pan: 0, long: 0.2, pitch: 0, ...c });
  return wav(await ctx.startRendering());
}
