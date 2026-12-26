import { useEffect, useMemo, useRef, useState } from 'react';
import type { Word } from '@/core/layout';
import { tongue } from '@/core/tongue';
import { lang, langTitle, num, t, texts } from '@/i18n';
import type { Tool } from '@/tools/types';
import type { View } from '@/worker/views';
import { Icon } from '@/ui/icons';
import { Button, Field, IconButton, Select, Slider } from '@/ui/kit';
import { useView } from '@/ui/PageCanvas';
import { system } from '@/ui/system';
import { DropZone, Invite } from '../DeskView';
import { pickOnly } from '../desk';
import { go } from '../router';
import { ToolHead } from '../ToolPage';
import { real, speaks, voiceFor } from '../voices';
import { MarkedPage, PageBar, Strip, usePdfs, type Spot } from './Stage';

interface Phrase {
  text: string;
  words: Word[];
}

/** Голоса даёт система, и добавляют их в каждой по-своему */
const VOICES = texts({
  windows: 'В Windows их добавляют так: Параметры, «Время и язык», «Речь», «Добавить голоса».',
  mac: 'В macOS их добавляют в Системных настройках, в разделе «Универсальный доступ».',
  linux: 'Поставьте пакет speech-dispatcher-espeak-ng, а если такого нет, speech-dispatcher и espeak-ng. Потом откройте Listo заново.',
  other: 'Их добавляют в настройках системы.',
});

/** Страница по фразам: по ним идёт чтение и подсветка */
async function phrases(view: View, page: number): Promise<Phrase[]> {
  const out: Phrase[] = [];
  for (const b of await view.blocks(page)) {
    if (b.kind === 'table') {
      const lines = (await view.lines(page)).filter((l) => l.by > b.y && l.by <= b.y + b.h + 2 && l.x >= b.x - 2 && l.x <= b.x + b.w);
      for (const l of lines) out.push({ text: l.text, words: l.words });
      continue;
    }
    let cur: Phrase = { text: '', words: [] };
    const words = b.lines.flatMap((l) => l.words);
    words.forEach((w, i) => {
      // Перенос «дого- вор» читаем одним словом
      const glue = /\p{L}-$/u.test(cur.text) && /^\p{Ll}/u.test(w.text);
      cur.text = glue ? cur.text.slice(0, -1) + w.text : cur.text ? `${cur.text} ${w.text}` : w.text;
      cur.words.push(w);
      const next = words[i + 1]?.text;
      const end = /[.!?…]["»”)]*$/.test(w.text) && w.text.length > 2 && (!next || /^[«"(\p{Lu}\d]/u.test(next));
      if ((end && cur.text.length > 24) || cur.text.length > 280) {
        out.push(cur);
        cur = { text: '', words: [] };
      }
    });
    if (cur.text) out.push(cur);
  }
  return out;
}

/** Слова одной строки подсвечиваем одной полосой */
function rows(words: Word[]): Spot[] {
  const out: (Spot & { by: number })[] = [];
  for (const w of words) {
    const last = out.at(-1);
    if (last && Math.abs(last.by - w.by) < w.size * 0.4 && w.x > last.x) {
      const y = Math.min(last.y, w.y - 1);
      last.h = Math.max(last.y + last.h, w.y + w.h + 1) - y;
      last.y = y;
      last.w = w.x + w.w + 1 - last.x;
    } else out.push({ x: w.x - 1, y: w.y - 1, w: w.w + 2, h: w.h + 2, by: w.by });
  }
  return out;
}

const synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;

const heard = () => real(synth?.getVoices() ?? []);

function useVoices(): SpeechSynthesisVoice[] {
  const [list, set] = useState<SpeechSynthesisVoice[]>(heard);
  useEffect(() => {
    const load = () => set(heard());
    load();
    synth?.addEventListener('voiceschanged', load);
    return () => synth?.removeEventListener('voiceschanged', load);
  }, []);
  return list;
}

export default function ReadAloud({ tool }: { tool: Tool }) {
  const { files, open, first } = usePdfs();
  const [id, setId] = useState('');
  const file = open.find((f) => f.id === id) ?? first;
  const { view } = useView(file);
  const [page, setPage] = useState(0);
  const [list, setList] = useState<{ key: string; items: Phrase[] }>({ key: '', items: [] });
  const [at, setAt] = useState(0);
  const [on, setOn] = useState(false);
  const [rate, setRate] = useState(1);
  const [name, setName] = useState('');
  const voices = useVoices();
  const key = view ? `${view.key}-${page}` : '';
  const ready = list.key === key && !!key;
  const items = ready ? list.items : [];
  const speech = useMemo(() => tongue(list.items.map((p) => p.text).join(' ')) || lang(), [list]);
  const suits = (v: SpeechSynthesisVoice) => speaks(v, speech);
  const voice = voices.find((v) => v.name === name) ?? voiceFor(voices, speech);
  const skip = useRef(0);

  useEffect(() => {
    setPage(0);
    setOn(false);
  }, [file?.id]);
  useEffect(() => {
    setAt(0);
    if (!view) return;
    let live = true;
    void phrases(view, page).then((items) => live && setList({ key: `${view.key}-${page}`, items }), () => live && setList({ key: `${view.key}-${page}`, items: [] }));
    return () => { live = false; };
  }, [view, page]);

  // Голос идёт по фразам; дочитали страницу — листаем дальше, пустые пропускаем
  useEffect(() => {
    if (!on || !ready || !synth || !view) return;
    const p = items[at];
    if (!p) {
      if (page + 1 < view.pages.length && ++skip.current < 40) setPage(page + 1);
      else setOn(false);
      return;
    }
    skip.current = 0;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(p.text);
    u.rate = rate;
    if (voice) [u.voice, u.lang] = [voice, voice.lang];
    let live = true;
    u.onend = () => live && setAt((n) => n + 1);
    u.onerror = (e) => { if (live && e.error !== 'canceled' && e.error !== 'interrupted') setOn(false); };
    synth.speak(u);
    return () => {
      live = false;
      synth.cancel();
    };
  }, [on, ready, at, page, rate, voice?.name]); // eslint-disable-line
  useEffect(() => () => synth?.cancel(), []);

  const info = view?.pages[page];
  const spots = items[at] && info ? rows(items[at].words) : [];
  const empty = ready && !items.length;

  return (
    <div className="bench">
      <DropZone className="bench-mat mat">
        {!files.length ? <Invite title={t('Положите PDF на стол')} hint={t('Документ прочитает голос, который стоит в вашей системе.')} accept=".pdf" /> : (
          <>
            {files.length > 1 && <Strip files={files} active={file?.id} onPick={setId} />}
            {view && info && (
              <>
                <PageBar page={page} total={view.pages.length} onPage={setPage} />
                <div className="reader">
                  <MarkedPage view={view} page={page} spots={spots}>
                    {items.map((p, i) => {
                      const x = Math.min(...p.words.map((w) => w.x));
                      const y = Math.min(...p.words.map((w) => w.y));
                      const r = Math.max(...p.words.map((w) => w.x + w.w));
                      const b = Math.max(...p.words.map((w) => w.y + w.h));
                      return <button key={i} type="button" className="reader-hit" aria-label={t`Читать отсюда: ${p.text.slice(0, 60)}`} style={{ left: `${(x / info.width) * 100}%`, top: `${(y / info.height) * 100}%`, width: `${((r - x) / info.width) * 100}%`, height: `${((b - y) / info.height) * 100}%` }} onClick={() => { setAt(i); setOn(true); }} />;
                    })}
                  </MarkedPage>
                </div>
                <div className="player">
                  <IconButton icon="caretLeft" label={t('Предыдущая фраза')} disabled={!at} onClick={() => setAt(at - 1)} />
                  <Button main size="big" icon={on ? 'pause' : 'play'} disabled={!synth || (empty && page + 1 >= view.pages.length)} onClick={() => setOn(!on)}>{on ? t('Пауза') : t('Читать')}</Button>
                  <IconButton icon="caretRight" label={t('Следующая фраза')} disabled={at + 1 >= items.length} onClick={() => setAt(at + 1)} />
                </div>
              </>
            )}
            {file && !view && <div className="pv-wait"><Icon name="spinner" size={28} className="spin" /></div>}
          </>
        )}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        <div className="bench-fields">
          {!synth || !voices.length ? <p className="note warn">{t('В системе не нашлось голосов.')} {VOICES[system]}</p> : (
            <Field label={t('Голос')} hint={voice && !suits(voice) ? (voices.some(suits) ? t`Документ на другом языке (${langTitle(speech)}). Для него в списке есть свой голос.` : t`Голоса для этого языка (${langTitle(speech)}) в системе нет. Выбранный прочитает текст с акцентом или пропустит его.`) : undefined}>
              <Select label={t('Голос')} value={voice?.name ?? ''} onValue={setName} options={[...voices].sort((a, b) => +suits(b) - +suits(a)).map((v) => [v.name, `${v.name.replace(/^Microsoft /, '').replace(/ - .*/, '')} (${v.lang})`] as const)} />
            </Field>
          )}
          <Field label={t('Скорость')} value={`${num(rate)}×`}><Slider label={t('Скорость')} min={0.5} max={2.5} step={0.1} value={rate} onValue={setRate} /></Field>
          <p className="note">{t('Нажмите на любое место страницы, и чтение пойдёт с него.')}</p>
          {empty && <p className="note warn">{t('На этой странице нет текста: это скан.')}{' '}<button type="button" style={{ textDecoration: 'underline' }} onClick={() => { pickOnly([file!.id]); go('/t/ocr'); }}>{t('Распознать')}</button></p>}
        </div>
      </aside>
    </div>
  );
}
