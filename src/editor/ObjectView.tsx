import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { startsPara } from '@/core/fonts';
import { art, PAPER, TINT, WHAT } from '@/core/measure';
import { DASHES, inkPath, shapePaths } from '@/core/shapes';
import type { FieldObj, InkObj, MarkObj, MeasureObj, Obj, ShapeObj, TextObj } from '@/core/ops/bake';
import { View } from '@/worker/views';
import { Icon } from '@/ui/icons';
import { PageCanvas } from '@/ui/PageCanvas';
import { assetUrl } from '@/app/library';
import { t, texts } from '@/i18n';
import { fit, fontStyle, gaps, readyFont } from './measure';
import { pictureOf } from './pictures';
import { tellLost } from './actions';
import { change, endTyping } from './state';

export const KIND_NAMES: Record<Obj['kind'], string> = texts({
  text: 'Текст', image: 'Картинка', pdf: 'Вырезка', shape: 'Фигура', ink: 'Рисунок', mark: 'Пометка', note: 'Заметка', link: 'Ссылка', redact: 'Закрашено', field: 'Поле формы',
});

/** Как назвать объект человеку: печать остаётся печатью, а не «вырезкой» */
export const titleOf = (o: Obj): string => (o.kind === 'shape' && o.measure && WHAT[o.measure.what]) || ((o.kind === 'image' || o.kind === 'pdf') && pictureOf(o.asset)?.title) || KIND_NAMES[o.kind];

/** Объект на странице. Тот же вид, что получится в файле. z — пикселей в пункте. drawn — его буквы уже видны на самом снимке, а рамка остаётся. */
export const ObjectView = memo(function ObjectView({ o, z, editing, doc, quiet, drawn }: { o: Obj; z: number; editing?: boolean; doc: string; quiet?: boolean; drawn?: boolean }) {
  if (o.hidden) return null;
  const flip = o.flipX || o.flipY ? ` scale(${o.flipX ? -1 : 1}, ${o.flipY ? -1 : 1})` : '';
  const style: CSSProperties = {
    left: o.x * z, top: o.y * z, width: o.w * z, height: o.h * z, opacity: o.opacity, mixBlendMode: o.blend,
    transform: o.angle || flip ? `rotate(${o.angle ?? 0}deg)${flip}` : undefined,
  };
  return (
    <div className={`o o-${o.kind}${quiet ? ' quiet' : ''}${drawn ? ' drawn' : ''}`} data-id={o.id} style={style}>
      <Body o={o} z={z} editing={editing} doc={doc} />
    </div>
  );
});

function Body({ o, z, editing, doc }: { o: Obj; z: number; editing?: boolean; doc: string }) {
  switch (o.kind) {
    case 'text': return <TextBody o={o} z={z} editing={editing} doc={doc} />;
    case 'image': {
      const c = o.crop ?? { x: 0, y: 0, w: 1, h: 1 };
      return <span className="clip"><Pic id={o.asset} style={{ width: `${100 / c.w}%`, height: `${100 / c.h}%`, left: `${(-c.x / c.w) * 100}%`, top: `${(-c.y / c.h) * 100}%` }} /></span>;
    }
    case 'pdf': return <PdfPic id={o.asset} page={o.source} width={o.w * z} />;
    case 'shape': return o.measure ? <MeasureBody o={o as MeasureObj} z={z} /> : <ShapeBody o={o} z={z} />;
    case 'ink': return <InkBody o={o} z={z} />;
    case 'mark': return <MarkBody o={o} z={z} />;
    case 'note': return (
      <svg viewBox="0 0 20 20" width={o.w * z} height={o.h * z} data-tip={o.text || t('Пустая заметка')}>
        <path d="M3 2.5L17 2.5Q18.5 2.5 18.5 4L18.5 13Q18.5 14.5 17 14.5L9 14.5L5 18.5L5 14.5L3 14.5Q1.5 14.5 1.5 13L1.5 4Q1.5 2.5 3 2.5Z" fill={o.color} stroke="#1d2321" strokeWidth={0.8} />
        <path d="M4.6 6H15.4M4.6 8.7H15.4M4.6 11.4H11" stroke="#1d2321" strokeWidth={0.9} strokeLinecap="round" />
      </svg>
    );
    case 'link': return <span className="tag"><Icon name="link" size={13} /></span>;
    case 'redact': return <span className={o.black ? 'black' : 'white'} />;
    case 'field': return <FieldBody o={o} z={z} />;
  }
}

/* ---------- Текст ---------- */

const flat = (l: string) => l.replace(/\n$/, '');

export function TextBody({ o, z, editing, doc }: { o: TextObj; z: number; editing?: boolean; doc: string }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    let live = true;
    void readyFont(o).then(() => live && redraw((n) => n + 1));
    return () => { live = false; };
  }, [o.font, o.bold, o.italic]); // eslint-disable-line
  const pad = (o.pad ?? 0) * z;
  const row = o.size * o.leading * z;
  const wide = useMemo(() => gaps(o), [o]);
  const lines = o.lines ?? o.text.split('\n');
  const left = o.align === 'left' || o.align === 'justify';
  const css: CSSProperties = { ...fontStyle(o), fontSize: o.size * z, color: o.color, lineHeight: `${row}px` };
  return (
    <div className="txt" style={{ ...css, background: o.fill || undefined }}>
      {editing ? <Typing o={o} z={z} doc={doc} css={css} /> : lines.map((l, i) => (
        <span
          key={i} className="ln"
          style={{
            top: pad + i * row, left: pad + (left && startsPara(lines, i) ? (o.indent ?? 0) * z : 0), right: pad, height: row, textAlign: o.align === 'justify' ? 'left' : o.align, wordSpacing: wide[i] ? wide[i] * z : undefined,
            textDecoration: [o.underline && 'underline', o.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
          }}
        ><span>{flat(l)}</span></span>
      ))}
    </div>
  );
}

function Typing({ o, z, doc, css }: { o: TextObj; z: number; doc: string; css: CSSProperties }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const pad = (o.pad ?? 0) * z;
  const left = o.align === 'left' || o.align === 'justify';
  useLayoutEffect(() => {
    const t = ref.current!;
    t.focus({ preventScroll: true });
    t.setSelectionRange(t.value.length, t.value.length);
  }, []);
  useEffect(() => () => void tellLost(doc, o.id).catch(() => {}), [doc, o.id]);
  const type = (text: string) => {
    change(doc, (x) => ({ objects: x.objects.map((q) => (q.id === o.id && q.kind === 'text' ? fit({ ...q, text }, roomFor(doc, q)) : q)) }), `type:${o.id}`);
  };
  return (
    <textarea
      ref={ref} value={o.text} spellCheck={false} aria-label={t('Текст')}
      style={{ ...css, left: pad, top: pad, textIndent: left ? (o.indent ?? 0) * z : undefined, width: o.auto ? `calc(100% - ${pad * 2 - o.size * z * 2}px)` : `calc(100% - ${pad * 2 - 1}px)`, height: `calc(100% - ${pad * 2}px)`, whiteSpace: o.auto ? 'pre' : 'pre-wrap', textAlign: o.align === 'justify' ? 'left' : o.align }}
      onChange={(e) => type(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // Сохранить, найти и напечатать можно, не заканчивая набор
        if (!e.ctrlKey && !e.metaKey) e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      // Ушли в панель справа поменять шрифт — набор не закончен
      onBlur={(e) => { if (!(e.relatedTarget as Element | null)?.closest?.('.insp')) endTyping(); }}
    />
  );
}

/** Сколько места справа от текста до края страницы */
const rooms = new Map<string, number>();
export const setRoom = (doc: string, page: number, width: number) => void rooms.set(`${doc}:${page}`, width);
export const roomFor = (doc: string, o: Pick<TextObj, 'page' | 'x'>) => (rooms.get(`${doc}:${o.page}`) ?? 595) - o.x - 8;

/* ---------- Картинки и вырезки ---------- */

export function Pic({ id, style }: { id: string; style?: CSSProperties }) {
  const [url, set] = useState('');
  useEffect(() => {
    let live = true;
    const p = pictureOf(id);
    if (p) assetUrl(p).then((u) => live && set(u), () => {});
    return () => { live = false; };
  }, [id]);
  return url ? <img src={url} alt="" draggable={false} style={style} /> : null;
}

const views = new Map<string, Promise<View>>();

/** Вырезка — это маленький PDF. Рисуем его под текущий масштаб, чтобы края оставались резкими. */
export function PdfPic({ id, page = 0, width }: { id: string; page?: number; width: number }) {
  const [view, set] = useState<View | null>(null);
  useEffect(() => {
    let live = true;
    let p = views.get(id);
    const pic = pictureOf(id);
    if (!p && pic) {
      p = View.open({ name: t('вырезка.pdf'), bytes: pic.bytes });
      views.set(id, p);
      p.catch(() => views.delete(id));
    }
    p?.then((v) => live && set(v), () => {});
    return () => { live = false; };
  }, [id]);
  return view ? <PageCanvas view={view} page={Math.min(page, view.pages.length - 1)} width={Math.max(2, Math.round(width))} transparent rank={3} style={{ height: '100%', aspectRatio: 'auto' }} /> : null;
}

/* ---------- Векторные ---------- */

export function ShapeBody({ o, z }: { o: ShapeObj; z: number }) {
  const dash = DASHES[o.dash ?? 'solid']?.map((v) => v * Math.max(1, o.width)).join(' ');
  return (
    <svg width={o.w * z} height={o.h * z} viewBox={`0 0 ${o.w || 0.01} ${o.h || 0.01}`} preserveAspectRatio="none" style={{ overflow: 'visible' }}>
      {shapePaths(o).map((s, i) => (
        <path
          key={i} d={s.d} className={s.filled && o.fill ? undefined : 'thin'}
          fill={s.solid ? o.stroke || '#1d2321' : s.filled && o.fill ? o.fill : 'none'} stroke={s.solid || !o.width ? 'none' : o.stroke || 'none'} strokeWidth={o.width}
          strokeDasharray={s.solid ? undefined : dash} strokeLinecap="round" strokeLinejoin={o.shape === 'rect' && !o.radius ? 'miter' : 'round'}
        />
      ))}
      {/* Тонкую линию трудно поймать: невидимая полоса пошире принимает щелчок */}
      {shapePaths(o).filter((s) => !s.solid).map((s, i) => <path key={`h${i}`} d={s.d} className="hit" strokeWidth={Math.max(o.width, 10 / z)} />)}
    </svg>
  );
}

/** Измерение: линия, засечки и подпись стоят там же, где встанут в файле */
function MeasureBody({ o, z }: { o: MeasureObj; z: number }) {
  const a = art(o);
  const { label: l, box: b } = a;
  const color = o.stroke ?? '#bf3420';
  return (
    <svg className="measure" style={{ left: b.x * z, top: b.y * z }} width={b.w * z} height={b.h * z} viewBox={`${b.x} ${b.y} ${b.w} ${b.h}`}>
      {a.closed && <path d={a.line} fill={color} fillOpacity={TINT} />}
      <path d={a.line} className="thin" fill="none" stroke={color} strokeWidth={o.width} strokeLinejoin="round" />
      {a.ticks && <path d={a.ticks} className="thin" fill="none" stroke={color} strokeWidth={o.width} />}
      <path d={a.line} className="hit" strokeWidth={Math.max(o.width, 10 / z)} />
      <g transform={`translate(${l.x} ${l.y}) rotate(${l.angle})`}>
        <rect x={-l.w / 2} y={-l.h / 2} width={l.w} height={l.h} rx={l.size * 0.28} fill="#fff" fillOpacity={PAPER} />
        <text y={l.size * 0.35} fontSize={l.size} fill={color} textAnchor="middle">{l.text}</text>
      </g>
    </svg>
  );
}

function InkBody({ o, z }: { o: InkObj; z: number }) {
  const paths = useMemo(() => o.strokes.map((s) => inkPath(s, o.w, o.h, o.width, !!o.marker)), [o.strokes, o.w, o.h, o.width, o.marker]);
  return (
    <svg width={o.w * z} height={o.h * z} viewBox={`0 0 ${o.w} ${o.h}`} preserveAspectRatio="none" style={{ overflow: 'visible' }}>
      {paths.map((d, i) => <path key={i} d={d} fill={o.color} />)}
      {paths.map((d, i) => <path key={`h${i}`} d={d} className="hit" strokeWidth={8 / z} />)}
    </svg>
  );
}

function MarkBody({ o, z }: { o: MarkObj; z: number }) {
  return (
    <>
      {o.boxes.map((b, i) => {
        const place: CSSProperties = { left: (b.x - o.x) * z, top: (b.y - o.y) * z, width: b.w * z, height: b.h * z };
        const line = Math.max(0.7, b.h * 0.07);
        if (o.style === 'highlight') return <i key={i} className="mk" style={{ ...place, background: o.color }} />;
        if (o.style === 'squiggly') {
          const step = Math.max(1.5, b.h * 0.14);
          const n = Math.max(2, Math.round(b.w / step));
          const d = Array.from({ length: n + 1 }, (_, k) => `${k ? 'L' : 'M'}${(b.w * k) / n} ${b.h - (k % 2 ? step * 0.7 : 0)}`).join('');
          return <svg key={i} className="mk" style={{ ...place, overflow: 'visible' }} viewBox={`0 0 ${b.w} ${b.h}`} preserveAspectRatio="none"><path d={d} fill="none" stroke={o.color} strokeWidth={line * 0.8} /></svg>;
        }
        return <i key={i} className="mk" style={place}><i style={{ position: 'absolute', left: 0, right: 0, top: `${o.style === 'strike' ? 55 : 97}%`, height: line * z, translate: '0 -50%', background: o.color }} /></i>;
      })}
    </>
  );
}

const FIELD_ICONS = { check: '✓', radio: '●', select: '▾', list: '☰', signature: '', text: '', multiline: '', date: '', number: '', button: '' } as const;

function FieldBody({ o, z }: { o: FieldObj; z: number }) {
  const small = o.type === 'check' || o.type === 'radio';
  return (
    <span className={`fld ${o.type}`} style={{ fontSize: Math.min(o.h * 0.6, o.size ?? 11) * z, borderColor: o.border || undefined, background: o.fill || undefined, color: o.color }}>
      {small ? (o.value ? FIELD_ICONS[o.type] : '') : <span>{o.type === 'button' ? o.label || o.name : o.value || o.name}</span>}
      {(o.type === 'select' || o.type === 'list') && <em>{FIELD_ICONS[o.type]}</em>}
      {o.required && <b>*</b>}
    </span>
  );
}
