// Инструменты для звука роликов: пульт, нота и шум через фильтр. Всё считается на месте, чужих записей нет.
import { clamp, dice } from './kit';

export const RATE = 48000;
/** 120 ударов в минуту: удар — полсекунды, такт — две */
export const BEAT = 0.5;
export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

type Ctx = OfflineAudioContext;
/** span — кусок ролика, который звучит на этом пульте; hall — громкость зала: её можно оборвать, чтобы стало тихо сразу */
export interface Desk { ctx: Ctx; span: [from: number, to: number]; hall: GainNode; music: GainNode; drums: GainNode; fx: GainNode; room: GainNode; echo: GainNode; tone: BiquadFilterNode; duck: GainNode; noise: AudioBuffer }

/** Начинается ли звук в нашем куске: остальное сыграют соседние пульты */
export const mine = ({ span: [from, to] }: Desk, at: number) => at >= from && at < to;

/** Последняя обработка: одна на весь ролик */
export function master(ctx: Ctx, long: number, to: AudioNode = ctx.destination): AudioNode {
  // Телефон не играет низы: лишний гул убираем, а голоса и щелчки приподнимаем
  const eq = (type: BiquadFilterType, freq: number, db: number, to: AudioNode) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.gain.value = db; f.Q.value = 0.7; f.connect(to); return f; };
  const press = ctx.createDynamicsCompressor();
  Object.entries({ threshold: -16, knee: 14, ratio: 3, attack: 0.004, release: 0.16 }).forEach(([k, v]) => { (press[k as 'ratio']).value = v; });
  const last = ctx.createGain();
  last.connect(to);
  // Конец ролика затихает сам
  last.gain.setValueAtTime(1, long - 1.6);
  last.gain.linearRampToValueAtTime(0, long - 0.05);
  press.connect(eq('highpass', 34, 0, eq('lowshelf', 75, -4, eq('peaking', 1500, 2.5, eq('highshelf', 3200, 4, last)))));
  return press;
}

export function desk(ctx: Ctx, span: [number, number]): Desk {
  const roll = dice(41);
  const noise = ctx.createBuffer(1, RATE * 4, RATE);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = roll() * 2 - 1;
  const gain = (v: number, to: AudioNode) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
  const out = ctx.destination;

  // Комната: затухающий шум вместо записи настоящего зала
  const air = ctx.createBuffer(2, RATE * 2.4, RATE);
  for (const c of [0, 1]) { const d = air.getChannelData(c); let low = 0; for (let i = 0; i < d.length; i++) { const t = i / d.length; low += ((roll() * 2 - 1) - low) * (0.55 - 0.4 * t); d[i] = low * (1 - t) ** 3.2; } }
  const verb = ctx.createConvolver();
  verb.buffer = air;
  const hall = gain(0.55, out);
  verb.connect(hall);
  const room = gain(1, verb);

  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = 19000;
  tone.Q.value = 0.4;
  tone.connect(out);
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
  return { ctx, span, hall, music, drums, fx: gain(1, out), room, echo, tone, duck, noise };
}

interface Tone { at: number; long: number; freq: number; to?: number; type?: OscillatorType; gain?: number; attack?: number; pan?: number; detune?: number; cut?: [number, number]; bend?: number }
/** Одна нота: громкость быстро растёт и плавно спадает */
export function tone(d: Desk, into: AudioNode[], { at, long, freq, to = freq, type = 'sine', gain = 0.2, attack = 0.004, pan = 0, detune = 0, cut, bend = long }: Tone): void {
  if (!mine(d, at)) return;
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
export function hiss(d: Desk, into: AudioNode[], { at, long, freq, to = freq, q = 1, kind = 'bandpass', gain = 0.2, shape = [[0, 1], [1, 0]], pan = 0, skip = 0 }: Hiss): void {
  if (!mine(d, at)) return;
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

interface Swell { at: number; end: number; freq: number; to?: number; type?: OscillatorType; gain: number; cut?: [number, number]; pan?: number; attack?: number }
/** Долгий гул: нарастает до самого конца и обрывается */
export function swell(d: Desk, into: AudioNode, { at, end, freq, to = freq, type = 'sawtooth', gain, cut, pan = 0, attack = 1.2 }: Swell): void {
  if (!mine(d, at)) return;
  const { ctx } = d;
  const [o, f, g, p] = [ctx.createOscillator(), ctx.createBiquadFilter(), ctx.createGain(), ctx.createStereoPanner()];
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  o.frequency.setValueAtTime(freq, (at + end) / 2);
  o.frequency.exponentialRampToValueAtTime(to, end);
  f.type = 'lowpass';
  f.frequency.setValueAtTime(cut?.[0] ?? 18000, at);
  f.frequency.exponentialRampToValueAtTime(cut?.[1] ?? 18000, end);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain * 0.16, at + attack);
  g.gain.linearRampToValueAtTime(gain, end - 0.02);
  g.gain.linearRampToValueAtTime(0, end);
  p.pan.value = pan;
  o.connect(f).connect(g).connect(p).connect(into);
  o.start(at);
  o.stop(end + 0.01);
}
