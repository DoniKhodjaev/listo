import { useEffect, useMemo, useRef, useState } from 'react';
import { said, totals } from '@/core/measure';
import type { OutlineNode } from '@/core/outline';
import type { Extras } from '@/core/ops/reading';
import type { View } from '@/worker/views';
import { quoted, t } from '@/i18n';
import { Icon } from '@/ui/icons';
import { Button, Field, IconButton, Segmented } from '@/ui/kit';
import { toTool } from '@/editor/shell';
import { showPage, useEditor, type Doc } from '@/editor/state';
import { Thumbs } from '@/editor/Thumbs';
import { copyText, MyName, signed } from './Card';
import { MARK_ICONS, MARK_NAMES, reveal, type Mark } from './marks';
import { linesNow, loadLines, textUnder } from './pick';
import { setLook, useReader, type Look } from './state';

/** Панель слева: листы, оглавление и все пометки документа */
export function Side({ doc: d, view, extras, marks }: { doc: Doc; view: View; extras: Extras; marks: Mark[] }) {
  const tab = useReader((s) => s.look.tab);
  return (
    <aside className="side" aria-label={t('Листы, оглавление и пометки')}>
      <div className="side-head">
        <Segmented<Look['tab']> label={t('Что показать в панели')} value={tab} onValue={(v) => setLook({ tab: v })} options={[['pages', t('Листы'), 'squares'], ['outline', t('Оглавление'), 'listDashes'], ['notes', t('Пометки'), 'note']]} />
        <IconButton small className="side-x" icon="x" label={t('Закрыть панель')} onClick={() => setLook({ open: false })} />
      </div>
      {tab === 'pages' ? <Thumbs key={d.id} doc={d} still /> : tab === 'outline' ? <Contents key={d.id} doc={d.id} nodes={extras.outline} /> : <Notes key={d.id} doc={d.id} view={view} marks={marks} />}
    </aside>
  );
}

/** После перехода панель на телефоне закрывается: под ней то, что искали */
const away = () => { if (innerWidth <= 900) setLook({ open: false }); };

/* ---------- Оглавление ---------- */

interface Entry {
  node: OutlineNode;
  path: string;
  children: Entry[];
}

const entries = (nodes: OutlineNode[], up = ''): Entry[] => nodes.map((node, i) => ({ node, path: `${up}${i}`, children: entries(node.children, `${up}${i}.`) }));

function Contents({ doc, nodes }: { doc: string; nodes: OutlineNode[] }) {
  const at = useEditor((s) => s.at[doc] ?? 0);
  const tree = useMemo(() => entries(nodes), [nodes]);
  // Короткое оглавление видно целиком, длинное начинается с глав
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready || !tree.length) return;
    setReady(true);
    const all: Entry[] = [];
    const walk = (l: Entry[]) => l.forEach((e) => { all.push(e); walk(e.children); });
    walk(tree);
    setOpen(new Set((all.length <= 40 ? all : tree.length === 1 ? tree : []).map((e) => e.path)));
  }, [tree, ready]);
  // Раздел, в котором находится лист перед глазами: последний, что начался не позже
  const here = useMemo(() => {
    let best = '';
    const walk = (l: Entry[], shown: boolean) => l.forEach((e) => {
      if (!shown) return;
      if (e.node.page <= at) best = e.path;
      walk(e.children, open.has(e.path));
    });
    walk(tree, true);
    return best;
  }, [tree, at, open]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [here]);

  if (!tree.length) return <div className="side-none"><Icon name="listDashes" size={26} /><p>{t('В этом документе нет оглавления.')}</p><Button size="small" onClick={() => void toTool(doc, 'bookmarks')}>{t('Составить')}</Button></div>;
  const flip = (path: string) => setOpen((s) => { const n = new Set(s); n.has(path) ? n.delete(path) : n.add(path); return n; });
  const row = (e: Entry, depth: number) => (
    <div key={e.path} role="treeitem" aria-expanded={e.children.length ? open.has(e.path) : undefined}>
      <div className="toc" style={{ paddingLeft: 6 + depth * 14 }}>
        {e.children.length ? <button type="button" className="toc-flip" aria-label={open.has(e.path) ? t('Свернуть') : t('Развернуть')} onClick={() => flip(e.path)}><Icon name="caretRight" size={13} /></button> : <span className="toc-flip" />}
        <button type="button" className="toc-go" aria-current={e.path === here || undefined} onClick={() => { showPage(doc, e.node.page, e.node.y, { top: true }); away(); }}><span>{e.node.title}</span><small className="num">{e.node.page + 1}</small></button>
      </div>
      {open.has(e.path) && e.children.length > 0 && <div role="group">{e.children.map((c) => row(c, depth + 1))}</div>}
    </div>
  );
  return <div ref={box} className="side-list" role="tree" aria-label={t('Оглавление')}>{tree.map((e) => row(e, 0))}</div>;
}

/* ---------- Пометки ---------- */

const underneath = ['highlight', 'underline', 'strike', 'squiggly'];

/** Текст под маркером. Листы, которых ещё не видели, дочитываем. */
function useWords(view: View, marks: Mark[]): Map<string, string> {
  const [, redraw] = useState(0);
  const pages = useMemo(() => [...new Set(marks.filter((m) => underneath.includes(m.kind)).map((m) => m.page))], [marks]);
  useEffect(() => {
    let live = true;
    void loadLines(view, pages).then(() => live && redraw((n) => n + 1));
    return () => { live = false; };
  }, [view, pages]);
  return new Map(marks.map((m) => [m.key, underneath.includes(m.kind) ? textUnder(linesNow(view, m.page) ?? [], m.boxes) : '']));
}

function Notes({ doc, view, marks }: { doc: string; view: View; marks: Mark[] }) {
  const words = useWords(view, marks);
  const card = useReader((s) => (s.card?.doc === doc ? s.card.key : null));
  const name = <Field label={t('Имя в пометках')}><MyName /></Field>;
  if (!marks.length) return <div className="side-none"><Icon name="highlighter" size={26} /><p>{t('Пометок пока нет. Выделите текст или возьмите маркер.')}</p>{name}</div>;
  const pages = [...new Set(marks.map((m) => m.page))];
  const size = (m: Mark) => (m.ruler ? `${MARK_NAMES[m.kind]} ${said(m.ruler.measure, m.ruler.pts)}` : '');
  const sum = totals(marks.flatMap((m) => m.ruler ?? []));
  const sums = [sum.length && t`Общая длина ${sum.length}`, sum.area && t`Общая площадь ${sum.area}`].filter((x) => !!x) as string[];
  const say = (m: Mark) => [size(m), words.get(m.key) && quoted(words.get(m.key)!), m.text, ...m.replies.map((r) => `${r.author ? `${r.author}: ` : ''}${r.text}`)].filter(Boolean).join('\n  ') || MARK_NAMES[m.kind];
  const all = () => pages.map((p) => `${t`Лист ${p + 1}`}\n${marks.filter((m) => m.page === p).map((m) => `• ${say(m)}`).join('\n')}`).concat(sums.length ? sums.join('\n') : []).join('\n\n');
  return (
    <div className="side-list notes">
      {pages.map((p) => (
        <section key={p}>
          <h3>{t`Лист ${p + 1}`}</h3>
          {marks.filter((m) => m.page === p).map((m) => (
            <button key={m.key} type="button" className="nt" aria-current={m.key === card || undefined} onClick={() => { reveal(doc, m); away(); }}>
              <span className="nt-chip" style={{ background: m.color ? `color-mix(in srgb, ${m.color} 32%, transparent)` : undefined }}><Icon name={MARK_ICONS[m.kind]} size={15} /></span>
              <span className="nt-body">
                {m.ruler && <b>{size(m)}</b>}
                {m.text && <b>{m.text}</b>}
                {words.get(m.key) ? <q>{words.get(m.key)}</q> : !m.text && !m.ruler && <b>{MARK_NAMES[m.kind]}</b>}
                {m.replies.length > 0 && <small>{t`Ответов: ${m.replies.length}`}</small>}
                {signed(m) && <small>{signed(m)}</small>}
              </span>
            </button>
          ))}
        </section>
      ))}
      <footer>
        {sums.length > 0 && <p className="sums num">{sums.map((x) => <span key={x}>{x}</span>)}</p>}
        <Button size="small" icon="copy" onClick={() => void copyText(all())}>{t('Скопировать пометки')}</Button>
        {name}
      </footer>
    </div>
  );
}
