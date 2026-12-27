import { t } from '@/i18n';
import { toast, toastError } from './toast';

/** Строка для терминала: нажатие её копирует */
export function Command({ text }: { text: string }) {
  return <button type="button" className="command" data-tip={t('Скопировать')} onClick={() => void navigator.clipboard.writeText(text).then(() => toast(t('Команда скопирована'), { kind: 'good' }), toastError)}><code>{text}</code></button>;
}
