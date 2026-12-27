import { useEffect, useMemo, useState } from 'react';
import { hasSeal } from '@/core/marks';
import type { SignatureInfo } from '@/core/ops/security';
import { locale, t } from '@/i18n';
import type { Tool } from '@/tools/types';
import { call } from '@/worker/client';
import { Icon } from '@/ui/icons';
import { toPdfFile } from '../desk';
import { DropZone, Invite } from '../DeskView';
import { explain } from '../toast';
import { Strip, usePdfs } from './Stage';

const day = (d: string | Date) => new Date(d).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
const moment = (d: string) => (Number.isNaN(+new Date(d)) ? d : new Date(d).toLocaleString(locale(), { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }));

export default function Verify({ tool }: { tool: Tool }) {
  const { files, open, first: top } = usePdfs();
  const [id, setId] = useState('');
  // Сразу открываем подписанный файл
  const first = useMemo(() => [top, ...open].find((f) => f && hasSeal(f.bytes)) ?? top, [open, top]);
  const file = open.find((f) => f.id === id) ?? first;
  const [list, setList] = useState<SignatureInfo[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setList(null);
    setError('');
    if (!file) return;
    let live = true;
    call('verifySignatures', [toPdfFile(file)]).then((r) => live && setList(r), (e) => live && setError(explain(e)));
    return () => { live = false; };
  }, [file?.id, file?.bytes]);
  return (
    <>
      <DropZone className="info-mat mat">
        {files.length ? <Strip files={files} active={file?.id} onPick={setId} /> : <Invite title={t('Положите подписанный PDF')} hint={t('Покажу, кто его подписал и менялся ли он потом.')} accept=".pdf" />}
      </DropZone>
      <div className="page-screen">
        <header><h1>{tool.title}</h1><p>{file ? file.name : tool.lead}</p></header>
        {error && <p className="note bad">{error}</p>}
        {file && !list && !error && <p role="status"><Icon name="spinner" className="spin" />{' '}{t('Проверяю')}</p>}
        {list && !list.length && <p className="note">{t('Электронных подписей в файле нет. Картинка подписи или печати на странице подписью не считается: её мог поставить кто угодно.')}</p>}
        <div className="signs">{list?.map((s, i) => <Card key={i} s={s} />)}</div>
        {!!list?.length && <p className="hint" style={{ maxWidth: '72ch' }}>{t('Проверка показывает, что документ не меняли после подписи. Выдан ли сертификат настоящим удостоверяющим центром и не отозван ли он, решает тот, кто этому центру доверяет.')}{list.some((s) => s.time || s.clock) && ` ${t('Метка времени надёжна настолько, насколько вы доверяете серверу, который её поставил.')}`}</p>}
      </div>
    </>
  );
}

function Card({ s }: { s: SignatureInfo }) {
  const broken = s.integrity === 'broken';
  const late = s.time?.ok === false;
  const unsure = s.integrity === 'unknown' || !s.whole || s.inTime === false || late;
  const tone = broken ? 'bad' : unsure ? 'warn' : 'good';
  const text = broken
    ? t('После подписи документ изменили. Доверять ему нельзя: попросите подписать заново.')
    : s.integrity === 'unknown'
      ? s.note || t('Алгоритм подписи здесь не поддерживается. Проверьте файл в КриптоАРМ или на портале Госуслуг.')
      : !s.whole
        ? t('Подписанная часть цела, но после подписи к файлу что-то добавили: другую подпись, пометку или правку.')
        : s.inTime === false
          ? t('Документ цел, но в момент подписи сертификат не действовал.')
          : late
            ? t('Документ цел, но метка времени от другой подписи или её меняли. Время в ней не подтверждено.')
            : s.clock ? t('Это метка времени: с этого момента документ не меняли.') : t('Документ не меняли после подписи.');
  return (
    <article className="sign-card">
      <span className={`seal ${tone}`}><Icon name={broken ? 'x' : unsure ? 'warning' : 'check'} size={24} /></span>
      <div>
        <h2>{s.signer?.subject || t('Подписавший не указан')}</h2>
        <p>{text}</p>
        <dl>
          {s.signer?.organization && <><dt>{t('Организация')}</dt><dd>{s.signer.organization}</dd></>}
          {s.date && <><dt>{s.clock ? t('Метка времени') : t('Когда подписан')}</dt><dd>{moment(s.date)}</dd></>}
          {s.time && <><dt>{t('Метка времени')}</dt><dd>{s.time.ok ? t`${moment(s.time.at)}, сервер ${s.time.by}` : t('не подходит к этой подписи')}</dd></>}
          {s.reason && <><dt>{t('Причина')}</dt><dd>{s.reason}</dd></>}
          {s.location && <><dt>{t('Место')}</dt><dd>{s.location}</dd></>}
          {s.signer && <><dt>{t('Сертификат')}</dt><dd>{s.signer.selfSigned ? t('самоподписанный: личность никто не проверял') : t`выдан: ${s.signer.issuer}`}</dd></>}
          {s.signer && <><dt>{t('Действует')}</dt><dd>{t`с ${day(s.signer.from)} по ${day(s.signer.to)}`}</dd></>}
          <dt>{t('Алгоритм')}</dt><dd>{s.algorithm}</dd>
        </dl>
      </div>
    </article>
  );
}
