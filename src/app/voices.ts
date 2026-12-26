/** Голоса даёт система. Здесь решаем, какие показать и каким читать документ. */
type Voice = Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'default' | 'localService'>;

/** В Linux у каждого голоса есть сотня подражаний вида «Russian+Adam», всего их больше четырнадцати тысяч: оставляем сами голоса */
export const real = <V extends Voice>(all: V[]): V[] => all.filter((v) => !v.name.includes('+'));

export const speaks = (v: Voice, lang: string): boolean => v.lang.toLowerCase().split(/[-_]/)[0] === lang;

/** Шуточные голоса macOS: колокола, шёпот, виолончель. По алфавиту они среди первых, но сами документ не читают */
const JOKES = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)$/;

/** Чем меньше, тем лучше: сначала голоса самого компьютера, среди них выбранный в системе. Из «ru-CL», «ru-LV» и «ru» берём простой «ru» */
const rank = (v: Voice) => (v.localService ? 0 : 200) + (v.default ? 0 : JOKES.test(v.name) ? 150 : 100) + v.lang.length;

/** Голос для документа на этом языке, а если такого нет, первый из всех */
export const voiceFor = <V extends Voice>(voices: V[], lang: string): V | undefined =>
  voices.filter((v) => speaks(v, lang)).sort((a, b) => rank(a) - rank(b))[0] ?? voices[0];
