import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLang } from '@/i18n';
import { COMMANDS, GLOBAL, optionsOf, parse, runnable, valueOf } from '@/terminal/options';
import { TOOLS, toolById } from '@/tools/registry';

// Команды бывают только у программы для компьютера, и часть параметров есть лишь в ней
vi.hoisted(() => { (globalThis as { window?: unknown }).window = { listo: {} }; });

const names = (tool: string) => optionsOf(toolById(tool)!).map((o) => o.name);
/** Только то, что поменяла сама команда */
const changed = (line: string[], secret?: (name: string) => string | undefined) => {
  const c = parse(line, secret);
  const was = c.tool!.defaults;
  return Object.fromEntries(Object.entries(c.opts).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])));
};
const fail = (line: string[]): string => {
  try {
    parse(line);
  } catch (e) {
    expect((e as { code?: string }).code, String(e)).toBe('usage');
    return (e as Error).message;
  }
  throw new Error(`принято: ${line.join(' ')}`);
};

afterEach(() => setLang('ru'));

describe('команда инструмента', () => {
  it('файлы, параметры и место для результата стоят в любом порядке', () => {
    const c = parse(['merge', 'a.pdf', '--no-bookmarks', 'b.pdf', '-o', 'all.pdf', '--pad-odd', 'c d.pdf']);
    expect(c.what).toBe('tool');
    expect(c.tool!.id).toBe('merge');
    expect(c.files).toEqual(['a.pdf', 'b.pdf', 'c d.pdf']);
    expect(c.opts).toEqual({ name: '', bookmarks: false, padOdd: true });
    expect(c).toMatchObject({ out: 'all.pdf', overwrite: false, quiet: false });
  });

  it('настройки начинаются с тех, что стоят в самой программе, и её не портят', () => {
    parse(['merge', 'a.pdf', 'b.pdf', '--name', 'Отчёт']).opts.bookmarks = false;
    parse(['redact', 'a.pdf']).opts.patterns.push('сломано');
    expect(parse(['merge', 'a.pdf', 'b.pdf']).opts).toEqual({ name: '', bookmarks: true, padOdd: false });
    expect(parse(['redact', 'a.pdf']).opts.patterns).not.toContain('сломано');
  });

  it('общие параметры понятны любому инструменту', () => {
    expect(parse(['compress', 'a.pdf', '--out=b.pdf', '--overwrite', '-q', '--password', '1 2'])).toMatchObject({ out: 'b.pdf', overwrite: true, quiet: true, password: '1 2' });
    expect(parse(['compress', 'a.pdf', '--quiet', '-o', '-'])).toMatchObject({ out: '-', quiet: true });
  });

  it('после двойного дефиса всё считается файлами', () => {
    expect(parse(['compress', '--', '--level.pdf', '-o', 'x.pdf']).files).toEqual(['--level.pdf', '-o', 'x.pdf']);
  });

  it('без файлов не начинает', () => {
    expect(fail(['compress'])).toBe('Напишите, какие файлы взять. Пример: listo compress Договор.pdf');
    expect(fail(['merge', '-o', 'x.pdf'])).toContain('listo merge');
  });
});

describe('значения параметров', () => {
  it('галочка включается, выключается и понимает слова', () => {
    expect(changed(['crop', 'a.pdf', '--erase', '--no-same'])).toEqual({ erase: true, same: false });
    expect(changed(['crop', 'a.pdf', '--erase=yes', '--same=no'])).toEqual({ erase: true, same: false });
    expect(changed(['crop', 'a.pdf', '--erase=да', '--same=off'])).toEqual({ erase: true, same: false });
    // Слово после галочки остаётся файлом
    expect(parse(['crop', '--erase', 'a.pdf']).files).toEqual(['a.pdf']);
    expect(fail(['crop', 'a.pdf', '--erase=maybe'])).toBe('--erase принимает yes или no');
    expect(fail(['compress', 'a.pdf', '--no-level'])).toContain('--no-level');
  });

  it('числа: точка и запятая, границы, доли в процентах', () => {
    expect(changed(['split', 'a.pdf', '--mode', 'size', '--size-mb', '2,5'])).toEqual({ mode: 'size', sizeMb: 2.5 });
    expect(changed(['split', 'a.pdf', '--every=12'])).toEqual({ every: 12 });
    expect(fail(['split', 'a.pdf', '--every', '0'])).toBe('--every: нужно число от 1 до 9999');
    expect(fail(['split', 'a.pdf', '--every', 'много'])).toBe('--every: нужно число от 1 до 9999');
    expect(changed(['watermark', 'a.pdf', '--opacity', '40%', '--size', '0.5', '--angle', '-30'])).toEqual({ opacity: 0.4, size: 0.5, angle: -30 });
    expect(fail(['watermark', 'a.pdf', '--opacity', '2'])).toBe('--opacity: нужно число от 0,05 до 1, можно в процентах: 50%');
    expect(fail(['watermark', 'a.pdf', '--angle', '40%'])).not.toContain('процент');
  });

  it('варианты: чужой не подходит, большие буквы не мешают', () => {
    expect(changed(['compress', 'a.pdf', '--level', 'Strong'])).toEqual({ level: 'strong' });
    expect(fail(['compress', 'a.pdf', '--level', 'max'])).toBe('--level не бывает «max». Варианты: light, medium, strong, target, custom');
    expect(changed(['nup', 'a.pdf', '--paper', 'letter', '--per-sheet', '2'])).toEqual({ paper: 'Letter', perSheet: '2' });
    expect(changed(['to-pdf', 'a.jpg', '--paper', 'fit'])).toEqual({ paper: 'fit' });
    expect(changed(['page-numbers', 'a.pdf', '--anchor', 'TR'])).toEqual({ anchor: 'tr' });
    expect(changed(['watermark', 'a.pdf', '--blend', 'soft-light', '--font', 'ptserif'])).toEqual({ blend: 'soft-light', font: 'ptserif' });
    expect(fail(['watermark', 'a.pdf', '--font', 'comic'])).toContain('arial');
  });

  it('значения, которые неудобно набирать, получают имена', () => {
    expect(changed(['to-excel', 'a.pdf', '--format', 'csv', '--separator', 'tab'])).toEqual({ format: 'csv', separator: '\t' });
    expect(changed(['to-excel', 'a.pdf', '--format', 'csv', '--separator', 'comma'])).toEqual({ format: 'csv', separator: ',' });
    expect(changed(['to-excel', 'a.pdf', '--format', 'csv', '--separator', ','])).toEqual({ format: 'csv', separator: ',' });
    expect(changed(['redact', 'a.pdf', '--no-black'])).toEqual({ black: '' });
    expect(changed(['redact', 'a.pdf', '--black=no'])).toEqual({ black: '' });
    expect(changed(['to-pptx', 'a.pdf', '--no-editable'])).toEqual({ editable: '' });
  });

  it('картинку обрезают по форме без рамки: самое большое, что влезет, из середины', () => {
    expect(changed(['image-crop', 'a.jpg', '--ratio', '16:9'])).toEqual({ ratio: '1.77778', area: { x: 0, y: 0, w: 1, h: 1 } });
    expect(changed(['image-crop', 'a.jpg', '--ratio', '35:45', '--area', '0,0,50,100'])).toEqual({ ratio: '0.77778', area: { x: 0, y: 0, w: 0.5, h: 1 } });
    expect(fail(['image-crop', 'a.jpg'])).toContain('--area');
    expect(changed(['image-crop', 'a.jpg', '--mode', 'trim'])).toEqual({ mode: 'trim' });
  });

  it('цвет пишут с решёткой и без неё: в командной строке Linux решётка начинает примечание', () => {
    expect(changed(['watermark', 'a.pdf', '--color', '1A6E47'])).toEqual({ color: '#1a6e47' });
    expect(changed(['watermark', 'a.pdf', '--color', '#0af'])).toEqual({ color: '#00aaff' });
    expect(fail(['watermark', 'a.pdf', '--color', 'red'])).toBe('--color: нужен цвет из шести знаков, например bf3420');
  });

  it('списки через запятую: языки, образцы, а строки повторением', () => {
    expect(changed(['ocr', 'a.pdf', '--langs', 'ru,deu'])).toEqual({ langs: ['rus', 'deu'] });
    expect(changed(['ocr', 'a.pdf', '--langs', 'fra+eng'])).toEqual({ langs: ['fra', 'eng'] });
    expect(fail(['ocr', 'a.pdf', '--langs', 'ru,xx'])).toBe('--langs не бывает «xx». Список языков: listo help ocr');
    expect(changed(['redact', 'a.pdf', '--patterns', 'email,card'])).toEqual({ patterns: ['email', 'card'] });
    expect(changed(['redact', 'a.pdf', '--patterns', 'phone', '--words', 'Иванов', '--words', 'Петров'])).toEqual({ patterns: ['phone'], words: 'Иванов\nПетров' });
    // Назвали только свои слова: телефоны и почту никто не просил
    expect(changed(['redact', 'a.pdf', '--words', 'Иванов'])).toEqual({ patterns: [], words: 'Иванов' });
  });

  it('страницы проверяет до работы, и они могут начинаться с дефиса', () => {
    expect(changed(['rotate', 'a.pdf', '--pages', '-2'])).toEqual({ pages: '-2' });
    expect(changed(['rotate', 'a.pdf', '--pages', '1-3, 5, последняя'])).toEqual({ pages: '1-3, 5, последняя' });
    expect(fail(['rotate', 'a.pdf', '--pages', '1~3'])).toContain('1-3, 5, 8-');
  });

  it('файлы в параметрах остаются путями: прочитает их потом', () => {
    const c = parse(['sign', 'a.pdf', '--pfx', 'me.pfx', '--pfx-password', 'п', '--password', 'открыть']);
    expect(c.paths).toEqual([{ key: 'pfx', words: ['me.pfx'], many: false }]);
    expect(c.opts.password).toBe('п');
    expect(c.password).toBe('открыть');
    expect(parse(['attachments', 'a.pdf', '--files', 'x.xlsx', '--files', 'y.docx']).paths).toEqual([{ key: 'files', words: ['x.xlsx', 'y.docx'], many: true }]);
  });

  it('места на листе указывают в процентах от левого верхнего угла', () => {
    expect(changed(['stamp', 'a.pdf', '--image', 's.png', '--spot', '70,85'])).toMatchObject({ where: 'spot', spot: { x: 0.7, y: 0.85 } });
    expect(changed(['crop', 'a.pdf', '--area', '10,20,50,60'])).toMatchObject({ mode: 'area', area: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 } });
    expect(changed(['image-hide', 'a.jpg', '--area', '0,0,50,50', '--area', '50,50,25,25'])).toEqual({ area: [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.25, h: 0.25 }] });
    expect(fail(['crop', 'a.pdf', '--area', '10,20,95,60'])).toContain('--area');
    expect(fail(['crop', 'a.pdf', '--mode', 'area'])).toContain('--area');
    expect(fail(['image-hide', 'a.jpg'])).toContain('--area');
  });

  it('слои показывают и прячут по именам', () => {
    expect(changed(['layers', 'a.pdf', '--show', 'Оси', '--hide', 'Размеры, мм', '--hide', 'Мебель', '--burn'])).toEqual({ show: { Оси: true, 'Размеры, мм': false, Мебель: false }, burn: true });
  });
});

describe('параметры, которые зависят друг от друга', () => {
  it('параметр сам включает то, без чего он не работает', () => {
    expect(changed(['split', 'a.pdf', '--ranges', '1-3, 4-'])).toEqual({ mode: 'ranges', ranges: '1-3, 4-' });
    expect(changed(['resize', 'a.pdf', '--width', '200', '--height', '100'])).toEqual({ paper: 'custom', width: 200, height: 100 });
    expect(changed(['compress', 'a.pdf', '--target-mb', '2'])).toEqual({ level: 'target', targetMb: 2 });
    expect(changed(['stamp', 'a.pdf', '--image', 's.png', '--near', 'Подпись'])).toMatchObject({ where: 'near', near: 'Подпись' });
    expect(changed(['sign', 'a.pdf', '--pfx', 'me.pfx', '--clock', 'https://time.example'])).toMatchObject({ time: true, clock: 'https://time.example' });
  });

  it('а если выбрать не из чего или человек выбрал другое, говорит об этом', () => {
    expect(fail(['split', 'a.pdf', '--mode', 'every', '--ranges', '1-3'])).toBe('--ranges работает только вместе с --mode ranges');
    expect(fail(['to-images', 'a.pdf', '--quality', '80%'])).toBe('--quality работает только вместе с --format jpeg или webp');
  });
});

describe('понятные ошибки', () => {
  it('подсказывает похожий параметр и похожий инструмент', () => {
    expect(fail(['merge', 'a.pdf', '--bookmark'])).toBe('У listo merge нет параметра --bookmark. Возможно, вы имели в виду --bookmarks. Все параметры: listo help merge');
    expect(fail(['merge', 'a.pdf', '--xyz'])).toBe('У listo merge нет параметра --xyz. Все параметры: listo help merge');
    expect(fail(['merg', 'a.pdf'])).toBe('Команды merg нет. Возможно, вы имели в виду merge. Все инструменты: listo tools');
    // По смыслу, а не по буквам: так ищет и сама программа
    expect(fail(['склеить', 'a.pdf'])).toContain('merge');
    expect(fail(['qwertyuiop'])).toBe('Команды qwertyuiop нет. Все инструменты: listo tools');
  });

  it('забытое значение', () => {
    expect(fail(['split', 'a.pdf', '--every'])).toBe('После --every нужно значение');
    expect(fail(['split', 'a.pdf', '--mode', '--every', '2'])).toBe('После --mode нужно значение');
    expect(fail(['split', 'a.pdf', '-o'])).toBe('После -o нужно значение');
  });

  it('чего без окна не сделать', () => {
    expect(fail(['compare', 'a.pdf', 'b.pdf'])).toBe('«Сравнить два файла» работает только в окне программы');
    expect(runnable().some((t) => t.id === 'compare')).toBe(false);
  });

  it('обязательный файл в параметре', () => {
    expect(fail(['overlay', 'a.pdf'])).toContain('--layer');
    expect(fail(['stamp', 'a.pdf'])).toContain('--image');
    expect(fail(['watermark', 'a.pdf', '--kind', 'image'])).toContain('--image');
  });
});

describe('остальные команды', () => {
  it('справка, список, версия', () => {
    expect(parse([]).what).toBe('help');
    expect(parse(['help'])).toMatchObject({ what: 'help', tool: undefined });
    expect(parse(['--help']).what).toBe('help');
    expect(parse(['-h']).what).toBe('help');
    expect(parse(['help', 'merge'])).toMatchObject({ what: 'help', tool: { id: 'merge' } });
    expect(parse(['merge', 'a.pdf', '--help'])).toMatchObject({ what: 'help', tool: { id: 'merge' } });
    // О самих командах рассказывает общая справка
    for (const w of ['run', 'workflows', 'help', '--help']) expect(parse(['help', w]), w).toMatchObject({ what: 'help', tool: undefined });
    expect(parse(['run', '--help']).what).toBe('help');
    expect(parse(['tools']).what).toBe('tools');
    expect(parse(['workflows']).what).toBe('workflows');
    expect(parse(['--version']).what).toBe('version');
    expect(fail(['help', 'merg'])).toContain('merge');
  });

  it('сценарий по имени, а пароли для него отдельно', () => {
    expect(parse(['run', 'Подготовить к отправке', 'a.docx', '-o', 'готово'])).toMatchObject({ what: 'run', name: 'Подготовить к отправке', files: ['a.docx'], out: 'готово' });
    expect(parse(['run', 'В архив', 'a.pdf', '--open-password', '1', '--password', '2'])).toMatchObject({ secrets: { 'open-password': '1' }, password: '2' });
    expect(fail(['run'])).toContain('listo workflows');
    expect(fail(['run', 'В архив'])).toContain('listo run');
    expect(fail(['run', 'В архив', 'a.pdf', '--level', 'strong'])).toContain('--level');
  });

  it('пароль можно не писать в команде: он берётся из переменной', () => {
    const secret = (name: string) => ({ LISTO_PASSWORD: 'общий', LISTO_OPEN_PASSWORD: 'на открытие' })[name];
    expect(changed(['protect', 'a.pdf'], secret)).toEqual({ openPassword: 'на открытие' });
    expect(parse(['protect', 'a.pdf'], secret).password).toBe('общий');
    expect(changed(['protect', 'a.pdf', '--open-password', 'свой'], secret)).toEqual({ openPassword: 'свой' });
    expect(parse(['run', 'В архив', 'a.pdf'], secret).secrets).toEqual({ 'open-password': 'на открытие' });
  });

  it('формат понимает по имени результата, если его не назвали', () => {
    const format = (...more: string[]) => parse(['to-images', 'a.pdf', ...more]).opts.format;
    expect(format('-o', 'лист.webp')).toBe('webp');
    expect(format('-o', 'листы/первый.JPG')).toBe('jpeg');
    expect(format('--format', 'png', '-o', 'лист.webp')).toBe('png');
    // Такого формата нет, и расширение в имени папки ничего не значит
    expect(format('-o', 'лист.gif')).toBe('png');
    expect(format('-o', 'листы.webp/')).toBe('png');
    expect(parse(['ocr', 'скан.pdf', '-o', 'текст.docx']).opts.output).toBe('docx');
  });

  it('инструментам без файлов слова не нужны, а сайту нужны адреса', () => {
    expect(parse(['url-to-pdf', 'https://example.com', 'https://example.org/a?b=1'])).toMatchObject({ files: [], opts: { url: 'https://example.com\nhttps://example.org/a?b=1' } });
    expect(fail(['url-to-pdf'])).toContain('listo url-to-pdf https://');
    // Адрес пишут как есть, второго способа нет
    expect(optionsOf(toolById('url-to-pdf')!).map((o) => o.name)).not.toContain('url');
    expect(parse(['paper', '--kind', 'music'])).toMatchObject({ files: [], opts: { kind: 'music' } });
    // Исходников здесь нет, и пароль может быть только у самого сертификата
    expect(parse(['certificate', '--name', 'Клара', '--password', 'п']).opts).toMatchObject({ name: 'Клара', password: 'п' });
    expect(parse(['certificate', '--name', 'Клара'], () => 'из переменной').opts.password).toBe('из переменной');
    expect(fail(['paper', 'a.pdf'])).toBe('listo paper не берёт файлов: a.pdf лишний');
  });
});

describe('все инструменты', () => {
  it('параметры не повторяются и не спорят с общими', () => {
    for (const t of runnable()) {
      const list = names(t.id);
      expect(new Set(list).size, t.id).toBe(list.length);
      expect(list.filter((n) => GLOBAL.includes(n)), t.id).toEqual(t.id === 'certificate' ? ['password'] : []);
      for (const n of list) expect(n, t.id).toMatch(/^[a-z][a-z\d]*(-[a-z\d]+)*$/);
    }
    expect(TOOLS.map((t) => t.id).filter((id) => (COMMANDS as readonly string[]).includes(id))).toEqual([]);
  });

  it('у каждого параметра, который виден не всегда, есть условие словами', () => {
    for (const t of runnable()) for (const o of optionsOf(t)) if (o.field.when && !o.field.when(t.defaults)) expect(o.only?.length, `${t.id} --${o.name}`).toBeGreaterThan(0);
    expect(optionsOf(toolById('split')!).find((o) => o.name === 'ranges')!.only).toEqual(['--mode ranges']);
    expect(optionsOf(toolById('to-images')!).find((o) => o.name === 'quality')!.only).toEqual(['--format jpeg', '--format webp']);
    expect(optionsOf(toolById('sign')!).find((o) => o.name === 'clock')!.only).toEqual(['--time']);
  });

  it('каждый вариант пишется словом, и инструмент получает то же, что из окна', () => {
    for (const t of runnable()) for (const o of optionsOf(t)) for (const [name, value] of o.values ?? []) {
      expect(name, `${t.id} --${o.name}`).toMatch(/^[\w:.-]+$/);
      expect(valueOf(t, o, name), `${t.id} --${o.name} ${name}`).toBe(value);
      expect(valueOf(t, o, value), `${t.id} --${o.name} ${name}`).toBe(value);
    }
  });
});
