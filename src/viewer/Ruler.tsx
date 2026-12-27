import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent as Press, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { MeasureObj } from '@/core/ops/bake';
import { IMPERIAL, inchName, METRIC, over, rimSaid, said, scaleName, scalesIn, unitFor, UNITS, type Measure, type Point, type Unit } from '@/core/measure';
import type { View } from '@/worker/views';
import { toast } from '@/app/toast';
import { t, texts } from '@/i18n';
import { Icon } from '@/ui/icons';
import { Button, Field, IconButton, Modal, NumberInput, Segmented, Select, useMenu, type MenuItem } from '@/ui/kit';
import { onStacked, stacked, touch } from '@/ui/system';
import { fromPoints, spin } from '@/editor/geometry';
import { track } from '@/editor/gesture';
import { ObjectView } from '@/editor/ObjectView';
import { docOf, finish, patch, snapOf, useEditor } from '@/editor/state';
import { MARK_ICONS, ours, without, type Mark } from './marks';
import { loadLines } from './pick';
import { draftOf, dropLaying, enough, finishLaying, knownScale, netOf, rescale, rulersOn, scaleAt, setScale, stepBack, useRuler, wordsOn, type Scale } from './measuring';
import { Net, type Catch } from './snap';
import type { Turn } from './spread';
import { setLook, setReadTool, useReader } from './state';

const WHAT: [Measure['what'], string][] = texts([['length', 'Длина'], ['path', 'Ломаная'], ['area', 'Площадь']]);
const HINTS: Record<Measure['what'], [mouse: string, finger: string]> = texts({
  length: ['Проведите линию от точки к точке', 'Проведите линию от точки к точке'],
  path: ['Щёлкайте по точкам, двойной щелчок закончит', 'Касайтесь точек одну за другой'],
  area: ['Обойдите углы и вернитесь в первый', 'Касайтесь углов один за другим'],
});
const UNIT_NAMES: [Unit, string][] = texts([['mm', 'Миллиметры'], ['cm', 'Сантиметры'], ['m', 'Метры'], ['km', 'Километры'], ['in', 'Дюймы'], ['ft', 'Футы']]);

type At = Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'pointerType'>;
const EMPTY = new Net(new Float32Array());
/** Документы, про которые уже сказали, что масштаб не указан */
const told = new Set<string>();

/* ---------- На листе ---------- */

interface Sheet {
  doc: string;
  index: number;
  view: View;
  z: number;
  turn: Turn;
  marks: Mark[];
  open?: Mark;
  at: (e: { clientX: number; clientY: number }) => Point;
  scroller: () => HTMLElement | null | undefined;
}

/** Инструмент «Измерить» на одном листе: линия идёт за рукой, точки прилипают к чертежу, а у открытого измерения есть ручки */
export function useMeasuring({ doc, index, view, z, turn, marks, open, at, scroller }: Sheet): { down: (e: Press) => void; hover: (e: Press) => void; leave: () => void; onLabel: boolean; node: ReactNode } {
  const on = useReader((s) => s.tool === 'measure');
  const laying = useRuler((s) => (s.laying?.doc === doc && s.laying.page === index ? s.laying : null));
  const known = useRuler((s) => s.known);
  const [tip, setTip] = useState<Catch | null>(null);
  const [finger, setFinger] = useState<{ low: boolean } | null>(null);
  const [onLabel, setOnLabel] = useState(false);
  const net = useRef(EMPTY);
  const busy = on || !!open?.ruler;
  useEffect(() => {
    if (!busy) return;
    let live = true;
    void netOf(view, index).then((n) => { if (live) net.current = n; });
    return () => { live = false; };
  }, [busy, view, index]);
  useEffect(() => { if (!on) { setTip(null); setOnLabel(false); } }, [on]);

  const { width, height } = view.pages[index];
  const spot = (e: At, from?: Point, skip?: string): Catch => {
    const [x, y] = at(e);
    const p: Point = [Math.min(width, Math.max(0, x)), Math.min(height, Math.max(0, y))];
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) return { at: p, how: 'free' };
    const more = [...marks.flatMap((m) => (m.key === skip ? [] : m.ruler?.pts ?? [])), ...(useRuler.getState().laying?.pts ?? [])];
    return net.current.catch(p, (e.pointerType === 'touch' ? 16 : 8) / z, { from, more, straight: e.shiftKey });
  };
  /** Палец закрывает то место, куда целится: рядом показываем его под лупой */
  const magnify = (e: At | null) => setFinger(e?.pointerType === 'touch' ? { low: e.clientY - (scroller()?.getBoundingClientRect().top ?? 0) < 150 } : null);
  const labelled = (p: Point) => marks.find((m) => m.ruler && over({ ...m.ruler, ...fromPoints(m.ruler.pts) }, p) === 'label');

  const down = (e: Press) => {
    const now = useRuler.getState().laying;
    const mine = now?.doc === doc && now.page === index ? now : null;
    // Начали на другом листе: там закрываем то, что уже получилось
    if (now && !mine) finishLaying();
    const label = !mine && !known && labelled(at(e));
    if (label) return useReader.setState({ card: { doc, key: label.key }, picked: null });
    const first = spot(e);
    const used = marks.filter((m) => m.ruler).at(-1)?.ruler;
    const fixed = mine?.pts ?? [first.at];
    // Подписи на одном листе одного размера, при каком бы увеличении их ни ставили
    if (!mine) useRuler.setState({ laying: { doc, page: index, pts: fixed, width: used?.width ?? Math.min(3, Math.max(0.5, 1.3 / z)), size: used?.size ?? Math.min(Math.min(width, height) / 45, Math.max(8, 11 / z)) } });
    const last = () => fixed.at(-1)!;
    setTip(mine ? spot(e, last()) : first);
    magnify(e.nativeEvent);
    track(e, {
      move(ev) {
        setTip(spot(ev, last()));
        magnify(ev);
      },
      up(ev, moved) {
        setFinger(null);
        const to = spot(ev, last());
        setTip(ev.pointerType === 'touch' ? null : to);
        // Первый щелчок ставит первую точку, дальше линия идёт за рукой
        if (mine || moved) place(to.at, 9 / z);
      },
      cancel() {
        setFinger(null);
        setTip(null);
        if (!mine) dropLaying();
      },
    }, { slack: e.pointerType === 'touch' ? 8 : 4, scroller: scroller() });
  };

  const place = (p: Point, near: number) => {
    const { laying: l } = useRuler.getState();
    if (!l) return;
    const close = (q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]) < near;
    const { what } = useReader.getState().look.measure;
    const done = (tip?: Point) => { finishLaying(tip); nudge(doc, index); };
    if (what === 'length' || known) return done(p);
    // Второй щелчок по той же точке заканчивает, щелчок по первой замыкает
    if (close(l.pts.at(-1)!)) return l.pts.length >= enough(what) ? done() : undefined;
    if (l.pts.length >= 3 && close(l.pts[0])) return done(what === 'area' ? undefined : l.pts[0]);
    useRuler.setState({ laying: { ...l, pts: [...l.pts, p] } });
  };

  const hover = (e: Press) => {
    const l = useRuler.getState().laying;
    const from = l?.doc === doc && l.page === index ? l.pts.at(-1) : undefined;
    const over = !from && !known && !!labelled(at(e));
    if (over !== onLabel) setOnLabel(over);
    setTip(over ? null : spot(e.nativeEvent, from));
  };

  const bend = (e: Press, m: Mark, i: number) => {
    e.stopPropagation();
    const before = snapOf(docOf(doc)!);
    const { card } = useReader.getState();
    const r = e.currentTarget.getBoundingClientRect();
    const [dx, dy] = [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
    const base = (m.own ?? ours(m.file!)) as MeasureObj;
    const start = m.own ? before : { ...without(before, [m]), objects: [...before.objects, base] };
    const { pts } = m.ruler!;
    track(e, {
      move(ev) {
        const c = spot({ clientX: ev.clientX - dx, clientY: ev.clientY - dy, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, shiftKey: ev.shiftKey, pointerType: ev.pointerType }, pts[i ? i - 1 : 1], m.key);
        setTip(c);
        magnify(ev);
        const next = { ...base, ...fromPoints(pts.map((p, k) => (k === i ? c.at : p))) };
        patch(doc, { erase: start.erase, objects: start.objects.map((o) => (o.id === base.id ? next : o)) });
        if (!m.own) useReader.setState({ card: { doc, key: base.id } });
      },
      up() { setTip(null); setFinger(null); finish(doc, before); },
      cancel() { setTip(null); setFinger(null); patch(doc, before); useReader.setState({ card }); },
    }, { slack: 1, scroller: scroller() });
  };

  const sketch = laying && draftOf(laying, tip?.at);
  const what = useReader((s) => s.look.measure.what);
  const closing = laying && what !== 'length' && !known && laying.pts.length > 2;
  const [ox, oy] = spin(0, finger?.low ? 92 : -92, -turn);
  return {
    down, hover, onLabel, leave: () => { setTip(null); setOnLabel(false); },
    node: (
      <>
        {sketch && <span className={known ? 'laying known' : 'laying'}><ObjectView o={sketch} z={z} doc={doc} quiet /></span>}
        {laying?.pts.map(([x, y], i) => <i key={i} className={closing && !i ? 'dot first' : 'dot'} style={{ left: x * z, top: y * z }} />)}
        {open?.ruler && open.ruler.pts.map(([x, y], i) => <i key={i} className="grip free" style={{ left: x * z, top: y * z }} onPointerDown={(e) => bend(e, open, i)} />)}
        {tip && tip.how !== 'free' && <i className={`catch ${tip.how}`} style={{ left: tip.at[0] * z, top: tip.at[1] * z }} />}
        {finger && tip && <Loupe at={tip.at} z={z} caught={tip.how !== 'free'} style={{ left: tip.at[0] * z + ox, top: tip.at[1] * z + oy }} />}
      </>
    ),
  };
}

/** Первое измерение без масштаба показывает размер на бумаге. Говорим об этом один раз. */
function nudge(doc: string, page: number): void {
  if (told.has(doc) || useRuler.getState().ask || scaleAt(doc, page).from !== 'none') return;
  told.add(doc);
  toast(t('Это размер на бумаге. Укажите масштаб чертежа, и измерение пересчитается.'), { action: { label: t('Указать масштаб'), run: () => useRuler.setState({ other: { doc, page } }) } });
}

const ROUND = 52;
/** Лупа над пальцем: место под ним вдвое крупнее */
function Loupe({ at: [x, y], z, caught, style }: { at: Point; z: number; caught: boolean; style: { left: number; top: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current!;
    const sheet = c.closest('.page')?.querySelector<HTMLCanvasElement>(':scope > canvas');
    const pen = c.getContext('2d');
    if (!sheet?.dataset.ready || !pen) return;
    const k = sheet.width / sheet.clientWidth;
    const half = ROUND / 2;
    c.width = c.height = ROUND * 2 * Math.min(devicePixelRatio || 1, 2);
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, c.width, c.height);
    pen.drawImage(sheet, (x * z - half) * k, (y * z - half) * k, ROUND * k, ROUND * k, 0, 0, c.width, c.height);
  }, [x, y, z]);
  return <span className={caught ? 'loupe caught' : 'loupe'} style={style}><canvas ref={ref} /></span>;
}

/* ---------- Масштаб: меню и окна ---------- */

const named = (by: number) => inchName(by) ?? scaleName(by);

function scales(doc: string, page: number, now: Scale, pick: (s: Scale) => void, mark?: string): (MenuItem | null)[] {
  const { unit: liked } = useReader.getState().look.measure;
  const inches = now.unit === 'ft' || now.unit === 'in';
  const written = scalesIn(wordsOn(doc, page));
  const item = (by: number, unit: Unit | undefined, label: string): MenuItem => ({ label, on: by === now.by, run: () => pick({ by, unit: unit ?? unitFor(by, liked) }) });
  return [
    ...written.map((w) => item(w.by, w.unit, t`${w.unit ? named(w.by) : scaleName(w.by)}, указан на листе`)),
    ...(written.length ? [null] : []),
    ...(inches ? IMPERIAL : METRIC).filter((by) => !written.some((w) => w.by === by)).map((by) => item(by, undefined, inches ? named(by) : scaleName(by))),
    null,
    { label: t('Другой масштаб и единицы…'), icon: 'sliders', run: () => useRuler.setState({ other: { doc, page, mark } }) },
    ...(mark ? [] : [{ label: t('По известному размеру…'), icon: 'ruler' as const, run: () => { dropLaying(); useRuler.setState({ known: true }); } }]),
  ];
}

/** Числа измерения в карточке. Масштаб можно поменять и у него одного. */
export function Facts({ doc, mark }: { doc: string; mark: Mark }) {
  const { measure, pts } = mark.ruler!;
  const menu = useMenu();
  return (
    <div className="facts">
      <output className="num">{said(measure, pts)}</output>
      {measure.what === 'area' && <span>{t`Периметр ${rimSaid(measure, pts)}`}</span>}
      <button type="button" className="as-link" onClick={menu.open(scales(doc, mark.page, measure, (s) => rescale(doc, mark, s), mark.key))}>{t`Масштаб ${scaleName(measure.by)}`}<Icon name="caretDown" size={12} /></button>
      {menu.node}
    </div>
  );
}

/** Настройки инструмента: что меряем и в каком масштабе */
export function RulerBar({ doc, view }: { doc: string; view: View }) {
  const look = useReader((s) => s.look.measure);
  const { laying, known } = useRuler(useShallow((s) => ({ laying: s.laying, known: s.known, set: s.set[doc] })));
  const page = useEditor((s) => s.at[doc] ?? 0);
  useEditor((s) => s.docs[doc]?.objects);
  const [, redraw] = useState(0);
  // На телефоне словам нет места: там одни значки
  const small = useSyncExternalStore(onStacked, stacked);
  const menu = useMenu();
  // Масштаб бывает написан на самом листе: дочитываем текст
  useEffect(() => {
    let live = true;
    void loadLines(view, [page]).then(() => live && redraw((n) => n + 1));
    return () => { live = false; };
  }, [view, page]);
  useEffect(() => () => { dropLaying(); useRuler.setState({ known: false }); }, []);
  const off = <IconButton small icon="x" label={known ? t('Отменить') : t('Убрать инструмент')} keys="Esc" onClick={() => (known ? useRuler.setState({ known: false, laying: null }) : setReadTool('text'))} />;
  if (known) return <><Icon name="ruler" size={18} /><span>{t('Проведите линию по размеру, который знаете')}</span>{off}</>;
  const scale = scaleAt(doc, laying?.page ?? page, laying?.pts[0]);
  const chain = laying && look.what !== 'length';
  return (
    <>
      {!chain && <Segmented<Measure['what']> label={t('Что измерить')} value={look.what} onValue={(what) => { dropLaying(); setLook({ measure: { ...look, what } }); }} options={WHAT.map(([k, title]) => (small ? [k, title, MARK_ICONS[k]] : [k, title]))} />}
      <button type="button" className="scale-btn" aria-label={t`Масштаб ${scaleName(scale.by)}, ${UNITS[scale.unit]}`} data-tip={scale.from === 'sheet' ? t('Масштаб взят из надписи на листе') : t('Масштаб чертежа')} onClick={menu.open(scales(doc, laying?.page ?? page, scale, (s) => setScale(doc, laying?.page ?? page, s)))}>
        <span className="num">{`${scaleName(scale.by)}, ${UNITS[scale.unit]}`}</span><Icon name="caretDown" size={13} />
      </button>
      {chain ? (
        <>
          <IconButton small icon="undo" label={t('Убрать последнюю точку')} keys="Backspace" onClick={stepBack} />
          <Button size="small" main disabled={laying.pts.length < enough(look.what)} onClick={() => { finishLaying(); nudge(doc, page); }}>{t('Готово')}</Button>
        </>
      ) : <span className="how">{HINTS[look.what][touch ? 1 : 0]}</span>}
      {off}
      {menu.node}
    </>
  );
}

const remember = (unit: Unit) => setLook({ measure: { ...useReader.getState().look.measure, unit } });
/** Сантиметр и дюйм бумаги */
const CM: Point[] = [[0, 0], [72 / 2.54, 0]];
const INCH: Point[] = [[0, 0], [72, 0]];

/** Окна масштаба: свой масштаб с единицами и размер, который человек знает */
export function RulerWindows() {
  const { other, ask } = useRuler(useShallow((s) => ({ other: s.other, ask: s.ask })));
  return <>{other && <Other key={`${other.page}${other.mark}`} {...other} />}{ask && <Known {...ask} />}</>;
}

function Other({ doc, page, mark }: { doc: string; page: number; mark?: string }) {
  const one = mark ? rulersOn(doc, page).find((m) => m.key === mark) : undefined;
  const [now] = useState<Scale>(() => one?.ruler!.measure ?? scaleAt(doc, page));
  const [by, setBy] = useState(now.by);
  const [unit, setUnit] = useState(now.unit);
  const close = () => useRuler.setState({ other: null });
  const apply = () => {
    remember(unit);
    close();
    if (one) rescale(doc, one, { by, unit });
    else setScale(doc, page, { by, unit });
  };
  return (
    <Modal title={t('Масштаб чертежа')} onClose={close} foot={<><Button onClick={close}>{t('Отмена')}</Button><Button main onClick={apply}>{t('Применить')}</Button></>}>
      <form className="two" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <Field label={t('Масштаб')}><span className="ratio">1 :<NumberInput value={by} onValue={setBy} min={0.001} max={10_000_000} label={t('Во сколько раз в жизни больше')} /></span></Field>
        <Field label={t('Единицы')}><Select value={unit} onValue={setUnit} options={UNIT_NAMES} label={t('Единицы')} /></Field>
        <button type="submit" hidden />
      </form>
      <p className="hint">{unit === 'ft' || unit === 'in' ? t`1 дюйм на листе — это ${said({ what: 'length', by, unit }, INCH)}` : t`1 см на листе — это ${said({ what: 'length', by, unit }, CM)}`}</p>
    </Modal>
  );
}

function Known({ doc, page, dots }: { doc: string; page: number; dots: number }) {
  const { unit: liked } = useReader((s) => s.look.measure);
  const [value, setValue] = useState(1);
  const [unit, setUnit] = useState(liked);
  const close = () => useRuler.setState({ ask: null });
  const scale = knownScale(dots, value, unit);
  const apply = () => { remember(unit); close(); setScale(doc, page, scale); };
  return (
    <Modal title={t('Известный размер')} onClose={close} foot={<><Button onClick={close}>{t('Отмена')}</Button><Button main onClick={apply}>{t('Применить')}</Button></>}>
      <form className="two" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <Field label={t('Настоящая длина')}><NumberInput value={value} onValue={setValue} min={0.001} max={10_000_000} label={t('Настоящая длина')} /></Field>
        <Field label={t('Единицы')}><Select value={unit} onValue={setUnit} options={UNIT_NAMES} label={t('Единицы')} /></Field>
        <button type="submit" hidden />
      </form>
      <p className="hint">{t`Масштаб получится ${scaleName(scale.by)}`}</p>
    </Modal>
  );
}
