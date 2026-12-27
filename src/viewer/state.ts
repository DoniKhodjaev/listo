import { create } from 'zustand';
import type { Measure, Unit } from '@/core/measure';
import type { MarkObj } from '@/core/ops/bake';
import type { Box } from '@/core/pdfium';
import { setSettings, useSettings } from '@/app/settings';
import type { Place } from '@/editor/Stage';
import { setZoom, useEditor, type Zoom } from '@/editor/state';
import type { TextPick } from '@/editor/words';
import type { Caret } from './pick';
import type { Spread, Turn } from './spread';

export type ReadTool = 'text' | 'hand' | 'highlight' | 'underline' | 'strike' | 'note' | 'pen' | 'measure' | 'wipe';

/** Как человек читает: помнится между запусками */
export interface Look {
  /** Панель слева и что в ней */
  open: boolean;
  tab: 'pages' | 'outline' | 'notes';
  spread: Spread;
  fit: 'width' | 'page';
  paper: 'white' | 'warm' | 'dark';
  marker: string;
  /** Подчёркивание и зачёркивание */
  line: string;
  note: string;
  pen: { color: string; width: number };
  /** Что меряют, в каких единицах и каким цветом */
  measure: { what: Measure['what']; unit: Unit; color: string };
}

const LOOK: Look = { open: innerWidth > 1180, tab: 'pages', spread: 'one', fit: 'width', paper: 'white', marker: '#ffe066', line: '#bf3420', note: '#ffe066', pen: { color: '#bf3420', width: 1.6 }, measure: { what: 'length', unit: /-US$/.test(navigator.language) ? 'ft' : 'm', color: '#bf3420' } };

/** В узком окне и на телефоне панель лежит поверх листа: там её открывают, когда нужна */
const narrow = matchMedia('(max-width: 900px)');

interface Reader {
  tool: ReadTool;
  look: Look;
  /** Как повёрнут показ каждого документа */
  turn: Record<string, Turn>;
  /** Выделенный текст: может тянуться через несколько листов */
  picked: { doc: string; from: Caret; to: Caret; parts: TextPick[]; touch?: boolean } | null;
  /** Маркер ведут прямо сейчас */
  trace: { doc: string; style: MarkObj['style']; color: string; parts: { page: number; boxes: Box[] }[] } | null;
  /** Открытая карточка пометки. write — сразу печатать, fresh — заметку только что поставили. */
  card: { doc: string; key: string; write?: boolean; fresh?: boolean } | null;
  /** Куда вернуться после прыжка по ссылке */
  back: { doc: string; place: Place } | null;
  /** Показ на весь экран. Внутри масштаб, к которому вернёмся. */
  full: { zoom: Zoom } | null;
}

export const useReader = create<Reader>()(() => {
  const saved = (useSettings.getState().options.view ?? {}) as Partial<Look>;
  return { tool: 'text', look: { ...LOOK, ...saved, open: !narrow.matches && (saved.open ?? LOOK.open) }, turn: {}, picked: null, trace: null, card: null, back: null, full: null };
});

const remembered = () => useSettings.getState().options.view as Partial<Look> | undefined;

export function setLook(p: Partial<Look>): void {
  const look = { ...useReader.getState().look, ...p };
  useReader.setState({ look });
  // Панель закрыли, чтобы увидеть лист в узком окне. Для широкого это ничего не значит.
  setSettings({ options: { ...useSettings.getState().options, view: { ...look, open: narrow.matches ? remembered()?.open : look.open } } });
}

/** Окно сузили — панель легла бы поверх листа, поэтому прячется, а в широком окне встаёт обратно */
narrow.addEventListener('change', () => useReader.setState((s) => ({ look: { ...s.look, open: !narrow.matches && (remembered()?.open ?? innerWidth > 1180) } })));

export function setReadTool(tool: ReadTool): void {
  useReader.setState((s) => ({ tool, card: null, trace: null, picked: tool === 'text' ? s.picked : null }));
}

export const turnOf = (doc: string): Turn => useReader.getState().turn[doc] ?? 0;
export const turnView = (doc: string, by: 90 | -90) => useReader.setState((s) => ({ turn: { ...s.turn, [doc]: (((s.turn[doc] ?? 0) + by + 360) % 360) as Turn } }));

export function fit(to: Look['fit']): void {
  setLook({ fit: to });
  setZoom(useEditor.getState().pane, to === 'page' ? 'page' : null);
}

/* ---------- На весь экран ---------- */

export function openFull(): void {
  const { pane, zoom } = useEditor.getState();
  if (useReader.getState().full) return;
  useReader.setState({ full: { zoom: zoom[pane] }, card: null, picked: null, tool: 'text' });
  setZoom(pane, null);
  // iPhone не даёт странице весь экран: там просто прячем всё, кроме листа
  void document.documentElement.requestFullscreen?.().catch(() => {});
}

export function closeFull(): void {
  const { full } = useReader.getState();
  if (!full) return;
  useReader.setState({ full: null });
  setZoom(useEditor.getState().pane, full.zoom);
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}
