// Музыка роликов и сборка всего звука. Она написана здесь же, поэтому и прав ни у кого спрашивать не надо.
// Ролик promo приходит со своими записями, музыкой и голосом: откуда они, сказано в promo/index.ts и promo/voice.ts.
import { clamp, type Film, type Tracks } from './kit';
import { click, SOUNDS } from './noises';
import { BEAT, desk, hiss, hz, master, mine, RATE, tone, type Desk } from './synth';

/** Четыре аккорда: бас и голоса над ним. Соседние голоса ходят на шаг, поэтому смена звучит мягко */
const CHORDS = [
  { bass: 38, notes: [54, 57, 61, 64] },
  { bass: 35, notes: [54, 57, 62, 66] },
  { bass: 31, notes: [55, 59, 62, 66] },
  { bass: 33, notes: [57, 59, 64, 66] },
];
const PLUCK = [0, -1, 2, -1, 1, -1, 3, 0, -1, 2, -1, 1, 3, -1, 2, -1];
const BASS = [1, 0, 0, 0.7, 0, 0, 0.8, 0, 0, 0, 1, 0, 0, 0.7, 0, 0];

type Part = 'pad' | 'pluck' | 'bass' | 'kick' | 'snap' | 'hat' | 'shaker' | 'high' | 'pulse' | 'arp' | 'stab' | 'sub' | 'half' | 'roll';
/** Такты по порядку: какой аккорд и кто играет */
export type Bar = [chord: number, parts: Part[]];

export const kick = (d: Desk, at: number, gain = 1) => {
  tone(d, [d.drums], { at, long: 0.3, freq: 135, to: 44, bend: 0.08, gain: 0.62 * gain, attack: 0.001 });
  hiss(d, [d.drums], { at, long: 0.012, freq: 2200, q: 0.7, gain: 0.12 * gain });
  // Остальные на миг уступают бочке место
  d.duck.gain.setValueAtTime(0.42, at);
  d.duck.gain.linearRampToValueAtTime(1, at + 0.26);
};

/** beats — сколько ударов в такте: обычно четыре, но перед важным кадром такт бывает короче */
export function play(d: Desk, start: number, bars: Bar[], beats = 4): void {
  const BAR = beats * BEAT;
  bars.forEach(([c, parts], b) => {
    const at = start + b * BAR;
    const on = new Set(parts);
    const { bass, notes } = CHORDS[c];
    const step = BEAT / 4;
    if (on.has('pad') && mine(d, at)) for (const [i, n] of notes.entries()) for (const [k, det] of [-7, 6].entries()) {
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
    if (on.has('sub')) tone(d, [d.duck], { at, long: BAR * 1.1, freq: hz(bass), gain: 0.3, attack: 0.05 });
    for (let s = 0; s < beats * 4; s++) {
      const t = at + s * step;
      const p = PLUCK[(s + (b % 2) * 3) % 16];
      if (on.has('pluck') && p >= 0) tone(d, [d.duck, d.echo], { at: t, long: 0.34, freq: hz(notes[p] + 12), type: 'triangle', gain: 0.1 + 0.03 * Number(s % 4 === 0), cut: [5200, 700], pan: ((s * 5) % 7) / 10 - 0.3 });
      if (on.has('high') && s % 4 === 2) tone(d, [d.duck, d.echo, d.room], { at: t, long: 0.5, freq: hz(notes[(s / 2 + b) % 4 | 0] + 24), gain: 0.045, pan: s % 8 === 2 ? -0.5 : 0.5 });
      if (on.has('bass') && BASS[s]) {
        tone(d, [d.duck], { at: t, long: 0.36, freq: hz(bass), gain: 0.34 * BASS[s], attack: 0.006 });
        tone(d, [d.duck], { at: t, long: 0.26, freq: hz(bass + 12), type: 'sawtooth', gain: 0.07 * BASS[s], cut: [900, 200] });
      }
      if (on.has('pulse') && s % 8 === 0) tone(d, [d.music], { at: t, long: 0.5, freq: hz(bass), gain: 0.3, attack: 0.01 });
      if (on.has('arp')) tone(d, [d.duck, d.echo], { at: t, long: 0.24, freq: hz(notes[[0, 1, 2, 3, 2, 1, 3, 2][s % 8]] + 12), gain: 0.07 + 0.02 * Number(s % 4 === 0), pan: s % 2 ? 0.35 : -0.35 });
      if (on.has('stab') && [3, 6, 11, 14].includes(s % 16)) for (const n of notes) tone(d, [d.duck, d.room], { at: t, long: 0.17, freq: hz(n + 12), type: 'sawtooth', gain: 0.03, cut: [2800, 500] });
      if (on.has('kick') && s % 4 === 0) kick(d, t);
      // Вполовину медленнее: тяжело и просторно
      if (on.has('half') && (s % 16 === 0 || s % 16 === 10)) kick(d, t, 1.1);
      if (on.has('half') && s % 16 === 8) hiss(d, [d.drums, d.room, d.room], { at: t, long: 0.2, freq: 1300, q: 0.8, gain: 0.36, shape: [[0.02, 1], [0.25, 0.4], [1, 0]], skip: b + s });
      // Дробь набирает силу к концу такта
      if (on.has('roll')) for (const half of s >= beats * 2 ? [0, step / 2] : [0]) hiss(d, [d.drums, d.room], { at: t + half, long: 0.05, freq: 2100, q: 0.9, gain: 0.02 + 0.17 * (s / (beats * 4)) ** 2, skip: s * 0.4 + half });
      if (on.has('snap') && s % 8 === 4) {
        hiss(d, [d.drums, d.room], { at: t, long: 0.11, freq: 1700, q: 1.1, gain: 0.3, shape: [[0.03, 1], [0.12, 0.35], [0.18, 0.8], [1, 0]], skip: b + s });
      }
      if (on.has('hat') && s % 4 === 2) hiss(d, [d.drums], { at: t, long: 0.05, freq: 8500, kind: 'highpass', q: 0.7, gain: 0.09, pan: 0.25, skip: s + b });
      if (on.has('shaker')) hiss(d, [d.drums], { at: t, long: 0.035, freq: 6800, q: 1.4, gain: s % 2 ? 0.035 : 0.06, pan: -0.3, shape: [[0.35, 1], [1, 0]], skip: s * 0.3 });
    }
  });
}

export const GROOVE: Part[] = ['pad', 'pluck', 'bass', 'kick', 'snap', 'hat'];
export const FULL: Part[] = [...GROOVE, 'shaker', 'high'];

export function pc(d: Desk): void {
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

export function phone(d: Desk): void {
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

const loud = (db: number) => 10 ** (db / 20);

/** Готовые записи: музыка и голос. Пока говорят, музыка и шорохи тише, в паузах они возвращаются */
async function mix(ctx: OfflineAudioContext, { music, voice, talks, tone }: Tracks, spoken: boolean): Promise<AudioNode> {
  const load = async (url: string) => { const s = ctx.createBufferSource(); s.buffer = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); s.start(); return s; };
  // Запас, чтобы самые громкие удары не упёрлись в потолок: общую громкость ролик получает при сборке
  const bus = ctx.createGain();
  bus.gain.value = loud(-5);
  bus.connect(ctx.destination);
  /** Громкость, которая уступает голосу: сколько без него и сколько под ним, в децибелах */
  const yields = (open: number, under: number) => {
    const g = ctx.createGain();
    g.connect(bus);
    g.gain.value = loud(open);
    if (spoken) for (const [from, to] of talks) {
      g.gain.setValueAtTime(loud(open), Math.max(0, from - 0.22));
      g.gain.exponentialRampToValueAtTime(loud(under), Math.max(0.01, from - 0.02));
      g.gain.setValueAtTime(loud(under), to + 0.04);
      g.gain.exponentialRampToValueAtTime(loud(open), to + 0.5);
    }
    return g;
  };
  const dim = ctx.createBiquadFilter();
  dim.type = 'lowpass';
  dim.Q.value = 0.5;
  dim.frequency.value = 20000;
  for (const [at, hz] of tone ?? []) dim.frequency.exponentialRampToValueAtTime(hz, at);
  // Согласные живут около 2,5 кГц: пока говорят, музыка освобождает им это место
  const room = ctx.createBiquadFilter();
  room.type = 'peaking';
  room.frequency.value = 2500;
  room.Q.value = 0.6;
  room.gain.value = 0;
  if (spoken) for (const [from, to] of talks) {
    room.gain.setTargetAtTime(-5, Math.max(0, from - 0.15), 0.05);
    room.gain.setTargetAtTime(0, to + 0.05, 0.15);
  }
  dim.connect(room).connect(spoken ? yields(-3.5, -12) : yields(0, 0));
  (await load(music)).connect(dim);
  if (spoken) (await load(voice)).connect(bus);
  return spoken ? yields(-3.5, -9) : yields(0, 0);
}

/** Весь звук ролика в WAV, в base64. spoken — вместе с голосом */
export async function render(film: Film, spoken = false): Promise<string> {
  // Чем больше нот ждёт своей очереди, тем медленнее считает браузер. Поэтому кусков много, они идут разом, и у каждого свой пульт
  const [piece, tail] = [4, 6];
  const pieces = await Promise.all(Array.from({ length: Math.ceil(film.long / piece) }, async (_, k) => {
    const [from, to] = [k ? k * piece : -1, (k + 1) * piece];
    const d = desk(new OfflineAudioContext(2, Math.ceil(Math.min(film.long, to + tail) * RATE), RATE), [from, to]);
    film.music(d);
    for (const c of film.cues) SOUNDS[c.what](d, { gain: 1, pan: 0, long: 0.2, pitch: 0, ...c });
    return d.ctx.startRendering();
  }));
  const ctx = new OfflineAudioContext(2, Math.ceil(film.long * RATE), RATE);
  const out = master(ctx, film.long, film.tracks && await mix(ctx, film.tracks, spoken));
  for (const buffer of pieces) { const s = ctx.createBufferSource(); s.buffer = buffer; s.connect(out); s.start(); }
  return wav(await ctx.startRendering());
}
