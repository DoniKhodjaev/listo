import { Component, type ReactNode } from 'react';
import { t } from '@/i18n';
import { Button } from '@/ui/kit';
import { go } from './router';

/** Сбой одного раздела не должен гасить всю программу: стол и остальные разделы продолжают работать */
export class Guard extends Component<{ place: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(was: { place: string }) {
    if (this.state.failed && was.place !== this.props.place) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="screen-wait failed">
        <h1>{t('Раздел не открылся')}</h1>
        <p>{t('Файлы на столе целы, остальные разделы работают. Обновите страницу, чтобы открыть этот.')}</p>
        <div>
          <Button main onClick={() => location.reload()}>{t('Обновить страницу')}</Button>
          <Button onClick={() => go('/')}>{t('Вернуться к столу')}</Button>
        </div>
      </main>
    );
  }
}
