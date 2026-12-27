import { afterEach, describe, expect, it } from 'vitest';
import { setLang } from '@/i18n';
import { art, byKnown, inchName, over, rimSaid, said, scaleName, scalesIn, tidy, totals, unitFor, type Measure, type Point } from '@/core/measure';

const m = (what: Measure['what'], by: number, unit: Measure['unit'], dot?: number): Measure => ({ what, by, unit, ...(dot && { dot }) });
const square = (side: number, x = 100, y = 100): Point[] => [[x, y], [x + side, y], [x + side, y + side], [x, y + side]];
const inch: Point[] = [[0, 0], [72, 0]];
afterEach(() => setLang('ru'));

describe('измерения в масштабе листа', () => {
  it('дюйм бумаги при масштабе 1:100 — это 2,54 м, и наклон линии этого не меняет', () => {
    expect(said(m('length', 100, 'm'), inch)).toBe('2,54 м');
    expect(said(m('length', 100, 'm'), [[10, 10], [10 + 72 * 0.6, 10 - 72 * 0.8]])).toBe('2,54 м');
  });

  it('ломаная складывает все отрезки', () => {
    expect(said(m('path', 100, 'm'), [[0, 0], [72, 0], [72, 72], [0, 72]])).toBe('7,62 м');
  });

  it('площадь не зависит от того, в какую сторону обводили, а периметр замыкает контур', () => {
    const room = square(72);
    expect(said(m('area', 100, 'm'), room)).toBe('6,45 м²');
    expect(said(m('area', 100, 'm'), [...room].reverse())).toBe('6,45 м²');
    expect(rimSaid(m('area', 100, 'm'), room)).toBe('10,16 м');
    // Комната буквой Г: большой квадрат без четверти
    expect(said(m('area', 100, 'm'), [[0, 0], [72, 0], [72, 36], [36, 36], [36, 72], [0, 72]])).toBe('4,84 м²');
  });

  it('знаков после запятой столько, сколько можно отмерить на листе', () => {
    expect(said(m('length', 1, 'mm'), inch)).toBe('25,4 мм');
    expect(said(m('length', 100, 'mm'), inch)).toBe('2\u00a0540 мм');
    expect(said(m('length', 1000, 'm'), inch)).toBe('25,4 м');
    expect(said(m('length', 25000, 'km'), inch)).toBe('0,635 км');
    expect(said(m('length', 48, 'ft'), inch)).toBe('4,00 фут');
    expect(said(m('length', 1, 'in'), inch)).toBe('1,00 дюйм');
  });

  it('у огромных листов точка крупнее обычной, и это учтено', () => {
    expect(said(m('length', 100, 'm', 2), inch)).toBe('5,08 м');
    expect(said(m('area', 100, 'm', 2), square(72))).toBe('25,81 м²');
  });

  it('числа и единицы пишутся так, как принято в языке', async () => {
    await setLang('en');
    expect(said(m('length', 100, 'mm'), inch)).toBe('2,540 mm');
    expect(said(m('area', 48, 'ft'), square(72))).toBe('16.00 ft²');
    await setLang('de');
    expect(said(m('length', 100, 'm'), inch)).toBe('2,54 m');
  });
});

describe('масштаб', () => {
  it('называется так, как его пишут на чертежах', () => {
    expect([100, 1, 1000, 25000, 0.5, 98.74, 2.5].map(scaleName)).toEqual(['1:100', '1:1', '1:1000', '1:25\u00a0000', '2:1', '1:98,7', '1:2,5']);
  });

  it('узнаётся по размеру, который человек знает', () => {
    expect(byKnown(72, 2.54, 'm')).toBeCloseTo(100, 6);
    expect(byKnown(72, 4, 'ft')).toBeCloseTo(48, 6);
    expect(byKnown(72, 5.08, 'm', 2)).toBeCloseTo(100, 6);
  });

  it('находится среди надписей листа, а время, доли и соотношения за него не принимаются', () => {
    const by = (lines: string[]) => scalesIn(lines).map((s) => s.by);
    expect(by(['План первого этажа', 'М 1:100'])).toEqual([100]);
    expect(by(['Масштаб 1 : 50', 'Узел 3, M1:20', '1:50'])).toEqual([50, 20]);
    expect(by(['Scale 1:1,250', 'Maßstab 1:1.000', 'Масштаб 1:25 000'])).toEqual([1250, 1000, 25000]);
    expect(by(['Начало в 11:30', 'с 1:30 до 2:00', 'раствор 1:3', '21:100', '1:100:3', 'ГОСТ 21.501-2018', 'счёт 1:0'])).toEqual([]);
  });

  it('в дюймах и футах он бывает записан равенством', () => {
    expect(scalesIn(['1/4" = 1\'-0"', '1″ = 20′', 'М 1:100'])).toEqual([{ by: 48, unit: 'ft' }, { by: 240, unit: 'ft' }, { by: 100 }]);
    expect([12, 48, 96, 240, 1200, 100].map(inchName)).toEqual(['1″ = 1′', '1/4″ = 1′', '1/8″ = 1′', '1″ = 20′', '1″ = 100′', undefined]);
  });

  it('измеренный рукой почти круглый масштаб становится круглым, а остальные нет', () => {
    expect([99.7, 100.3, 50.1, 47.9, 1.002].map(tidy)).toEqual([100, 100, 50, 48, 1]);
    expect([98.7, 141.4, 3.3].map(tidy)).toEqual([98.7, 141.4, 3.3]);
  });

  it('единицы подходят масштабу, а выбор человека остаётся, пока он имеет смысл', () => {
    expect([1, 5, 10, 20, 100, 25_000].map((by) => unitFor(by, 'm'))).toEqual(['mm', 'mm', 'mm', 'm', 'm', 'm']);
    expect([1, 48, 1200].map((by) => unitFor(by, 'ft'))).toEqual(['in', 'ft', 'ft']);
    expect([1, 100, 25_000].map((by) => unitFor(by, 'mm'))).toEqual(['mm', 'mm', 'mm']);
    expect([1, 100, 25_000].map((by) => unitFor(by, 'km'))).toEqual(['mm', 'm', 'km']);
  });
});

describe('несколько измерений', () => {
  it('складываются в единицах первого: длины с ломаными, площади отдельно', () => {
    const list = [{ measure: m('length', 100, 'm'), pts: inch }, { measure: m('path', 100, 'mm'), pts: [...inch, [72, 72]] as Point[] }, { measure: m('area', 100, 'm'), pts: square(72) }];
    expect(totals(list)).toEqual({ length: '7,62 м', area: undefined });
    expect(totals([...list, { measure: m('area', 48, 'ft'), pts: square(72) }])).toEqual({ length: '7,62 м', area: '7,94 м²' });
    expect(totals(list.slice(0, 1))).toEqual({ length: undefined, area: undefined });
  });
});

describe('как измерение выглядит на листе', () => {
  const o = (pts: Point[], measure: Measure) => {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [x, y, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    return { x, y, w, h, width: 1, size: 10, measure, points: pts.map(([a, b]): Point => [w ? (a - x) / w : 0, h ? (b - y) / h : 0]) };
  };

  it('подпись стоит над серединой линии и никогда не вверх ногами', () => {
    const at = (a: Point, b: Point) => art(o([a, b], m('length', 100, 'm'))).label;
    const flat = at([0, 50], [200, 50]);
    expect(flat).toMatchObject({ text: '7,06 м', angle: 0, x: 100 });
    expect(flat.y).toBeLessThan(0);
    // Ведёт линию справа налево — подпись та же
    expect(at([200, 50], [0, 50])).toEqual(flat);
    // Вертикальный размер читают снизу вверх, он слева от линии
    for (const up of [at([50, 0], [50, 200]), at([50, 200], [50, 0])]) {
      expect(up.angle).toBe(-90);
      expect(up.x).toBeLessThan(0);
      expect(up.y).toBeCloseTo(100, 6);
    }
    for (let a = 0; a < 360; a += 7) {
      const { angle } = at([300, 300], [300 + 100 * Math.cos((a * Math.PI) / 180), 300 + 100 * Math.sin((a * Math.PI) / 180)]);
      expect(angle).toBeGreaterThanOrEqual(-90);
      expect(angle).toBeLessThan(90);
    }
  });

  it('у ломаной подпись на самом длинном отрезке', () => {
    const { label } = art(o([[0, 0], [30, 0], [30, 200], [60, 200]], m('path', 100, 'm')));
    expect(label.angle).toBe(-90);
    expect(label.y).toBeCloseTo(100, 6);
  });

  it('подпись площади лежит внутри контура, даже когда его центр снаружи', () => {
    const box = art(o(square(100), m('area', 100, 'm'))).label;
    expect([box.x, box.y, box.angle]).toEqual([50, 50, 0]);
    // Подкова: центр масс приходится на пустое место между сторонами
    const horseshoe: Point[] = [[0, 0], [300, 0], [300, 300], [240, 300], [240, 60], [60, 60], [60, 300], [0, 300]];
    const { x, y } = art(o(horseshoe, m('area', 100, 'm'))).label;
    expect(y < 60 || x < 60 || x > 240).toBe(true);
    expect(Math.min(x, y, 300 - x)).toBeGreaterThan(15);
  });

  it('рамка вмещает и линию, и засечки, и подпись', () => {
    const { box, label, ticks, closed } = art(o([[100, 100], [130, 100]], m('length', 100, 'm')));
    expect(closed).toBe(false);
    expect(ticks).not.toBe('');
    expect(box.x).toBeLessThanOrEqual(15 - label.w / 2);
    expect(box.x + box.w).toBeGreaterThanOrEqual(15 + label.w / 2);
    expect(box.y).toBeLessThanOrEqual(label.y - label.h / 2);
    expect(box.y + box.h).toBeGreaterThan(2);
    const area = art(o(square(100), m('area', 100, 'm')));
    expect(area).toMatchObject({ closed: true, ticks: '' });
  });

  it('ловится по линии и по подписи, а площадь ещё и внутри', () => {
    const wall = o([[100, 100], [300, 100]], m('length', 100, 'm'));
    expect(over(wall, [200, 102])).toBe('line');
    expect(over(wall, [200, 91])).toBe('label');
    expect(over(wall, [120, 85])).toBe('');
    expect(over(wall, [120, 106], 6)).toBe('line');
    const up = o([[100, 100], [100, 300]], m('length', 100, 'm'));
    expect(over(up, [91, 185])).toBe('label');
    expect(over(up, [70, 200])).toBe('');
    const room = o(square(100), m('area', 100, 'm'));
    expect([over(room, [110, 110]), over(room, [150, 150]), over(room, [100, 130]), over(room, [220, 220])]).toEqual(['inside', 'label', 'line', '']);
  });
});
