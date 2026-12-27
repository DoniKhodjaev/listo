import { humanSize } from '@/core/pages';
import { t } from '@/i18n';
import { Button, Modal, Progress } from '@/ui/kit';
import { getRelease } from './news';
import { hideUpdate, startUpdate, stopUpdate, useUpdate } from './update';

/** Окно обновления. Оно говорит, что будет дальше, поэтому перезапускается программа, только пока оно на экране. */
export function Updating() {
  const now = useUpdate((s) => s.now);
  if (!now?.shown) return null;
  const { release, stage, share, error } = now;
  if (stage === 'fail') {
    return (
      <Modal title={t('Listo не обновился')} onClose={hideUpdate} foot={<>
        <Button onClick={() => { hideUpdate(); getRelease(release); }}>{t('Скачать в браузере')}</Button>
        <Button main onClick={() => void startUpdate(release)}>{t('Повторить')}</Button>
      </>}>
        <p role="alert">{error}</p>
      </Modal>
    );
  }
  return (
    <Modal title={t`Обновление до Listo ${release.version}`} onClose={hideUpdate} foot={stage === 'load' ? <>
      <Button onClick={stopUpdate}>{t('Отменить')}</Button>
      <Button main onClick={hideUpdate}>{t('Продолжить работу')}</Button>
    </> : stage === 'wait' && <Button onClick={hideUpdate}>{t('Обновить позже')}</Button>}>
      <Progress value={share} label={t('Загрузка обновления')} />
      <p role="status">{stage === 'load' ? t`Загружено ${humanSize(share * release.size)} из ${humanSize(release.size)}` : stage === 'wait' ? t('Обновление загружено. Listo доделает начатую работу и откроется заново.') : t('Закрываюсь и обновляюсь')}</p>
      {stage === 'load' && <p className="hint">{t('Потом Listo сам закроется, обновится и откроется снова. Файлы и настройки останутся на месте.')} {release.admin && t('Windows спросит разрешение администратора: Listo установлен для всех пользователей.')}</p>}
    </Modal>
  );
}
