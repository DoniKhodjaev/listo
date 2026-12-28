// Ролик на английском из восьми частей: зацепка, беда, решение, показ, сомнение, награда, имя и обещание.
// Музыку сочинила открытая модель ACE-Step 1.5 (MIT). Готовая дорожка разрезана по тактам: бит вступает на слове «Listo» и молчит, пока спрашивают про подвох.
import './promo.css';
import type { Cue, Film } from '../kit';
import type { Lang } from '@/i18n';
import { ask } from './ask';
import { need, pile, server } from './trouble';
import { meet, none, tools } from './meet';
import { drag, fix, sign } from './demo';
import { alphabets, scan, tongues } from './read';
import { doubt, free, wifi } from './catch';
import { brand, evening, promise, sums } from './end';
import type { Set } from './set';
import { sky } from './sky';
import { sound, Voice } from './voice';

export async function promo(lang: Lang, tall: boolean): Promise<Film> {
  document.querySelector('#film')!.classList.add('promo');
  const voice = await Voice.open(`voice-${lang}`);
  const size: [number, number] = tall ? [1080, 1920] : [1920, 1080];
  const cues: Cue[] = [];
  const set: Set = { size, tall, voice, cues, by: (a, b) => (tall ? b : a) };
  const long = 74;
  const first = ask(set);
  const got = voice.start('got') - 0.12;
  const there = voice.start('there') - 0.15;
  const hello = voice.start('meet');
  const many = voice.start('tools') - 0.12;
  const no = voice.start('no') - 0.1;
  const demo = voice.start('sign') - 0.45;
  const typo = voice.start('fix') - 0.4;
  const pages = voice.start('drag') - 0.4;
  const paper = voice.start('scan') - 0.4;
  const all = voice.end('scan') + 0.23;
  const other = voice.start('tongue') - 0.35;
  const catches = voice.start('catch') - 0.5;
  const price = voice.start('free') - 0.12;
  const cut = voice.start('wifi') - 0.4;
  const sum = voice.start('done') - 0.5;
  const dark = voice.at('wifi', 'Wi-Fi') + 0.16;
  const dusk = voice.start('evening') - 0.4;
  const name = voice.start('brand') - 1.05;
  const last = voice.start('next') - 0.35;
  const scenes = [first, need(set, first.to, got), pile(set, got, there), server(set, there, hello), meet(set, hello, many), tools(set, many, no), none(set, no, demo),
    await sign(set, demo, typo), await fix(set, typo, pages), await drag(set, pages, paper),
    await scan(set, paper, all), alphabets(set, all, other), await tongues(set, other, catches),
    doubt(set, catches, price), free(set, price, cut), await wifi(set, cut, sum),
    await sums(set, sum, dusk), evening(set, dusk, name), brand(set, name, last), promise(set, last, long)];
  // В серверной и без Wi-Fi музыка глохнет: возвращается она со словом «Listo» и со словом «работает»
  const back = voice.at('wifi', 'keeps');
  const home = voice.at('meet', 'Listo');
  // Где слышен взмах, там и движение быстрое: снимаем с выдержкой
  const moves = new Set(['whoosh', 'suck', 'slide', 'swarm', 'drop', 'paper', 'rewind', 'flap', 'thump', 'hit', 'glass']);
  const swift = cues.filter((c) => moves.has(c.what)).map((c): [number, number] => [c.at - 0.3, c.at + (c.long ?? 0.3) + 0.45]);
  return {
    size, long, cover: voice.end('ask') + 0.1, cues, swift, lines: voice.lines(),
    tracks: { music: sound('music.opus'), voice: sound(`voice-${lang}.opus`), talks: voice.talks(), tone: [[there - 0.1, 20000], [there + 0.3, 520], [home - 0.2, 520], [home - 0.02, 20000], [dark, 20000], [dark + 0.14, 300], [back - 0.1, 300], [back + 0.9, 20000]] },
    scenes: [
      { from: 0, to: long, make: (root) => sky(root, size, [[0, 'day'], [got, 'day'], [there - 0.4, 'dim'], [there, 'night'], [hello, 'day'], [other, 'day'], [catches, 'mist'], [price, 'day'], [dark - 0.04, 'day'], [dark + 0.26, 'night'], [sum - 0.02, 'night'], [sum, 'day'], [dusk - 0.3, 'day'], [dusk + 0.1, 'dusk'], [name + 0.1, 'dusk'], [name + 0.75, 'day']]) },
      ...scenes,
    ],
    music() { /* музыка лежит готовым файлом */ },
  };
}
