/** На щелчок отвечает сам браузер: откроет ссылку или меню, поставит галочку, отправит форму */
const OWN = 'a, input, select, textarea, label, summary, form button:not([type="button"]), [popovertarget], [contenteditable]';

/**
 * Нажали два раза подряд «Отменить» — и Safari на iPhone приближает всю страницу вместе с кнопками. Так он поступает
 * с двойным касанием, если щелчок никто не забрал, а обработчик, который не сказал preventDefault(), для него не в счёт.
 */
export function watchTaps(): void {
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).closest(OWN)) e.preventDefault();
  });
}

/**
 * Окна, меню и сообщения стоят отдельно от остальной программы. Щелчков по их пустому месту никто не слушает,
 * и касание там для Safari ничьё, что бы страница о нём ни говорила. Пустой обработчик делает его нашим.
 */
export const mine = () => {};
