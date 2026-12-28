import { useEffect, useState } from 'react';
import { quoted, t } from '@/i18n';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Button, Field, IconButton, Input } from '@/ui/kit';
import { useDesk } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { saveFile } from '../save';
import { toast, toastError } from '../toast';
import { Strip } from './Stage';

type Sum = { name: string; size: string; sha256: string; sha1: string };

export default function Checksum({ tool }: { tool: Tool }) {
  const files = useDesk((s) => s.files);
  const [sums, setSums] = useState<Sum[]>([]);
  const [want, setWant] = useState('');
  useEffect(() => {
    let live = true;
    if (!files.length) return setSums([]);
    call('checksum', [files.map((f) => ({ name: f.name, bytes: f.bytes }))]).then((r) => live && setSums(r), toastError);
    return () => { live = false; };
  }, [files.map((f) => f.id + f.name + f.bytes.length).join()]); // eslint-disable-line
  // Кнопка на GitHub копирует сумму с приставкой «sha256:», а в SHA256SUMS.txt за суммой идёт имя файла. Без целой суммы берём все подходящие знаки: её могли разбить пробелами
  const clean = (/(?<![0-9a-f])(?:[0-9a-f]{64}|[0-9a-f]{40})(?![0-9a-f])/i.exec(want)?.[0] ?? want.replace(/[^0-9a-f]/gi, '')).toLowerCase();
  const same = clean ? sums.filter((s) => s.sha256 === clean || s.sha1 === clean) : [];
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast(t('Сумма скопирована'), { kind: 'good' }), toastError);
  return (
    <>
      <DropZone className="info-mat mat">
        {files.length ? <Strip files={files} onPick={() => {}} /> : <Invite title={t('Положите файлы на стол')} hint={t('Подойдут любые, не только PDF.')} />}
      </DropZone>
      <div className="page-screen">
        <header className="screen-head">
          <div><h1>{tool.title}</h1><p>{tool.lead}</p></div>
          {sums.length > 0 && <Button icon="download" onClick={() => void saveFile({ name: 'SHA256SUMS.txt', mime: 'text/plain', bytes: new TextEncoder().encode(sums.map((s) => `${s.sha256}  ${s.name}`).join('\n') + '\n') }).catch(toastError)}>{t('Списком')}</Button>}
        </header>
        {sums.length > 0 && (
          <Field label={t('Сверить с суммой, которую вам прислали')} hint={clean.length > 7 && !same.length ? undefined : t('Вставьте её сюда, подойдёт и SHA-256, и SHA-1')} error={clean.length > 7 && !same.length ? t('Ни у одного файла такой суммы нет: файл другой или его изменили.') : undefined}>
            <Input value={want} onValue={setWant} spellCheck={false} aria-label={t('Сумма для сверки')} />
          </Field>
        )}
        {same.length > 0 && <p className="note good">{t`Совпадает: ${same.map((s) => quoted(s.name)).join(', ')} точно тот самый файл.`}</p>}
        <div className="sums">
          {sums.map((s, i) => (
            <article key={i} className={same.includes(s) ? 'sum same' : 'sum'}>
              <h2>{s.name}<small>{s.size}</small></h2>
              <p><span>SHA-256</span><code>{s.sha256}</code><IconButton small icon="copy" label={t('Скопировать SHA-256')} onClick={() => copy(s.sha256)} /></p>
              <p><span>SHA-1</span><code>{s.sha1}</code><IconButton small icon="copy" label={t('Скопировать SHA-1')} onClick={() => copy(s.sha1)} /></p>
            </article>
          ))}
        </div>
      </div>
    </>
  );
}
