import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANGS } from '@/i18n';
import { fill } from '@/landing/static';
import { OCR_LANGS } from '@/services/langs';
import { MT_TO } from '@/services/mt-langs';
import { vtt } from '../../scripts/film/promo/subtitles';
import { INTO, noun, READS, WORDS } from '../../scripts/film/tongues';

const CODES = LANGS.map(([code]) => code);
const LONG = 74;
const seconds = (s: string) => s.split(':').reduce((sum, x) => sum * 60 + Number(x), 0);
/** Субтитры так, как их прочтёт браузер */
const cues = (lang: string) => readFileSync(`public/film/${lang}.vtt`, 'utf8').replace(/\r\n/g, '\n').trim().split('\n\n').slice(1).map((cue) => {
  const [time, ...text] = cue.split('\n');
  const [from, to] = time!.split(' --> ').map(seconds);
  return { from: from!, to: to!, text };
});

describe('ролик на сайте', () => {
  it('называет столько же языков, сколько знает программа', () => {
    // Языков прибавилось: допишите их в scripts/film/tongues.ts и пересоберите ролик
    expect(READS).toHaveLength(OCR_LANGS.length);
    expect(INTO).toHaveLength(MT_TO.length);
    for (const list of [READS, INTO]) expect(new Set(list).size).toBe(list.length);
    for (const name of INTO) expect(WORDS[name], name).toMatch(/^\p{Lu}[\p{L} ]+$/u);
    expect([59, 61, 62].map((n) => `${n} ${noun(n, 'ru')}`)).toEqual(['59 языков', '61 язык', '62 языка']);
  });

  it('начинает играть, не дождавшись конца загрузки, и длится столько, сколько сказано в заголовке', () => {
    const page = readFileSync('index.html', 'utf8');
    for (const name of ['listo', 'listo-phone']) {
      const bytes = readFileSync(`public/film/${name}.mp4`);
      expect(bytes.indexOf('moov'), name).toBeLessThan(bytes.indexOf('mdat'));
      const head = bytes.indexOf('mvhd') + 4;
      expect(Math.round(bytes.readUInt32BE(head + 16) / bytes.readUInt32BE(head + 12)), name).toBe(LONG);
    }
    for (const lang of CODES) expect(/<h2 id="film-title">([^<]*)</.exec(fill(page, { version: '9.8.7' }, lang))![1], lang).toContain(`${LONG}&nbsp;`);
  });

  it('говорит браузеру, что звук английский: не зная этого, Safari вместо субтитров страницы включает субтитры на языке телефона', () => {
    for (const name of ['listo', 'listo-phone']) {
      const bytes = readFileSync(`public/film/${name}.mp4`);
      // Язык дорожки записан перед её видом: три буквы по пять бит
      const code = bytes.readUInt16BE(bytes.lastIndexOf('mdhd', bytes.indexOf('soun')) + 24);
      expect(String.fromCharCode(...[10, 5, 0].map((shift) => 0x60 + ((code >> shift) & 31))), name).toBe('eng');
    }
  });

  it('весит немного: его смотрят и с телефона', () => {
    for (const [name, most] of [['listo', 13], ['listo-phone', 12]] as const) expect(statSync(`public/film/${name}.mp4`).size / 2 ** 20, name).toBeLessThan(most);
    for (const look of ['light', 'dark', 'phone-light', 'phone-dark']) expect(existsSync(`src/landing/img/film-${look}.webp`), look).toBe(true);
  });

  it.each(CODES)('%s: субтитры собраны из записи голоса, их успевают прочесть, и они помещаются', (lang) => {
    expect(readFileSync(`public/film/${lang}.vtt`, 'utf8').replace(/\r\n/g, '\n'), 'соберите заново: npm run film site').toBe(vtt(lang));
    const all = cues(lang);
    expect(all.length).toBeGreaterThan(25);
    all.forEach(({ from, to, text }, i) => {
      expect(text, String(from)).toHaveLength(1);
      expect(text[0]!.length, text[0]).toBeLessThanOrEqual(42);
      expect(from, text[0]).toBeGreaterThanOrEqual(all[i - 1]?.to ?? 0);
      expect(to, text[0]).toBeLessThanOrEqual(LONG);
      expect(text[0]!.length / (to - from), `${text[0]}: знаков в секунду`).toBeLessThan(20);
    });
  });

  it('числа языков, которых нет в голосе, стоят в субтитрах', () => {
    for (const lang of CODES) {
      const text = cues(lang).flatMap((c) => c.text);
      if (lang === 'en') continue;
      expect(text.filter((x) => x.includes(String(READS.length))), lang).toHaveLength(1);
      expect(text.filter((x) => x.includes(String(INTO.length))), lang).toHaveLength(1);
      if (lang !== 'ru') expect(text.join(' '), lang).not.toMatch(/[а-яё"']/i);
    }
  });

  it('в установщик программы ролик не попадает', () => {
    expect(readFileSync('electron-builder.yml', 'utf8')).toContain("- '!dist/film/**'");
  });
});
