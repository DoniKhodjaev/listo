import { describe, expect, it } from 'vitest';
import { copyOf, gives, isPreset, makeStep, presets, problems, scenarioFromFile, scenarioToFile, STEP_TOOLS, summary, takesOf, type Scenario } from '@/app/scenarios';
import { uniqueNames } from '@/app/names';
import { toolById } from '@/tools/registry';

const steps = (...list: [string, object?][]) => list.map(([tool, opts]) => makeStep(tool, opts));
const text = (list: ReturnType<typeof steps>) => [...problems(list).values()];

describe('сценарии', () => {
  it('готовые маршруты собраны без ошибок, кроме печати: её выбирает человек', () => {
    for (const p of presets()) {
      const bad = [...problems(p.steps).values()];
      if (p.id === 'ready-stamp') expect(bad).toEqual(['Выберите: печать или подпись.']);
      else expect(bad, p.name).toEqual([]);
      for (const s of p.steps) expect(STEP_TOOLS.some((t) => t.id === s.tool), s.tool).toBe(true);
    }
  });

  it('видит, что шагу не подходит результат предыдущего', () => {
    expect(text(steps(['to-word'], ['compress']))[0]).toContain('Здесь нужен PDF, а предыдущий шаг отдаёт документ Word');
    expect(text(steps(['ocr', { output: 'docx' }], ['office-to-pdf']))).toEqual([]);
    expect(gives(makeStep('links', { mode: 'list' }))).toBe('data');
    expect(gives(makeStep('ocr'))).toBe('pdf');
  });

  it('пароль и подпись держит последними', () => {
    expect(text(steps(['protect'], ['compress']))[0]).toContain('Поставьте последним');
    expect(text(steps(['compress'], ['protect']))).toEqual([]);
  });

  it('просит заполнить обязательное', () => {
    expect(text(steps(['find-replace']))).toEqual(['Напишите, что найти.']);
    expect(text(steps(['crop', { mode: 'area' }]))).toEqual(['Нарисуйте рамку на странице.']);
    expect(text(steps(['overlay']))).toEqual(['Выберите: файл, который ляжет сверху.']);
  });

  it('коротко пересказывает настройки и никогда не показывает пароль', () => {
    expect(summary(makeStep('watermark', { text: 'ЧЕРНОВИК' }))).toBe('Текст, «ЧЕРНОВИК»');
    expect(summary(makeStep('ocr'))).toBe('русский, английский, PDF, в котором работает поиск');
    expect(summary(makeStep('protect', { openPassword: 'секрет-123', allowPrint: 'none' }))).toBe('Запретить');
  });

  it('первый шаг решает, какие файлы брать', () => {
    expect(takesOf(steps(['compress']))).toEqual(['pdf']);
    expect(takesOf(steps(['to-pdf']))).toContain('office');
  });

  it('переезжает через файл вместе с картинками, но без паролей', () => {
    const own: Scenario = { id: 'x', name: 'Мой', changed: 1, steps: steps(['stamp', { image: { name: 'Печать.png', bytes: new Uint8Array([1, 2, 250]) }, width: 33 }], ['protect', { openPassword: 'секрет-123', allowPrint: 'none' }]) };
    const file = scenarioToFile(own);
    expect(new TextDecoder().decode(file)).not.toContain('секрет-123');
    expect(JSON.parse(new TextDecoder().decode(file)).listo).toBe('scenario');
    const back = scenarioFromFile(file)!;
    expect(back.id).not.toBe('x');
    expect(back.name).toBe('Мой');
    expect(back.steps[0].opts.image.bytes).toEqual(new Uint8Array([1, 2, 250]));
    expect(back.steps[0].opts.width).toBe(33);
    expect(back.steps[1].opts).toMatchObject({ allowPrint: 'none', openPassword: '' });
  });

  it('о пароле, который не записан, помнит и без него не работает', () => {
    const own: Scenario = { id: 'x', name: 'Мой', changed: 1, steps: steps(['protect', { openPassword: 'секрет-123' }]) };
    expect(text(own.steps)).toEqual([]);
    const back = scenarioFromFile(scenarioToFile(own))!;
    expect(text(back.steps)).toEqual(['Введите ещё раз: пароль на открытие. На диск пароль не записывается.']);
    // И после второго сохранения тоже
    expect(text(scenarioFromFile(scenarioToFile(back))!.steps)).toHaveLength(1);
    back.steps[0].opts.openPassword = 'новый';
    expect(text(back.steps)).toEqual([]);
    // Пароля и не было: спрашивать нечего
    expect(text(scenarioFromFile(scenarioToFile({ ...own, steps: steps(['protect', { allowPrint: 'none' }]) }))!.steps)).toEqual([]);
  });

  it('чужой файл и незнакомый шаг не ломают загрузку', () => {
    const file = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
    expect(scenarioFromFile(file({ a: 1 }))).toBeNull();
    expect(scenarioFromFile(new Uint8Array([0, 1, 2]))).toBeNull();
    const s = scenarioFromFile(file({ listo: 'scenario', name: 'Из будущего', steps: [{ tool: 'телепорт', opts: {} }, { tool: 'compress', opts: { level: 'strong' } }] }))!;
    expect(s.steps.map((x) => x.tool)).toEqual(['compress']);
    expect(s.steps[0].opts).toMatchObject({ level: 'strong', gray: false });
    // Так помечала файлы версия 1.0, когда программа называлась Ottisk
    expect(scenarioFromFile(file({ ottisk: 'scenario', name: 'Прежний', steps: [{ tool: 'compress', opts: {} }] }))!.name).toBe('Прежний');
  });

  it('копия живёт отдельно от готового маршрута', () => {
    const c = copyOf(presets()[0]);
    expect(isPreset(c.id)).toBe(false);
    expect(c.steps[0].id).not.toBe(presets()[0].steps[0].id);
    expect(toolById(c.steps[0].tool)).toBeDefined();
  });
});

it('имена файлов не повторяются, даже если номер уже занят', () => {
  const names = (list: string[], taken: string[] = []) => uniqueNames(list.map((name) => ({ name })), taken).map((f) => f.name);
  expect(names(['a.pdf', 'A.pdf', 'a (2).pdf', 'b'])).toEqual(['a.pdf', 'A (2).pdf', 'a (2) (2).pdf', 'b']);
  expect(names(['a.pdf'], ['a.pdf', 'a (2).pdf'])).toEqual(['a (3).pdf']);
});
