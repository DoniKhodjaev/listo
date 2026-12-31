import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '@/i18n';
import { OCR_LANGS } from '@/services/langs';
import MODELS from '@/services/mt-models.json';
import { MT_FROM, MT_TO, title, within } from '@/services/mt-langs';
import { address, mine, READERS, route, savedPairs } from '@/services/translate';

const models = MODELS as unknown as Record<string, { v: string; own?: boolean; files: Record<string, [string, number, string][]> }>;
const from = MT_FROM.map(([c]) => c);
const to = MT_TO.map(([c]) => c);

afterEach(async () => {
  vi.unstubAllGlobals();
  await setLang('ru');
});

describe('словари перевода', () => {
  it('есть для каждого языка списка, и лишних нет', () => {
    const need = [...from.filter((c) => c !== 'en').map((c) => `${c}-en`), ...to.filter((c) => c !== 'en').map((c) => `en-${c}`)];
    expect(need.sort()).toEqual(Object.keys(models).sort());
    expect(from.length).toBeGreaterThan(40);
    expect(to.length).toBeGreaterThanOrEqual(40);
  });

  it('первые лежат в npm, остальные в репозитории Listo, и каждый файл не больше, чем раздаёт jsDelivr', () => {
    expect(address('ru-en', 'model.1.bin')).toBe(`https://cdn.jsdelivr.net/npm/@langle/mt-ru-en@${models['ru-en'].v}/model.1.bin`);
    expect(address('cs-en', 'model.1.bin')).toBe(`https://cdn.jsdelivr.net/gh/DoniKhodjaev/listo@${models['cs-en'].v}/model.1.bin`);
    for (const [pair, m] of Object.entries(models)) {
      expect(m.v, pair).toMatch(m.own ? /^[0-9a-f]{40}$/ : /^\d+\.\d+\.\d+$/);
      expect(Object.keys(m.files).filter((k) => !['model', 'vocab', 'srcvocab', 'trgvocab'].includes(k)), pair).toEqual([]);
      for (const [path, size, sum] of Object.values(m.files).flat()) {
        expect(size, `${pair} ${path}`).toBeLessThan(20 * 1024 * 1024);
        expect(sum, `${pair} ${path}`).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('в текстах названы настоящие размеры словарей и моделей распознавания', () => {
    const size = (pair: string) => Object.values(models[pair].files).flat().reduce((s, x) => s + x[1], 0) / 1048576;
    const sizes = from.flatMap((a) => to.filter((b) => a !== b).map((b) => route(a, b).reduce((s, pair) => s + size(pair), 0)));
    const packs = `${Math.floor(Math.min(...sizes))}–${Math.ceil(Math.max(...sizes) / 5) * 5}`;
    // Движок сайт отдаёт сжатым, а модели уже не сжать
    const [engine, lines, latin, cyrillic, han] = ['ort/ort-wasm-simd-threaded.wasm', ...['lines', 'latin', 'cyrillic', 'han'].map((n) => `ocr/${n}.onnx`)]
      .map((f) => fs.readFileSync(`public/vendor/${f}`)).map((b, i) => (i ? b : gzipSync(b)).length / 1048576);
    // Греческому, арабскому и другим языкам, которые читает один Tesseract, нужен только поиск строк
    const readers = `${Math.round(engine + lines)}–${Math.round(engine + lines + latin + cyrillic + han)}`;
    // Сколько раз названо то и другое
    const files = { 'README.md': [1, 1], 'README.ru.md': [1, 1], 'docs/FEATURES.md': [1, 0], 'docs/FEATURES.ru.md': [1, 0], 'index.html': [2, 2], 'src/tools/registry.ts': [1, 0], 'src/i18n/en.ts': [2, 0] };
    for (const [file, [a, b]] of Object.entries(files)) {
      const said = [...fs.readFileSync(file, 'utf8').matchAll(/(?:от )?(\d+) (?:до|to) (\d+) (?:МБ|MB)/g)].map((m) => `${m[1]}–${m[2]}`);
      expect(said.sort(), file).toEqual([...Array(a).fill(packs), ...Array(b).fill(readers)].sort());
    }
  });

  it('в настройках один словарь стоит один раз, даже если он на три языка', async () => {
    const urls = ['hr-en', 'en-ru'].flatMap((pair) => Object.values(models[pair].files).flat().map(([path]) => ({ url: address(pair, path) })));
    vi.stubGlobal('caches', { open: async () => ({ keys: async () => urls }) });
    const saved = await savedPairs();
    expect(saved.map((p) => p.title)).toEqual(['Английский → русский', 'Боснийский, сербский и хорватский → английский']);
    expect(Math.round(saved[1].size / 1e6)).toBe(23);
  });
});

describe('языки перевода', () => {
  it('скан на каждом языке есть чем прочитать', () => {
    const known = OCR_LANGS.map(([c]) => c);
    for (const c of from) {
      expect(READERS[c]?.length, c).toBeGreaterThan(0);
      for (const x of READERS[c]) expect(known, c).toContain(x);
    }
  });

  it('стоят по алфавиту того языка, на котором говорит программа', async () => {
    const sorted = (list: [string, string][], code: string) => [...list].sort((a, b) => new Intl.Collator(code).compare(a[1], b[1])).map(([c]) => c);
    expect(MT_TO.map(([c]) => c)).toEqual(sorted(MT_TO, 'ru'));
    expect(title('cs')).toBe('Чешский');
    expect(within('cs')).toBe('чешский');
    await setLang('en');
    expect(MT_TO[0][1]).toBe('Afrikaans');
    for (const list of [MT_FROM, MT_TO]) {
      expect(list.map(([c]) => c)).toEqual(sorted(list, 'en'));
      for (const [, name] of list) expect(name).toMatch(/^[A-Z][a-z]+$/);
    }
    expect(within('nb')).toBe('Norwegian');
  });
});

describe('что в документе переводить', () => {
  it.each([
    ['el', 'Τιμή', true], ['el', 'ISO 9001', false], ['uk', 'Ціна', true], ['bg', 'Цена', true], ['be', 'Кошт', true],
    ['sr', 'Цена', true], ['sr', 'Cena', true], ['sr', '18', false], ['cs', 'Cena', true], ['cs', 'Цена', false], ['ru', 'Cena', false], ['ja', '価格', true], ['ko', '가격', true],
  ])('%s: «%s» → %s', (code, text, yes) => {
    expect(mine(text, code, 'en')).toBe(yes);
  });

  it('вторую колонку, которая уже переведена, не трогает и у похожих языков', () => {
    const cs = 'Dodavatel je povinen dodat zboží do pěti dnů od podpisu této smlouvy a předat kupujícímu všechny doklady.';
    const sk = 'Dodávateľ je povinný dodať tovar do piatich dní od podpisu tejto zmluvy a odovzdať kupujúcemu všetky doklady.';
    expect(mine(cs, 'cs', 'sk')).toBe(true);
    expect(mine(sk, 'cs', 'sk')).toBe(false);
    expect(mine(sk, 'sk', 'cs')).toBe(true);
    expect(mine(cs, 'sk', 'cs')).toBe(false);
  });
});
