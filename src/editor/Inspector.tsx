import { useState, type ReactNode } from 'react';
import { hasSeal } from '@/core/marks';
import type { ImageObj, MeasureObj, Obj, PdfObj, ShapeKind, ShapeObj, TextObj } from '@/core/ops/bake';
import { dateStyle } from '@/core/lexicon';
import { said, scaleName } from '@/core/measure';
import { parsePages } from '@/core/pages';
import { absolute, isMeasure } from '@/core/shapes';
import { BLENDS } from '@/tools/blends';
import { toolById } from '@/tools/registry';
import { useCustomFonts } from '@/app/custom-fonts';
import type { Asset } from '@/app/db';
import { AssetImage, importAsset } from '@/app/AssetField';
import { chooseFiles } from '@/app/desk';
import { FONT_GROUPS, PagesInput } from '@/app/Fields';
import { useLibrary } from '@/app/library';
import { Maker, type MakerKind } from '@/app/makers/Maker';
import { readFiles } from '@/app/read';
import { toast, toastError } from '@/app/toast';
import { Icon, type IconName } from '@/ui/icons';
import { Button, Check, ColorInput, Field, IconButton, INKS, Input, MARKERS, Modal, NumberInput, Segmented, Select, Slider, TextArea, type Choice } from '@/ui/kit';
import { align, clearBack, FIELD_NAMES, isCleared, placeFields, putDown, repeat, restoreBack, restyle, spread, toLibrary, uncrop, type Side } from './actions';
import { touch } from '@/ui/system';
import { BlendGrid } from './BlendGrid';
import { viewNow } from './files';
import { sizeFrom } from './geometry';
import { duplicate } from './menus';
import { ShapeBody, titleOf } from './ObjectView';
import { placingOf } from './pictures';
import { toTool } from './shell';
import { docOf, edit, remove, reorder, select, setStyle, setTool, showPage, useEditor, type Doc, type Style } from './state';
import { Tile } from '@/app/Tile';
import { lang, num, t, texts } from '@/i18n';

const MM = 72 / 25.4;
const SHAPES: Choice<ShapeKind>[] = texts([['rect', 'Прямоугольник'], ['ellipse', 'Овал'], ['triangle', 'Треугольник'], ['star', 'Звезда'], ['line', 'Линия'], ['arrow', 'Стрелка'], ['double-arrow', 'Двойная стрелка'], ['poly', 'Ломаная по точкам'], ['check', 'Галочка'], ['cross', 'Крестик']]);
const DASH: Choice<NonNullable<ShapeObj['dash']>>[] = texts([['solid', 'Сплошная'], ['dash', 'Штрихи'], ['dot', 'Точки']]);
const MARKS: Choice<Style['mark']['style']>[] = texts([['highlight', 'Маркер'], ['underline', 'Подчёркивание'], ['strike', 'Зачёркивание'], ['squiggly', 'Волнистая линия']]);
const SIDES: [Side, IconName, string][] = texts([['left', 'objLeft', 'по левому краю'], ['center', 'objCenter', 'по центру'], ['right', 'objRight', 'по правому краю'], ['top', 'objTop', 'по верху'], ['middle', 'objMiddle', 'посередине'], ['bottom', 'objBottom', 'по низу']]);

/** Панель справа: свойства выбранного или настройки инструмента */
export function Inspector({ doc: d }: { doc: Doc }) {
  const list = d.objects.filter((o) => d.selected.includes(o.id));
  const idle = useEditor((s) => s.tool === 'select') && !list.length;
  return (
    <aside
      className={idle ? 'insp idle' : 'insp'} aria-label={t('Свойства')}
      // Кнопки панели не забирают курсор у текста, который сейчас печатают
      onPointerDown={(e) => { if (useEditor.getState().editing && !(e.target as Element).closest('input, select, textarea')) e.preventDefault(); }}
    >
      {list.length > 1 ? <Several d={d} list={list} /> : list.length ? <One key={list[0].id} d={d} o={list[0]} /> : <Options d={d} />}
    </aside>
  );
}

/* ---------- Свойства выбранного ---------- */

/** Измерение не прячут, не наклоняют и не заливают: тогда число на нём разошлось бы с чертежом */
const looksLikeInk = (o: Obj) => ['text', 'image', 'pdf', 'shape', 'ink'].includes(o.kind) && !isMeasure(o);

function Head({ d, list, title }: { d: Doc; list: Obj[]; title: string }) {
  const ids = list.map((o) => o.id);
  const locked = list.every((o) => o.locked);
  const text = list.length === 1 && list[0].kind === 'text' && !locked;
  const typing = useEditor((s) => s.editing === ids[0]);
  return (
    <div className="insp-head">
      <h2>{title}</h2>
      {text && !typing && <IconButton icon="pencil" label={t('Изменить текст')} keys="Enter" onClick={() => useEditor.setState({ editing: ids[0] })} />}
      <IconButton icon="copy" label={t('Дублировать')} keys="Ctrl D" onClick={() => duplicate(d.id)} />
      <IconButton icon={locked ? 'lock' : 'lockOpen'} label={locked ? t('Снять закрепление') : t('Закрепить на месте')} pressed={locked} onClick={() => edit(d.id, ids, (o) => ({ ...o, locked: !locked || undefined }))} />
      <IconButton icon="trash" label={t('Удалить')} keys="Delete" onClick={() => remove(d.id, ids)} />
    </div>
  );
}

function Several({ d, list }: { d: Doc; list: Obj[] }) {
  const ids = list.map((o) => o.id);
  const texts = list.filter((o): o is TextObj => o.kind === 'text');
  return (
    <>
      <Head d={d} list={list} title={t`Выбрано: ${list.length}`} />
      <Aligns d={d} ids={ids} several={list.length} />
      {texts.length > 0 && <TextStyle v={{ ...texts[0], fill: texts[0].fill ?? '' } as Style['text']} set={(p) => void restyle(d.id, ids, p)} />}
      {list.every(looksLikeInk) && (
        <>
          <Field label={t('Наложение')}><Select value={list[0].blend ?? 'normal'} onValue={(v) => edit(d.id, ids, (o) => ({ ...o, blend: v === 'normal' ? undefined : (v as Obj['blend']) }))} groups={BLENDS} label={t('Наложение')} /></Field>
          <Opacity d={d} ids={ids} value={list[0].opacity} />
        </>
      )}
      <Repeat d={d} ids={ids} />
    </>
  );
}

function One({ d, o }: { d: Doc; o: Obj }) {
  const set = (p: object, merge = '') => edit(d.id, [o.id], (x) => ({ ...x, ...p }) as Obj, merge);
  const crop = useEditor((s) => s.crop === o.id);
  if (crop && o.kind === 'image') {
    return (
      <>
        <h2>{t('Обрезать картинку')}</h2>
        <p className="hint">{t('Потяните края рамки. Лишнее не удаляется: его можно открыть снова.')}</p>
        <Button main onClick={() => useEditor.setState({ crop: null })}>{t('Готово')}</Button>
        {o.crop && <Button onClick={() => edit(d.id, [o.id], (x) => uncrop(x as ImageObj))}>{t('Показать целиком')}</Button>}
      </>
    );
  }
  const picture = o.kind === 'image' || o.kind === 'pdf';
  return (
    <>
      <Head d={d} list={[o]} title={titleOf(o)} />
      {o.kind === 'text' && <TextStyle v={{ ...o, fill: o.fill ?? '' } as Style['text']} set={(p) => void restyle(d.id, [o.id], 'fill' in p ? { ...p, fill: p.fill || undefined } : p)} />}
      {o.kind === 'image' && <Photo d={d} o={o} />}
      {isMeasure(o) ? <Ruled o={o} set={set} /> : o.kind === 'shape' && <ShapeStyle v={o} set={(p, m) => set(p, m)} />}
      {o.kind === 'ink' && (
        <>
          <Field label={t('Цвет')}><ColorInput value={o.color} onValue={(color) => set({ color })} colors={o.marker ? MARKERS : INKS} label={t('Цвет')} /></Field>
          <Field label={t('Толщина')}><NumberInput value={o.width} onValue={(width) => set({ width }, 'width')} min={0.3} max={60} step={0.2} unit={t('пт')} label={t('Толщина')} /></Field>
        </>
      )}
      {o.kind === 'mark' && <MarkStyle v={o} set={(p) => set(p)} />}
      {o.kind === 'note' && (
        <>
          <Field label={t('Текст заметки')} hint={t('В файле это значок, который раскрывается по нажатию')}><TextArea autoFocus={!o.text} value={o.text} onValue={(text) => set({ text }, 'note')} rows={6} aria-label={t('Текст заметки')} /></Field>
          <Field label={t('Цвет')}><ColorInput value={o.color} onValue={(color) => set({ color })} colors={MARKERS} label={t('Цвет')} /></Field>
        </>
      )}
      {o.kind === 'link' && <LinkStyle d={d} o={o} set={set} />}
      {o.kind === 'redact' && (
        <>
          <Segmented value={o.black ? 'black' : 'white'} onValue={(v) => set({ black: v === 'black' })} label={t('Цвет')} options={[['black', t('Чёрным')], ['white', t('Белым')]]} />
          <p className="note">{t('При сохранении всё, что под закраской, удаляется из файла: и текст, и картинка. Вернуть это из сохранённого файла нельзя.')}</p>
        </>
      )}
      {o.kind === 'field' && <FieldStyle o={o} set={set} />}
      {picture && <BlendGrid d={d} o={o} onValue={(v) => set({ blend: v === 'normal' ? undefined : v })} />}
      {looksLikeInk(o) && <Opacity d={d} ids={[o.id]} value={o.opacity} />}
      {looksLikeInk(o) && <Check value={!!o.under} onValue={(under) => set({ under: under || undefined })} hint={o.under ? t('На сканах объект скрыт под картинкой страницы') : undefined}>{t('Положить под текст страницы')}</Check>}
      {looksLikeInk(o) && !picture && <More title={t('Наложение')} value={BLENDS.flatMap((g) => g.options).find(([v]) => v === (o.blend ?? 'normal'))?.[1].replace(/:.*/, '')}><BlendGrid d={d} o={o} onValue={(v) => set({ blend: v === 'normal' ? undefined : v })} /></More>}
      {o.kind !== 'mark' && <More title={t('Место и размер')}><Place d={d} o={o} set={set} /></More>}
      <Repeat d={d} ids={[o.id]} />
      {picture && <Button quiet icon="books" onClick={() => toLibrary(o as ImageObj | PdfObj, titleOf(o))}>{t('В библиотеку')}</Button>}
    </>
  );
}

const More = ({ title, value, children }: { title: string; value?: ReactNode; children: ReactNode }) => (
  <details className="more"><summary>{title}<span>{value}</span><Icon name="caretDown" size={14} /></summary><div>{children}</div></details>
);

function Opacity({ d, ids, value = 1 }: { d: Doc; ids: string[]; value?: number }) {
  return (
    <Field label={t('Непрозрачность')} value={`${Math.round(value * 100)} %`}>
      <Slider value={value * 100} onValue={(v) => edit(d.id, ids, (o) => ({ ...o, opacity: v >= 100 ? undefined : v / 100 }), 'opacity')} min={5} max={100} label={t('Непрозрачность')} />
    </Field>
  );
}

function TextStyle({ v, set }: { v: Style['text']; set: (p: Partial<Style['text']>) => void }) {
  const own = useCustomFonts();
  const groups = own.length ? [...FONT_GROUPS, { title: t('Свои'), options: own.map((a): Choice => [`custom:${a.id}`, a.name]) }] : FONT_GROUPS;
  return (
    <>
      <div className="font-row">
        <Select value={v.font} onValue={(font) => set({ font })} groups={groups} label={t('Шрифт')} />
        <NumberInput value={v.size} onValue={(size) => set({ size })} min={3} max={400} unit={t('пт')} label={t('Размер')} />
      </div>
      <div className="insp-row">
        <IconButton icon="textB" label={t('Жирный')} pressed={!!v.bold} onClick={() => set({ bold: !v.bold })} />
        <IconButton icon="textI" label={t('Курсив')} pressed={!!v.italic} onClick={() => set({ italic: !v.italic })} />
        <IconButton icon="textU" label={t('Подчёркнутый')} pressed={!!v.underline} onClick={() => set({ underline: !v.underline })} />
        <IconButton icon="textS" label={t('Зачёркнутый')} pressed={!!v.strike} onClick={() => set({ strike: !v.strike })} />
      </div>
      <div className="insp-row">
        {([['left', 'alignLeft', t('По левому краю')], ['center', 'alignCenter', t('По центру')], ['right', 'alignRight', t('По правому краю')], ['justify', 'alignJustify', t('По ширине')]] as const).map(([a, icon, label]) => (
          <IconButton key={a} icon={icon} label={label} pressed={v.align === a} onClick={() => set({ align: a })} />
        ))}
      </div>
      <Field label={t('Цвет')}><ColorInput value={v.color} onValue={(color) => set({ color })} label={t('Цвет текста')} /></Field>
      <Field label={t('Подложка')}><ColorInput value={v.fill || undefined} onValue={(fill) => set({ fill })} colors={['#ffffff', ...MARKERS.slice(0, 4)]} none label={t('Цвет подложки')} /></Field>
      <Field label={t('Межстрочный интервал')} value={num(v.leading)}><Slider value={v.leading} onValue={(leading) => set({ leading })} min={0.8} max={2.5} step={0.05} label={t('Межстрочный интервал')} /></Field>
    </>
  );
}

const linear = (k: ShapeKind) => ['line', 'arrow', 'double-arrow', 'poly', 'check', 'cross'].includes(k);

function ShapeStyle({ v, set }: { v: Style['shape']; set: (p: Partial<Style['shape']>, merge?: string) => void }) {
  return (
    <>
      <Field label={t('Линия')}><ColorInput value={v.stroke || undefined} onValue={(stroke) => set({ stroke })} none={!linear(v.shape)} label={t('Цвет линии')} /></Field>
      {!linear(v.shape) && <Field label={t('Заливка')}><ColorInput value={v.fill || undefined} onValue={(fill) => set({ fill })} none label={t('Цвет заливки')} /></Field>}
      <div className="two">
        <Field label={t('Толщина')}><NumberInput value={v.width} onValue={(width) => set({ width }, 'width')} min={0} max={60} step={0.5} unit={t('пт')} label={t('Толщина')} /></Field>
        <Field label={t('Вид||линии')}><Select value={v.dash ?? 'solid'} onValue={(dash) => set({ dash })} options={DASH} label={t('Вид линии')} /></Field>
      </div>
      {v.shape === 'rect' && <Field label={t('Скругление')} value={t`${v.radius ?? 0} пт`}><Slider value={v.radius ?? 0} onValue={(radius) => set({ radius }, 'radius')} min={0} max={40} label={t('Скругление')} /></Field>}
    </>
  );
}

/** Измерение: число меняют, двигая точки, а здесь только то, как оно выглядит */
function Ruled({ o, set }: { o: MeasureObj; set: (p: object, merge?: string) => void }) {
  return (
    <>
      <div className="facts"><output className="num">{said(o.measure, absolute(o))}</output><span>{t`Масштаб ${scaleName(o.measure.by)}`}</span></div>
      <Field label={t('Цвет')}><ColorInput value={o.stroke} onValue={(stroke) => set({ stroke })} label={t('Цвет')} /></Field>
      <div className="two">
        <Field label={t('Толщина')}><NumberInput value={o.width} onValue={(width) => set({ width }, 'width')} min={0.3} max={20} step={0.1} unit={t('пт')} label={t('Толщина')} /></Field>
        <Field label={t('Размер букв')}><NumberInput value={o.size ?? 10} onValue={(size) => set({ size }, 'size')} min={3} max={96} unit={t('пт')} label={t('Размер букв')} /></Field>
      </div>
    </>
  );
}

function MarkStyle({ v, set }: { v: Style['mark']; set: (p: Partial<Style['mark']>) => void }) {
  const wash = v.style === 'highlight';
  return (
    <>
      <Field label={t('Вид||линии')}>
        <Select value={v.style} label={t('Вид пометки')} options={MARKS} onValue={(style) => {
          // Жёлтая линия под текстом не видна, а красный маркер закрывает буквы
          const color = style === 'highlight' ? (MARKERS.includes(v.color) ? v.color : MARKERS[0]) : MARKERS.includes(v.color) ? '#bf3420' : v.color;
          set({ style, color });
        }} />
      </Field>
      <Field label={t('Цвет')}><ColorInput value={v.color} onValue={(color) => set({ color })} colors={wash ? MARKERS : INKS} label={t('Цвет')} /></Field>
    </>
  );
}

function LinkStyle({ d, o, set }: { d: Doc; o: Extract<Obj, { kind: 'link' }>; set: (p: object, merge?: string) => void }) {
  const count = viewNow(d.source)?.pages.length ?? 1;
  const inner = o.target !== undefined;
  return (
    <>
      <Segmented value={inner ? 'page' : 'url'} onValue={(v) => set(v === 'page' ? { target: 0, url: undefined } : { target: undefined, url: '' })} label={t('Куда ведёт')} options={[['url', t('На сайт')], ['page', t('На страницу')]]} />
      {inner ? <Field label={t`Страница, всего ${count}`}><NumberInput value={o.target! + 1} onValue={(v) => set({ target: Math.round(v) - 1 }, 'target')} min={1} max={count} label={t('Страница')} /></Field>
        : <Field label={t('Адрес')}><Input autoFocus={!o.url} value={o.url ?? ''} onValue={(url) => set({ url }, 'url')} placeholder="https://example.com" inputMode="url" aria-label={t('Адрес ссылки')} /></Field>}
    </>
  );
}

function FieldStyle({ o, set }: { o: Extract<Obj, { kind: 'field' }>; set: (p: object, merge?: string) => void }) {
  const small = o.type === 'check' || o.type === 'radio';
  return (
    <>
      <p className="hint">{FIELD_NAMES[o.type]}</p>
      <Field label={t('Имя поля')} hint={o.type === 'radio' ? t('У кружков одной группы имя одно и то же') : undefined}><Input value={o.name} onValue={(name) => set({ name }, 'name')} aria-label={t('Имя поля')} /></Field>
      {o.type === 'radio' && <Field label={t('Что означает этот кружок')}><Input value={o.options?.[0] ?? ''} onValue={(v) => set({ options: [v] }, 'options')} aria-label={t('Значение')} /></Field>}
      {(o.type === 'select' || o.type === 'list') && <Field label={t('Варианты, по одному в строке')}><TextArea value={(o.options ?? []).join('\n')} onValue={(v) => set({ options: v.split('\n') }, 'options')} rows={4} aria-label={t('Варианты')} /></Field>}
      {o.type === 'button' ? (
        <>
          <Field label={t('Надпись')}><Input value={o.label ?? ''} onValue={(label) => set({ label }, 'label')} aria-label={t('Надпись на кнопке')} /></Field>
          <Field label={t('Что делает')}><Select value={o.action ?? 'print'} onValue={(action) => set({ action })} label={t('Действие')} options={[['print', t('Печатает документ')], ['reset', t('Очищает форму')], ['url', t('Открывает сайт')]]} /></Field>
          {o.action === 'url' && <Field label={t('Адрес')}><Input value={o.url ?? ''} onValue={(url) => set({ url }, 'url')} placeholder="https://example.com" aria-label={t('Адрес')} /></Field>}
        </>
      ) : o.type !== 'signature' && !small && <Field label={t('Заполнено заранее')}><Input value={o.value ?? ''} onValue={(value) => set({ value: value || undefined }, 'value')} aria-label={t('Значение')} /></Field>}
      {small && <Check value={!!o.value} onValue={(on) => set({ value: on ? 'on' : undefined })}>{t('Отмечено заранее')}</Check>}
      {o.type === 'date' && <Field label={t('Запись даты')}><Select value={o.format ?? dateStyle('', lang())} onValue={(format) => set({ format })} label={t('Запись даты')} options={[['dd.mm.yyyy', '31.12.2026'], ['mm/dd/yyyy', '12/31/2026'], ['dd/mm/yyyy', '31/12/2026'], ['yyyy-mm-dd', '2026-12-31']]} /></Field>}
      {o.type === 'text' && <Field label={t('Клеток для букв')} hint={t('По букве в клетку. 0 — обычная строка.')}><NumberInput value={o.comb ?? 0} onValue={(comb) => set({ comb: comb || undefined }, 'comb')} min={0} max={60} label={t('Клеток для букв')} /></Field>}
      {!small && o.type !== 'signature' && <Field label={t('Размер букв')}><NumberInput value={o.size ?? 11} onValue={(size) => set({ size }, 'size')} min={5} max={48} unit={t('пт')} label={t('Размер букв')} /></Field>}
      <Check value={!!o.required} onValue={(required) => set({ required: required || undefined })}>{t('Обязательно заполнить')}</Check>
    </>
  );
}

/** Программа сама находит в бланке пустые строки, клетки и квадратики */
function FindFields({ doc }: { doc: string }) {
  const [busy, setBusy] = useState('');
  const page = useEditor((s) => s.at[doc] ?? 0);
  const find = (pages: string) => {
    setBusy(pages || 'all');
    placeFields(doc, pages).catch(toastError).finally(() => setBusy(''));
  };
  return (
    <>
      <h3>{t('Найти места в бланке')}</h3>
      <div className="insp-row">
        <Button size="small" busy={busy === 'all'} disabled={!!busy} onClick={() => find('')}>{t('Во всём файле')}</Button>
        <Button size="small" busy={!!busy && busy !== 'all'} disabled={!!busy} onClick={() => find(String(page + 1))}>{t('На этой странице')}</Button>
      </div>
      <p className="hint">{t('Поля встанут на пустые строки, клетки и квадратики. Проверьте их и поправьте, если нужно.')}</p>
    </>
  );
}

function Photo({ d, o }: { d: Doc; o: ImageObj }) {
  const [power, setPower] = useState(0.5);
  const [busy, setBusy] = useState(false);
  const cleared = isCleared(o);
  const clear = (v: number) => {
    setPower(v);
    setBusy(true);
    clearBack(d.id, o, 0.9 - v * 0.55).catch(toastError).finally(() => setBusy(false));
  };
  return (
    <div className="stacked">
      <div className="insp-row">
        <Button icon="crop" size="small" onClick={() => useEditor.setState({ crop: o.id })}>{t('Обрезать')}</Button>
        <Button icon="drop" size="small" busy={busy} aria-pressed={cleared} onClick={() => (cleared ? restoreBack(d.id, o) : clear(power))}>{cleared ? t('Вернуть фон') : t('Убрать белый фон')}</Button>
      </div>
      {cleared && <Field label={t('Сколько фона убрать')}><Slider value={power} onValue={setPower} onCommit={() => clear(power)} min={0} max={1} step={0.02} label={t('Сколько фона убрать')} /></Field>}
    </div>
  );
}

function Place({ d, o, set }: { d: Doc; o: Obj; set: (p: object, merge?: string) => void }) {
  const show = (v: number) => +(v / MM).toFixed(1);
  const turns = looksLikeInk(o);
  const size = (w: number, h: number) => {
    if (o.kind === 'text') return void restyle(d.id, [o.id], { w, auto: false }, 'size');
    set(sizeFrom(o, w, h), 'size');
  };
  const keep = o.kind === 'image' || o.kind === 'pdf';
  return (
    <div className="stacked">
      <Aligns d={d} ids={[o.id]} several={1} />
      <div className="two">
        <Field label={t('Слева')}><NumberInput value={show(o.x)} onValue={(v) => set({ x: v * MM }, 'x')} unit={t('мм')} label={t('Отступ слева')} /></Field>
        <Field label={t('Сверху')}><NumberInput value={show(o.y)} onValue={(v) => set({ y: v * MM }, 'y')} unit={t('мм')} label={t('Отступ сверху')} /></Field>
        <Field label={t('Ширина')}><NumberInput value={show(o.w)} onValue={(v) => size(v * MM, keep ? (v * MM * o.h) / o.w : o.h)} min={0.5} unit={t('мм')} label={t('Ширина')} /></Field>
        <Field label={t('Высота')}>{o.kind === 'text' ? <p className="inp" style={{ background: 'none', color: 'var(--ink-3)' }}>{t`${num(show(o.h))} мм`}</p> : <NumberInput value={show(o.h)} onValue={(v) => size(keep ? (v * MM * o.w) / o.h : o.w, v * MM)} min={0.5} unit={t('мм')} label={t('Высота')} />}</Field>
      </div>
      {turns && (
        <div className="two">
          <Field label={t('Наклон')}><NumberInput value={o.angle ?? 0} onValue={(v) => set({ angle: ((v % 360) + 360) % 360 || undefined }, 'angle')} min={-360} max={360} unit="°" label={t('Наклон')} /></Field>
          <Field label={t('Отразить')}>
            <span className="insp-row">
              <IconButton icon="flipH" label={t('Слева направо')} pressed={!!o.flipX} onClick={() => set({ flipX: !o.flipX || undefined })} />
              <IconButton icon="flipV" label={t('Сверху вниз')} pressed={!!o.flipY} onClick={() => set({ flipY: !o.flipY || undefined })} />
            </span>
          </Field>
        </div>
      )}
      <div className="insp-row">
        <IconButton icon="stackFront" label={t('На самый верх')} onClick={() => reorder(d.id, [o.id], 'front')} />
        <IconButton icon="arrowUp" label={t('Выше')} onClick={() => reorder(d.id, [o.id], 'up')} />
        <IconButton icon="arrowDown" label={t('Ниже')} onClick={() => reorder(d.id, [o.id], 'down')} />
        <IconButton icon="stackBack" label={t('В самый низ')} onClick={() => reorder(d.id, [o.id], 'back')} />
      </div>
    </div>
  );
}

function Aligns({ d, ids, several }: { d: Doc; ids: string[]; several: number }) {
  return (
    <Field label={several > 1 ? t('Выровнять') : t('Поставить на листе')}>
      <div className="insp-row">
        {SIDES.map(([side, icon, label]) => <IconButton key={side} icon={icon} label={t`Выровнять ${label}${several > 1 ? '' : t(' листа')}`} onClick={() => align(d.id, ids, side)} />)}
      </div>
      {several > 2 && (
        <div className="insp-row">
          <Button size="small" onClick={() => spread(d.id, ids, 'x')}>{t('Поровну в ряд')}</Button>
          <Button size="small" onClick={() => spread(d.id, ids, 'y')}>{t('Поровну в столбик')}</Button>
        </div>
      )}
    </Field>
  );
}

/** Та же печать на каждой странице */
function Repeat({ d, ids }: { d: Doc; ids: string[] }) {
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState('');
  const [alive, setAlive] = useState(true);
  const count = viewNow(d.source)?.pages.length ?? 1;
  if (count < 2) return null;
  const pictures = d.objects.some((o) => ids.includes(o.id) && (o.kind === 'image' || o.kind === 'pdf'));
  const done = () => {
    try {
      const list = parsePages(pages, count);
      repeat(d.id, ids, [...new Set(list)], alive && pictures);
      toast(t`Поставлено на страницы: ${pages.trim() || t('все')}`, { kind: 'good' });
      setOpen(false);
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <>
      <Button icon="files" onClick={() => setOpen(true)}>{t('Повторить на страницах')}</Button>
      {open && (
        <Modal title={t('На каких страницах повторить?')} onClose={() => setOpen(false)} foot={<><Button onClick={() => setOpen(false)}>{t('Отмена')}</Button><Button main onClick={done}>{t('Повторить')}</Button></>}>
          <PagesInput value={pages} onValue={setPages} file={{ ...d.source, pages: count }} all label={t('Страницы')} />
          {pictures && <Check value={alive} onValue={setAlive} hint={t('Каждый оттиск чуть сдвинут и наклонён, как если бы его ставили рукой')}>{t('Не ставить под копирку')}</Check>}
        </Modal>
      )}
    </>
  );
}

/* ---------- Настройки инструментов ---------- */

function Kinds<T extends string>({ value, onValue, options, label }: { value: T; onValue: (v: T) => void; options: [T, string, ReactNode][]; label: string }) {
  return (
    <div className="kinds" role="radiogroup" aria-label={label}>
      {options.map(([v, title, pic]) => <button key={v} type="button" role="radio" aria-checked={value === v} aria-label={title} data-tip={title} onClick={() => onValue(v)}>{pic}</button>)}
    </div>
  );
}

function Options({ d }: { d: Doc }) {
  const tool = useEditor((s) => s.tool);
  const s = useEditor((x) => x.style);
  switch (tool) {
    case 'sign': return (
      <>
        <Shelf title={t('Подпись')} types={['signature']} make="signature" label={t('Создать подпись')} />
        <p className="hint">{t('Нужна электронная подпись с сертификатом?')}{' '}<button type="button" className="as-link" onClick={() => void toTool(d.id, 'sign')}>{t('Подписать сертификатом')}</button></p>
      </>
    );
    case 'stamp': return <Shelf title={t('Печать')} types={['stamp']} make="stamp" label={t('Создать печать')} />;
    case 'image': return <Shelf title={t('Картинка')} types={['image', 'clip']} />;
    case 'text': return (
      <>
        <h2>{t('Текст')}</h2>
        <div className="kinds named" role="radiogroup" aria-label={t('Что поставить')}>
          {([['text', t('Текст'), 'textT'], ['date', t('Дата'), 'calendar'], ['check', t('Галочка'), 'check'], ['cross', t('Крестик'), 'x']] as const).map(([v, title, icon]) => (
            <button key={v} type="button" role="radio" aria-checked={s.insert === v} onClick={() => setStyle('insert', v)}><Icon name={icon} size={20} />{title}</button>
          ))}
        </div>
        <p className="hint">{s.insert === 'text' ? t('Нажмите на страницу и печатайте. На строке бланка текст сам встанет на линию.') : s.insert === 'date' ? t('Нажмите там, где поставить сегодняшнюю дату.') : t('Нажмите на клетку бланка.')}</p>
        <TextStyle v={s.text} set={(p) => setStyle('text', p)} />
      </>
    );
    case 'edit': return (
      <>
        <h2>{t('Править страницу')}</h2>
        <Segmented value={s.edit} onValue={(v) => setStyle('edit', v)} label={t('Что брать')} options={[['block', t('Абзац')], ['line', t('Строку')], ['word', t('Слово')]]} />
        <p className="hint">{t('Нажмите на надпись, чтобы переписать её, или потяните, чтобы переставить. Картинки тоже снимаются со страницы.')}</p>
        <p className="hint">{t('Шрифт подбирается похожий: внутри PDF обычно лежат не все его буквы.')}</p>
      </>
    );
    case 'cut': return (
      <>
        <h2>{t('Вырезать')}</h2>
        <Field label={t('Чем обводить')}><Segmented value={s.cut.lasso ? 'lasso' : 'rect'} onValue={(v) => setStyle('cut', { lasso: v === 'lasso' })} label={t('Чем обводить')} options={[['rect', t('Рамкой')], ['lasso', t('От руки')]]} /></Field>
        <Field label={t('Что получить')}><Segmented value={s.cut.as} onValue={(as) => setStyle('cut', { as })} label={t('Что получить')} options={[['vector', t('Копию')], ['image', t('Картинку')], ['text', t('Текст')]]} /></Field>
        {s.cut.as === 'image' && <Check value={s.cut.clear} onValue={(clear) => setStyle('cut', { clear })} hint={t('Подойдёт для подписи или печати на скане')}>{t('Убрать белый фон')}</Check>}
        {s.cut.as !== 'text' && !s.cut.lasso && <Check value={s.cut.remove} onValue={(remove) => setStyle('cut', { remove })}>{t('Стереть на прежнем месте')}</Check>}
        <p className="hint">{s.cut.as === 'text' ? t('Обведите нужное на странице. Текст можно скопировать или поставить на лист. На скане он распознаётся.') : t`Обведите нужное на странице. Вырезка прилипнет к курсору, и её можно поставить в любой открытый документ.${s.cut.as === 'vector' ? t(' Буквы и линии останутся резкими при любом размере.') : ''}`}</p>
        <Shelf title={t('Недавние вырезки')} types={['clip']} quiet />
      </>
    );
    case 'mark': return <><h2>{t('Пометка')}</h2><p className="hint">{t('Проведите по тексту. На скане обведите нужное место.')}</p><MarkStyle v={s.mark} set={(p) => setStyle('mark', p)} /></>;
    case 'pen': {
      const key = s.pen.marker ? 'marker' : 'pen';
      return (
        <>
          <h2>{t('Перо')}</h2>
          <Segmented value={key} onValue={(v) => setStyle('pen', { marker: v === 'marker' })} label={t('Чем рисовать')} options={[['pen', t('Ручка')], ['marker', t('Маркер')]]} />
          <Field label={t('Цвет')}><ColorInput value={s[key].color} onValue={(color) => setStyle(key, { color })} colors={s.pen.marker ? MARKERS : INKS} label={t('Цвет')} /></Field>
          <Field label={t('Толщина')} value={t`${num(s[key].width)} пт`}><Slider value={s[key].width} onValue={(width) => setStyle(key, { width })} min={s.pen.marker ? 4 : 0.4} max={s.pen.marker ? 40 : 10} step={0.2} label={t('Толщина')} /></Field>
          <p className="hint">{touch ? t('Нажим пера учитывается.') : t('С клавишей Shift линия идёт ровно. Нажим пера учитывается.')}</p>
        </>
      );
    }
    case 'shape': return (
      <>
        <h2>{t('Фигуры')}</h2>
        <Kinds value={s.shape.shape} onValue={(shape) => setStyle('shape', { shape })} label={t('Фигура')} options={SHAPES.map(([k, title]) => [k, title, <ShapeBody key={k} z={1} o={{ id: k, page: 0, kind: 'shape', x: 0, y: 0, w: 26, h: k === 'line' || k.includes('arrow') ? 14 : 22, ...s.shape, shape: k, stroke: s.shape.stroke || undefined, fill: linear(k) ? undefined : s.shape.fill || undefined, width: Math.min(2.5, Math.max(1.2, s.shape.width)), points: k === 'line' || k.includes('arrow') ? [[0, 1], [1, 0]] : k === 'poly' ? [[0, 1], [0.35, 0.1], [0.6, 0.75], [1, 0]] : undefined }} />])} />
        <ShapeStyle v={s.shape} set={(p) => setStyle('shape', p)} />
        <p className="hint">{s.shape.shape === 'poly' ? t('Ставьте точки одну за другой. Двойное нажатие заканчивает линию, нажатие на первую точку замыкает её.') : touch ? t('Проведите по странице.') : t('Проведите по странице. С клавишей Shift стороны равны, а линия идёт ровно.')}</p>
      </>
    );
    case 'hide': return (
      <>
        <h2>{t('Закрасить')}</h2>
        <Segmented value={s.hide} onValue={(v) => setStyle('hide', v)} label={t('Цвет')} options={[['black', t('Чёрным')], ['white', t('Белым')]]} />
        <p className="hint">{t('Обведите область. При сохранении всё, что под ней, удаляется из файла насовсем, а не просто прячется.')}</p>
        <p className="hint">{t('Те же слова могут стоять в закладках и в названии файла.')}{' '}<button type="button" className="as-link" onClick={() => void toTool(d.id, 'redact')}>{t('Найти и убрать везде')}</button></p>
      </>
    );
    case 'field': return (
      <>
        <h2>{t('Поле формы')}</h2>
        <Field label={t('Вид||линии')}><Select value={s.field} onValue={(v) => setStyle('field', v)} options={Object.entries(FIELD_NAMES) as Choice<Style['field']>[]} label={t('Вид поля')} /></Field>
        <p className="hint">{t('Нажмите на страницу или растяните рамку нужного размера. Заполнять поля сможет любая программа для чтения PDF.')}</p>
        <FindFields doc={d.id} />
      </>
    );
    case 'note': return <><h2>{t('Заметка')}</h2><p className="hint">{t('Нажмите там, где её поставить, и напишите текст.')}</p><Field label={t('Цвет')}><ColorInput value={s.note} onValue={(v) => setStyle('note', v)} colors={MARKERS} label={t('Цвет')} /></Field></>;
    case 'link': return <><h2>{t('Ссылка')}</h2><p className="hint">{t('Обведите место или нажмите на строку текста, а потом укажите адрес или страницу.')}</p></>;
    default: return <Layers d={d} />;
  }
}

/* ---------- Ничего не выбрано ---------- */

const NEXT = ['ocr', 'compress', 'protect', 'page-numbers', 'to-word', 'split'];

const signed = new WeakMap<object, boolean>();
function isSigned(source: Doc['source']): boolean {
  let v = signed.get(source);
  if (v === undefined) signed.set(source, (v = hasSeal(source.bytes)));
  return v;
}

function Layers({ d }: { d: Doc }) {
  const at = useEditor((s) => s.at[d.id] ?? 0);
  const here = d.objects.filter((o) => o.page === at).reverse();
  const rest = d.objects.length - here.length;
  return (
    <>
      <h2>{t`На листе ${at + 1}`}</h2>
      {isSigned(d.source) && <p className="note warn">{t('В документе есть электронная подпись. После любой правки она перестанет сходиться.')}</p>}
      {!here.length && <p className="hint">{t('Правок здесь нет. Возьмите инструмент сверху или выделите текст прямо на листе.')}</p>}
      {here.length > 0 && (
        <ul className="layers">
          {here.map((o) => (
            <li key={o.id} className={o.hidden ? 'off' : undefined}>
              <button type="button" onClick={() => { select(d.id, [o.id]); showPage(d.id, o.page, o.y); }}>
                {o.kind === 'text' && o.text ? o.text : o.kind === 'field' ? o.name : titleOf(o)}
              </button>
              {o.locked && <IconButton small icon="lock" label={t('Снять закрепление')} onClick={() => edit(d.id, [o.id], (x) => ({ ...x, locked: undefined }))} />}
              <IconButton small icon={o.hidden ? 'eyeSlash' : 'eye'} label={o.hidden ? t('Показать') : t('Спрятать: в файл не попадёт')} onClick={() => edit(d.id, [o.id], (x) => ({ ...x, hidden: !x.hidden || undefined }))} />
            </li>
          ))}
        </ul>
      )}
      {rest > 0 && <p className="hint">{t`На других листах правок: ${rest}`}</p>}
      <div className="next">
        <h2>{t('Дальше с этим файлом')}</h2>
        {NEXT.map((id) => <button key={id} type="button" className="row" onClick={() => void toTool(d.id, id)}><Tile id={id} />{toolById(id)!.title}</button>)}
      </div>
    </>
  );
}

/** Полка библиотеки: выбранное прилипает к курсору */
function Shelf({ title, types, make, label, quiet }: { title: string; types: Asset['type'][]; make?: MakerKind; label?: string; quiet?: boolean }) {
  const all = useLibrary((s) => s.list);
  const list = all.filter((a) => types.includes(a.type));
  const placing = useEditor((s) => s.placing);
  const spot = useEditor((s) => s.spot);
  const [maker, setMaker] = useState<MakerKind | null>(null);
  const pick = (a: Asset) => {
    const p = placingOf(a);
    useEditor.setState({ placing: p });
    const page = spot && viewNow(docOf(spot.doc)?.source)?.pages[spot.page];
    if (!spot || !page) return;
    // Нажали на место для подписи: вписываем в него, не искажая
    const k = Math.min(spot.box.w / p.w, spot.box.h / p.h);
    const [w, h] = [p.w * k, p.h * k];
    putDown(spot.doc, spot.page, page, [0, 0], { x: spot.box.x + (spot.box.w - w) / 2, y: spot.box.y + (spot.box.h - h) / 2, w, h });
    setTool('select');
  };
  if (quiet && !list.length) return null;
  return (
    <>
      <h2>{title}</h2>
      {!quiet && <p className="hint">{placing ? `${t('Нажмите на лист, куда поставить. Потяните, чтобы сразу задать размер.')}${touch ? '' : ` ${t('С Shift можно ставить несколько подряд.')}`}` : spot ? t('Выберите подпись: она встанет в отмеченное место.') : list.length ? t('Выберите, что поставить на лист.') : types[0] === 'image' ? t('Возьмите картинку или страницу PDF из файла. Она останется в библиотеке.') : t('Пока пусто. Созданное останется в библиотеке и пригодится в следующий раз.')}</p>}
      {list.length > 0 && (
        <div className="assets">
          {list.map((a) => <button key={a.id} type="button" className="asset" aria-pressed={placing?.asset.startsWith(a.id) || undefined} aria-label={a.name} data-tip={a.name} onClick={() => pick(a)}><AssetImage asset={a} /></button>)}
        </div>
      )}
      {!quiet && (
        <div className="stacked">
          {make && <Button main={!list.length} icon={make === 'stamp' ? 'stamp' : 'signature'} onClick={() => setMaker(make)}>{label}</Button>}
          {make && <Button icon="camera" onClick={() => setMaker('clean')}>{t('Снять с фото или скана')}</Button>}
          <Button icon="upload" onClick={async () => {
            const [f] = await readFiles(await chooseFiles('image/*,.pdf,.heic', false));
            if (f) await importAsset(f, types[0]).then(pick, toastError);
          }}>{t('Взять из файла')}</Button>
        </div>
      )}
      {maker && <Maker kind={maker} onClose={() => setMaker(null)} onDone={(a) => { setMaker(null); pick(a); }} />}
    </>
  );
}
