import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLang, type Lang } from '@/i18n';
import { about, flowList, manual, toolList } from '@/terminal/help';
import { optionsOf, parse, runnable } from '@/terminal/options';
import { toolById } from '@/tools/registry';

vi.hoisted(() => { (globalThis as { window?: unknown }).window = { listo: {} }; });
const LANGS: Lang[] = ['ru', 'en', 'es', 'de', 'fr', 'pt'];
const all = () => [about('1.6.0', 80), toolList(80), flowList([], 80), ...runnable().map((x) => manual(x, 80))];

afterEach(() => setLang('ru'));

describe('справка', () => {
  it('помещается в окно терминала и нигде не оставляет пустых мест', async () => {
    for (const l of LANGS) {
      await setLang(l);
      for (const text of all()) {
        expect(text.split('\n').filter((x) => x.length > 80), l).toEqual([]);
        expect(text, l).not.toMatch(/undefined|null|\[object|NaN/);
        expect(text, l).not.toMatch(/[ \t]+$/m);
        expect(text, l).not.toMatch(/\n\n\n/);
      }
    }
  });

  it('не по-русски русских букв нет: всё переведено', async () => {
    for (const l of LANGS.slice(1)) {
      await setLang(l);
      for (const text of all()) expect(text.match(/[а-яё]+/gi) ?? [], l).toEqual([]);
    }
  });

  it('о каждом параметре сказано, как он пишется и что бывает', () => {
    for (const tool of runnable()) {
      const text = manual(tool, 80);
      for (const o of optionsOf(tool)) {
        expect(text, tool.id).toMatch(new RegExp(`^ {2}--(\\[no-\\])?${o.name}\\b`, 'm'));
        for (const [name] of o.values ?? []) expect(text, `${tool.id} --${o.name}`).toContain(name);
      }
    }
  });

  it('говорит, что стоит само и с чем параметр работает', () => {
    const text = manual(toolById('split')!, 100);
    expect(text).toMatch(/--mode <\S+> .*По умолчанию: every/s);
    expect(text).toMatch(/--every <\S+> .*От 1 до 9999\. По умолчанию: 1\. Только с --mode every\./s);
    expect(text).toMatch(/--ranges <\S+> .*Только с --mode ranges\./s);
    expect(manual(toolById('merge')!, 100)).toMatch(/--\[no-\]bookmarks .*По умолчанию: да\./);
    expect(manual(toolById('page-numbers')!, 200)).toContain('Только с --anchor tl, tr, ml, mr, bl или br.');
    expect(manual(toolById('ocr')!, 100)).toMatch(/uzb_cyrl/);
    expect(manual(toolById('page-numbers')!, 100)).toContain('{всего}');
    // Варианты названы так же, как в окне: WebP и Word с маленькой буквы были бы ошибкой
    expect(manual(toolById('to-images')!, 100)).toMatch(/^ +webp +WebP$/m);
  });

  it('не зовёт перетаскивать листы мышью: в терминале порядок задают словами', () => {
    const text = manual(toolById('merge')!, 1000);
    expect(text).not.toContain('перетаскиванием');
    expect(text).toContain('в каком вы их назвали');
  });

  it('подсказывает, как открыть окно программы', () => {
    expect(about('1.6.0', 80)).toMatch(/^ {2}listo {2,}Открыть окно программы\.\n {2}listo <файл> {2,}Открыть файл в окне программы\./m);
  });

  it('примеры из справки работают', () => {
    for (const text of all()) for (const line of text.split('\n').filter((x) => /^ {2}listo [a-z-]+ .*\.(pdf|docx|jpg)/.test(x))) {
      const words = [...line.trim().split(/ {2,}/)[0].matchAll(/"([^"]*)"|(\S+)/g)].slice(1).map((m) => m[1] ?? m[2]);
      expect(() => parse(words), line).not.toThrow();
    }
  });

  it('в списке есть каждый инструмент, который работает без окна', () => {
    const text = toolList(80);
    for (const tool of runnable()) expect(text).toMatch(new RegExp(`^ {2}${tool.id} +\\S`, 'm'));
    expect(text).not.toMatch(/^ {2}compare\b/m);
  });

  it('сценарии: свои по имени, готовые ещё и по короткому имени, одинаковому на всех языках', () => {
    const text = flowList([{ id: 'x', name: 'Счета', changed: 0, steps: [{ id: 'a', tool: 'merge', opts: {} }, { id: 'b', tool: 'compress', opts: {} }] }], 80);
    expect(text).toContain('Счета');
    expect(text).toContain('ready-scan');
    expect(text.indexOf('Счета')).toBeLessThan(text.indexOf('ready-scan'));
  });
});
