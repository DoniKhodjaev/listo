import { t } from '@/i18n';
import type { Tool } from '@/tools/types';
import { go } from '../router';
import { DropZone, FileSheet, Invite } from '../DeskView';
import { ToolHead } from '../ToolPage';
import { usePdfs } from './Stage';

/** Анкету заполняют прямо на листе, поэтому здесь остаётся только выбрать файл */
export default function Fill({ tool }: { tool: Tool }) {
  const { files } = usePdfs();
  const open = (id: string) => go(`/editor/${id}`);
  return (
    <div className="bench">
      <DropZone className="bench-mat mat" onFiles={(f) => f.length === 1 && f[0].kind === 'pdf' && open(f[0].id)}>
        {!files.length ? <Invite title={t('Положите анкету на стол')} hint={t('Подойдёт и форма с полями, и обычный бланк без них.')} accept=".pdf" onFiles={(f) => open(f[0].id)} /> : (
          <>
            <div className="bench-bar"><h2>{t('Какой файл заполнить?')}</h2></div>
            <div className="sheets">{files.map((f) => <FileSheet key={f.id} file={f} onPick={() => open(f.id)} />)}</div>
          </>
        )}
      </DropZone>
      <aside className="bench-panel">
        <ToolHead tool={tool} />
        <div className="bench-fields">
          <p className="note">{t('Если в файле есть поля, печатайте прямо в них. Переход к следующему — клавиша Tab.')}</p>
          <p className="note">{t('Если полей нет, нажмите на строку бланка: появится курсор, и текст ляжет поверх. Галочки, подпись и дата лежат на панели редактора.')}</p>
          <p className="note">{t('Нужно заполнить один бланк много раз? Возьмите «Заполнить из таблицы».')}</p>
        </div>
      </aside>
    </div>
  );
}
